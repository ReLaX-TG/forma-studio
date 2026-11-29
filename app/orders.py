"""Idempotent, transactional creation of demo orders."""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
from datetime import datetime, timezone

from .catalog import load_catalog, quote_items
from .errors import ApiError
from .validation import validate_customer, validate_token

ORDER_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# Public test checkout: the visitor types nothing; every order stores this
# fictional buyer, so no personal data reaches the database.
TEST_BUYER = {
    "name": "Test Buyer",
    "email": "test.buyer@example.test",
    "phone": "+1 555 010 0000",
    "city": "Demo City",
    "street": "1 Example Street",
    "apartment": "",
    "comment": "Test checkout - fictional details",
}


def _new_public_id() -> str:
    return "FS-" + "".join(secrets.choice(ORDER_ALPHABET) for _ in range(8))


def request_fingerprint(quote: dict, customer: dict) -> str:
    """Hash of what the customer asked for (items + contact data).
    Prices are not part of it: they are always computed by the server."""
    canonical = {
        "items": [
            {"product": line["product"], "options": line["options"], "quantity": line["quantity"]}
            for line in quote["lines"]
        ],
        "customer": customer,
    }
    blob = json.dumps(canonical, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _existing(conn: sqlite3.Connection, token: str):
    return conn.execute(
        "SELECT public_id, request_hash, total, currency, units FROM orders WHERE request_token = ?",
        (token,),
    ).fetchone()


def _replay(row, fingerprint: str) -> dict:
    if row["request_hash"] != fingerprint:
        raise ApiError(409, "token_conflict")
    return {
        "orderNumber": row["public_id"],
        "total": int(row["total"]),
        "currency": row["currency"],
        "units": int(row["units"]),
        "replayed": True,
    }


def _insert_items(conn: sqlite3.Connection, order_id: int, quote: dict) -> None:
    for line_no, line in enumerate(quote["lines"], start=1):
        conn.execute(
            """INSERT INTO order_items (order_id, line_no, product_code, product_name_en,
                   product_name_uk, options_json, width_cm, depth_cm, height_cm,
                   base_price, unit_price, quantity, line_total, breakdown_json, spec_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                order_id, line_no, line["product"], line["productName"]["en"], line["productName"]["uk"],
                json.dumps(line["optionsSnapshot"], ensure_ascii=False, sort_keys=True),
                line["dimensions"]["widthCm"], line["dimensions"]["depthCm"], line["dimensions"]["heightCm"],
                line["basePrice"], line["unitPrice"], line["quantity"], line["lineTotal"],
                json.dumps(line["breakdown"], sort_keys=True),
                json.dumps({**line["spec"], "currency": line["currency"]}, sort_keys=True),
            ),
        )


def create_order(conn: sqlite3.Connection, payload: dict, test_buyer: bool = False) -> tuple[int, dict]:
    token = validate_token(payload.get("requestToken"))
    products = load_catalog(conn)
    quote = quote_items(products, payload.get("items"), strict=True)
    # In test mode anything sent as "customer" is ignored and never stored.
    customer = dict(TEST_BUYER) if test_buyer else validate_customer(payload.get("customer"))
    fingerprint = request_fingerprint(quote, customer)

    # A retry of an already stored request returns the stored order, even if
    # catalogue prices changed afterwards.
    row = _existing(conn, token)
    if row is not None:
        return 200, _replay(row, fingerprint)

    expected = payload.get("expectedTotal")
    if not isinstance(expected, int) or isinstance(expected, bool) or expected != quote["total"]:
        raise ApiError(409, "price_changed", {"quote": public_quote(quote)})

    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    conn.execute("BEGIN IMMEDIATE")
    try:
        row = _existing(conn, token)
        if row is not None:  # a parallel request won the race
            conn.execute("ROLLBACK")
            return 200, _replay(row, fingerprint)
        for _attempt in range(5):
            public_id = _new_public_id()
            if conn.execute("SELECT 1 FROM orders WHERE public_id = ?", (public_id,)).fetchone() is None:
                break
        else:  # pragma: no cover - astronomically unlikely
            raise ApiError(503, "try_again")
        cur = conn.execute(
            """INSERT INTO orders (public_id, request_token, request_hash, created_at, status, currency,
                   total, units, customer_name, customer_email, customer_phone, city, street,
                   apartment, comment)
               VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                public_id, token, fingerprint, created_at,
                quote["currency"], quote["total"], quote["units"],
                customer["name"], customer["email"], customer["phone"], customer["city"],
                customer["street"], customer.get("apartment", ""), customer.get("comment", ""),
            ),
        )
        _insert_items(conn, cur.lastrowid, quote)
        conn.execute(
            "INSERT INTO order_status_history (order_id, at, author, from_status, to_status) VALUES (?, ?, 'customer', NULL, 'new')",
            (cur.lastrowid, created_at),
        )
        conn.execute("COMMIT")
    except sqlite3.IntegrityError:
        conn.execute("ROLLBACK")
        row = _existing(conn, token)
        if row is not None:
            return 200, _replay(row, fingerprint)
        raise
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return 201, {
        "orderNumber": public_id,
        "total": quote["total"],
        "currency": quote["currency"],
        "units": quote["units"],
        "replayed": False,
    }


def public_quote(quote: dict) -> dict:
    keep = ("index", "ok", "error", "product", "productName", "options", "quantity", "basePrice",
            "unitPrice", "lineTotal", "breakdown", "dimensions", "spec", "currency")
    return {
        "currency": quote["currency"],
        "total": quote["total"],
        "units": quote["units"],
        "lines": [{k: v for k, v in line.items() if k in keep} for line in quote["lines"]],
    }
