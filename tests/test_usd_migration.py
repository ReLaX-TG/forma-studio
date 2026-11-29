"""USD price list, integer cents and migration of an old PLN database."""
import copy
import json
import sqlite3
from pathlib import Path

from app import create_app
from app.migrations import LATEST
from app import db as dbmod
from app.seed import PRODUCTS, seed_catalog
from conftest import CUSTOMER, item, order_payload


def make_v1_pln_database(path: Path) -> None:
    """A database as the first release left it: PLN catalogue, user_version 0,
    one stored order in PLN."""
    conn = dbmod.connect(str(path))
    dbmod.init_schema(conn)
    old = copy.deepcopy(PRODUCTS)
    old[0]["currency"] = "PLN"
    old[0]["base_price"] = 349000
    for opt in old[0]["options"]["size"]:
        if opt["code"] == "three-seat":
            opt["surcharge"] = 90000
    seed_catalog(conn, old)
    conn.execute(
        """INSERT INTO orders (public_id, request_token, request_hash, created_at, currency, total, units,
               customer_name, customer_email, customer_phone, city, street)
           VALUES ('FS-OLDPLN01', 'old_pln_token_000001', 'hash-v1', '2026-11-16T10:00:00+00:00', 'PLN',
                   349000, 1, 'Old Customer', 'old@example.com', '+48 500 000 000', 'Testowo', 'Old Street 1')""")
    order_id = conn.execute("SELECT id FROM orders").fetchone()[0]
    conn.execute(
        """INSERT INTO order_items (order_id, line_no, product_code, product_name_en, product_name_uk,
               options_json, width_cm, depth_cm, height_cm, base_price, unit_price, quantity, line_total,
               breakdown_json)
           VALUES (?, 1, 'forma-one', 'Forma One', 'Forma One', '[]', 172, 92, 76, 349000, 349000, 1, 349000, '[]')""",
        (order_id,))
    assert conn.execute("PRAGMA user_version").fetchone()[0] == 0
    conn.close()


def test_old_pln_orders_keep_currency_and_amounts(tmp_path):
    db = tmp_path / "forma.sqlite3"
    make_v1_pln_database(db)
    app = create_app({"TESTING": True, "DATABASE": str(db)})

    conn = dbmod.connect(str(db))
    order = conn.execute("SELECT currency, total FROM orders WHERE public_id = 'FS-OLDPLN01'").fetchone()
    assert (order["currency"], order["total"]) == ("PLN", 349000)  # not renamed, not converted
    line = conn.execute("SELECT unit_price, line_total FROM order_items").fetchone()
    assert (line["unit_price"], line["line_total"]) == (349000, 349000)
    product = conn.execute("SELECT currency, base_price FROM products WHERE code = 'forma-one'").fetchone()
    assert (product["currency"], product["base_price"]) == ("USD", 129900)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == LATEST

    # A full backup of the old database was written before migrating.
    backups = list((tmp_path / "backups").glob(f"forma-*-before-v{LATEST}.sqlite3"))
    assert len(backups) == 1
    old = sqlite3.connect(backups[0])
    assert old.execute("SELECT currency, base_price FROM products").fetchone() == ("PLN", 349000)
    assert old.execute("SELECT currency, total FROM orders").fetchone() == ("PLN", 349000)
    old.close()

    # New orders are created in USD.
    client = app.test_client()
    res = client.post("/api/orders", json=order_payload(token="new_usd_order_token1", expected_total=129900))
    assert res.status_code == 201
    assert res.get_json()["currency"] == "USD" and res.get_json()["total"] == 129900
    rows = conn.execute("SELECT public_id, currency, total FROM orders ORDER BY id").fetchall()
    assert [(r["currency"], r["total"]) for r in rows] == [("PLN", 349000), ("USD", 129900)]
    conn.close()


def test_migration_runs_once(tmp_path):
    db = tmp_path / "forma.sqlite3"
    make_v1_pln_database(db)
    create_app({"TESTING": True, "DATABASE": str(db)})
    create_app({"TESTING": True, "DATABASE": str(db)})
    assert len(list((tmp_path / "backups").glob("*.sqlite3"))) == 1


def test_fresh_database_needs_no_backup(tmp_path):
    create_app({"TESTING": True, "DATABASE": str(tmp_path / "fresh.sqlite3")})
    assert not (tmp_path / "backups").exists()


def test_usd_totals_are_integer_cents(client):
    res = client.post("/api/quote", json={"items": [
        item(size="three-seat", fabric="boucle", color="clay", legs="black-metal", quantity=3),
        item(fabric="velvet", color="midnight", legs="dark-wood", quantity=2),
    ]})
    data = res.get_json()
    a, b = data["lines"]
    assert a["unitPrice"] == 129900 + 40000 + 25000 + 0 + 10000 == 204900
    assert a["lineTotal"] == 3 * 204900 == 614700
    assert b["unitPrice"] == 129900 + 15000 + 0 + 5000 == 149900
    assert b["lineTotal"] == 299800
    assert data["total"] == 914500 and data["units"] == 5 and data["currency"] == "USD"
    for v in (a["unitPrice"], a["lineTotal"], b["unitPrice"], b["lineTotal"], data["total"]):
        assert isinstance(v, int) and not isinstance(v, bool)
    raw = res.get_data(as_text=True)
    assert "9145.0" not in raw and "2049.0" not in raw  # no float amounts in the JSON


def test_old_cart_pln_amount_is_not_accepted_as_usd(client, conn):
    """A cart saved with the old PLN price (349000) must not be ordered as $3,490.00."""
    res = client.post("/api/orders", json=order_payload(token="old_cart_pln_amount1", expected_total=349000))
    assert res.status_code == 409
    err = res.get_json()["error"]
    assert err["code"] == "price_changed"
    assert err["quote"]["total"] == 129900 and err["quote"]["currency"] == "USD"
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0


def test_replay_of_old_pln_order_returns_its_original_currency(tmp_path):
    """Idempotency keeps working across the migration: the stored order answers
    with its original PLN amount, it is never re-priced in USD."""
    db = tmp_path / "forma.sqlite3"
    make_v1_pln_database(db)
    app = create_app({"TESTING": True, "DATABASE": str(db), "CHECKOUT_MODE": "form"})
    conn = dbmod.connect(str(db))
    from app.catalog import load_catalog, quote_items
    from app.orders import request_fingerprint
    from app.validation import validate_customer
    quote = quote_items(load_catalog(conn), [item()], strict=True)
    conn.execute("UPDATE orders SET request_hash = ? WHERE public_id = 'FS-OLDPLN01'",
                 (request_fingerprint(quote, validate_customer(dict(CUSTOMER))),))
    conn.close()
    res = app.test_client().post("/api/orders", json=order_payload(token="old_pln_token_000001", expected_total=129900))
    assert res.status_code == 200
    body = res.get_json()
    assert body == {"orderNumber": "FS-OLDPLN01", "total": 349000, "currency": "PLN", "units": 1, "replayed": True}


def test_catalog_reports_no_tax_or_shipping(client):
    data = client.get("/api/catalog").get_json()
    assert data["taxAndShippingIncluded"] is False
    assert json.dumps(data).count('"currency": "USD"') >= 2
