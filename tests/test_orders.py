"""Order creation: price checks, idempotency, transactions and snapshots."""
import json
import sqlite3
import threading

import pytest

from app import orders as orders_mod
from conftest import CUSTOMER, item, order_payload


def count(conn, table):
    return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def test_order_created_with_server_total(client, conn):
    items = [item(quantity=2), item(size="three-seat", fabric="velvet", color="midnight", legs="dark-wood")]
    # USD cents: 2 x 1299 + (1299 + 400 + 150 + 0 + 50) = 2598 + 1899 = $4,497.00
    res = client.post("/api/orders", json=order_payload(items=items, expected_total=449700))
    assert res.status_code == 201
    body = res.get_json()
    assert body["total"] == 449700 and body["units"] == 3 and body["replayed"] is False and body["currency"] == "USD"
    assert body["orderNumber"].startswith("FS-")
    assert count(conn, "orders") == 1 and count(conn, "order_items") == 2
    lines = conn.execute("SELECT * FROM order_items ORDER BY line_no").fetchall()
    assert [l["line_total"] for l in lines] == [259800, 189900]
    assert lines[1]["width_cm"] == 222 and lines[1]["height_cm"] == 76


def test_client_price_tampering_is_ignored(client, conn):
    tampered = item(unitPrice=100, lineTotal=100)
    payload = order_payload(items=[tampered], expected_total=100)
    payload["total"] = 100
    res = client.post("/api/orders", json=payload)
    # Expected total does not match the real price -> no order, new quote returned.
    assert res.status_code == 409
    err = res.get_json()["error"]
    assert err["code"] == "price_changed" and err["quote"]["total"] == 129900
    assert count(conn, "orders") == 0
    # With the confirmed real total the order goes through at the real price.
    res = client.post("/api/orders", json={**payload, "expectedTotal": 129900})
    assert res.status_code == 201
    assert conn.execute("SELECT total FROM orders").fetchone()[0] == 129900
    assert conn.execute("SELECT unit_price FROM order_items").fetchone()[0] == 129900


@pytest.mark.parametrize("expected", [None, "129900", 3490.0, True, float("nan")])
def test_expected_total_must_be_exact_integer(client, conn, expected):
    payload = order_payload(expected_total=None)
    payload["expectedTotal"] = expected
    if isinstance(expected, float) and expected != expected:
        res = client.post("/api/orders", data=json.dumps(payload), content_type="application/json")
        assert res.status_code == 400
    else:
        res = client.post("/api/orders", json=payload)
        assert res.status_code == 409
    assert count(conn, "orders") == 0


def test_price_change_between_selection_and_checkout(client, conn):
    first = client.post("/api/quote", json={"items": [item()]}).get_json()["total"]
    conn.execute("UPDATE products SET base_price = base_price + 10000")
    res = client.post("/api/orders", json=order_payload(expected_total=first))
    assert res.status_code == 409
    new_total = res.get_json()["error"]["quote"]["total"]
    assert new_total == first + 10000
    assert count(conn, "orders") == 0
    # Same token, confirmed new total -> created.
    res = client.post("/api/orders", json=order_payload(expected_total=new_total))
    assert res.status_code == 201 and res.get_json()["total"] == new_total


def test_retry_after_lost_response_returns_same_order(client, conn):
    payload = order_payload(token="lost_response_token_1", expected_total=129900)
    first = client.post("/api/orders", json=payload)
    assert first.status_code == 201
    # The browser never saw the answer and retries the identical request.
    second = client.post("/api/orders", json=payload)
    assert second.status_code == 200
    a, b = first.get_json(), second.get_json()
    assert b["replayed"] is True
    assert a["orderNumber"] == b["orderNumber"] and a["total"] == b["total"]
    assert count(conn, "orders") == 1 and count(conn, "order_items") == 1


def test_retry_still_returns_order_after_catalog_price_change(client, conn):
    payload = order_payload(token="replay_after_change_1", expected_total=129900)
    first = client.post("/api/orders", json=payload).get_json()
    conn.execute("UPDATE products SET base_price = 999900")
    again = client.post("/api/orders", json=payload)
    assert again.status_code == 200
    assert again.get_json()["orderNumber"] == first["orderNumber"]
    assert again.get_json()["total"] == 129900
    assert count(conn, "orders") == 1


def test_same_token_different_data_is_conflict(client, conn):
    token = "conflict_token_12345"
    assert client.post("/api/orders", json=order_payload(token=token, expected_total=129900)).status_code == 201
    other_items = order_payload(token=token, items=[item(quantity=2)], expected_total=259800)
    res = client.post("/api/orders", json=other_items)
    assert res.status_code == 409 and res.get_json()["error"]["code"] == "token_conflict"
    other_customer = order_payload(token=token, customer={**CUSTOMER, "city": "Othertown"}, expected_total=129900)
    res = client.post("/api/orders", json=other_customer)
    assert res.status_code == 409 and res.get_json()["error"]["code"] == "token_conflict"
    assert count(conn, "orders") == 1


def test_different_tokens_create_different_orders(client, conn):
    a = client.post("/api/orders", json=order_payload(token="token_a_0123456789", expected_total=129900)).get_json()
    b = client.post("/api/orders", json=order_payload(token="token_b_0123456789", expected_total=129900)).get_json()
    assert a["orderNumber"] != b["orderNumber"]
    assert count(conn, "orders") == 2


def test_failure_while_writing_items_rolls_back_everything(client, conn, monkeypatch):
    calls = {"n": 0}
    original = orders_mod._insert_items

    def broken(c, order_id, quote):
        calls["n"] += 1
        c.execute(
            "INSERT INTO order_items (order_id, line_no, product_code, product_name_en, product_name_uk,"
            " options_json, width_cm, depth_cm, height_cm, base_price, unit_price, quantity, line_total,"
            " breakdown_json) VALUES (?, 1, 'x', 'x', 'x', '[]', 1, 1, 1, 1, 1, 1, 1, '[]')",
            (order_id,),
        )
        raise sqlite3.OperationalError("simulated disk failure")

    monkeypatch.setattr(orders_mod, "_insert_items", broken)
    res = client.post("/api/orders", json=order_payload(token="rollback_token_123", expected_total=129900))
    assert res.status_code == 500
    assert res.get_json() == {"error": {"code": "server_error"}}
    assert calls["n"] == 1
    assert count(conn, "orders") == 0 and count(conn, "order_items") == 0

    # After the failure the same request can be retried and succeeds once.
    monkeypatch.setattr(orders_mod, "_insert_items", original)
    res = client.post("/api/orders", json=order_payload(token="rollback_token_123", expected_total=129900))
    assert res.status_code == 201
    assert count(conn, "orders") == 1 and count(conn, "order_items") == 1


def test_old_order_snapshot_survives_catalog_changes(client, conn):
    items = [item(fabric="velvet", color="midnight", legs="black-metal")]
    res = client.post("/api/orders", json=order_payload(items=items, expected_total=129900 + 15000 + 10000))
    assert res.status_code == 201
    before = dict(conn.execute("SELECT * FROM order_items").fetchone())
    order_before = dict(conn.execute("SELECT total FROM orders").fetchone())

    conn.execute("UPDATE products SET base_price = 1, name_en = 'Renamed'")
    conn.execute("UPDATE options SET surcharge = 99999, name_en = 'Changed', attrs = '{}'")
    conn.execute("DELETE FROM option_compat")
    conn.execute("UPDATE options SET active = 0 WHERE code = 'midnight'")

    after = dict(conn.execute("SELECT * FROM order_items").fetchone())
    assert after == before
    assert dict(conn.execute("SELECT total FROM orders").fetchone()) == order_before
    snap = json.loads(after["options_json"])
    names = {o["group"]: o["name"]["en"] for o in snap}
    assert names == {"size": "2-seat", "fabric": "Velvet", "color": "Midnight blue", "legs": "Black metal"}
    assert after["product_name_en"] == "Forma One"
    assert after["unit_price"] == 154900


def test_inactive_option_cannot_be_ordered(client, conn):
    conn.execute("UPDATE options SET active = 0 WHERE code = 'midnight'")
    res = client.post("/api/orders", json=order_payload(
        items=[item(fabric="velvet", color="midnight")], expected_total=144900))
    assert res.status_code == 422
    assert res.get_json()["error"]["code"] == "unknown_option"


def test_parallel_identical_requests_create_one_order(app, conn):
    payload = order_payload(token="parallel_token_0001", expected_total=129900)
    results = []

    def worker():
        c = app.test_client()
        results.append(c.post("/api/orders", json=payload).status_code)

    threads = [threading.Thread(target=worker) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results).count(201) == 1
    assert all(code in (200, 201) for code in results)
    assert count(conn, "orders") == 1
