"""Public test deployment: test checkout with a fictional buyer, noindex,
no dev tools, maintenance commands (backup / restore / purge)."""
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import CUSTOMER, item, order_payload
from app import create_app
from app import db as dbmod
from app.orders import TEST_BUYER

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture()
def public(test_app):
    return test_app.test_client()


def test_test_checkout_stores_only_the_fictional_buyer(public, test_app):
    # Even if a client sends real-looking details, they are ignored.
    res = public.post("/api/orders", json=order_payload(customer=CUSTOMER, expected_total=129900))
    assert res.status_code == 201
    conn = dbmod.connect(test_app.config["DATABASE"])
    row = conn.execute("SELECT customer_name, customer_email, customer_phone, city, street, comment FROM orders").fetchone()
    conn.close()
    assert dict(row) == {"customer_name": TEST_BUYER["name"], "customer_email": TEST_BUYER["email"],
                         "customer_phone": TEST_BUYER["phone"], "city": TEST_BUYER["city"],
                         "street": TEST_BUYER["street"], "comment": TEST_BUYER["comment"]}


def test_test_checkout_needs_no_customer(public):
    payload = order_payload(expected_total=129900)
    payload["customer"] = {}
    assert public.post("/api/orders", json=payload).status_code == 201


def test_test_checkout_keeps_price_check_and_replay(public):
    payload = order_payload(token="tok_publicdemo_000001", expected_total=1)
    payload["customer"] = {}
    res = public.post("/api/orders", json=payload)
    assert res.status_code == 409 and res.get_json()["error"]["code"] == "price_changed"
    payload["expectedTotal"] = 129900
    first = public.post("/api/orders", json=payload)
    again = public.post("/api/orders", json=payload)
    assert first.status_code == 201 and again.status_code == 200
    assert again.get_json()["replayed"] and again.get_json()["orderNumber"] == first.get_json()["orderNumber"]
    other = dict(payload, items=[item(quantity=2)], expectedTotal=259800)
    assert public.post("/api/orders", json=other).get_json()["error"]["code"] == "token_conflict"


def test_test_checkout_page_has_no_contact_inputs(public):
    html = public.get("/checkout").get_data(as_text=True)
    assert 'data-mode="test"' in html and "Test Buyer" in html
    for name in ("name", "email", "phone", "city", "street"):
        assert f'name="{name}"' not in html


def test_noindex_header_and_meta(public):
    for path in ("/", "/collection", "/configure/forma-one", "/api/catalog", "/static/css/styles.css"):
        assert public.get(path).headers.get("X-Robots-Tag") == "noindex, nofollow", path
    assert '<meta name="robots" content="noindex, nofollow">' in public.get("/").get_data(as_text=True)


def test_indexing_and_form_can_be_switched_back(tmp_path, monkeypatch):
    monkeypatch.setenv("FORMA_NOINDEX", "0")
    monkeypatch.setenv("FORMA_CHECKOUT", "form")
    c = create_app({"TESTING": True, "DATABASE": str(tmp_path / "x.sqlite3")}).test_client()
    res = c.get("/checkout")
    assert "X-Robots-Tag" not in res.headers
    assert 'name="email"' in res.get_data(as_text=True)


def test_defaults_are_production_safe(tmp_path, monkeypatch):
    for var in ("FORMA_DEV_TOOLS", "FORMA_CHECKOUT", "FORMA_NOINDEX"):
        monkeypatch.delenv(var, raising=False)
    app = create_app({"DATABASE": str(tmp_path / "x.sqlite3")})
    assert not app.debug
    assert app.config["CHECKOUT_MODE"] == "test" and app.config["NOINDEX"] is True
    c = app.test_client()
    assert c.get("/dev/tests/unit.html").status_code == 404
    assert c.post("/dev/snapshot", json={}).status_code == 404


def test_unexpected_error_is_logged_without_details(test_app, caplog, monkeypatch):
    import app.orders as orders

    def boom(*_a, **_k):
        raise RuntimeError("secret value test.person@example.com")

    monkeypatch.setattr(orders, "load_catalog", boom)
    res = test_app.test_client().post("/api/orders", json=order_payload(expected_total=129900))
    assert res.status_code == 500 and res.get_json() == {"error": {"code": "server_error"}}
    text = caplog.text
    assert "Unhandled RuntimeError at test_public_demo.py:" in text and "POST /api/orders" in text
    assert "example.com" not in text


def _manage(db, *args):
    env = {**__import__("os").environ, "FORMA_DATABASE": str(db)}
    return subprocess.run([sys.executable, "manage.py", *args], cwd=ROOT, env=env,
                          capture_output=True, text=True, timeout=60)


def test_backup_restore_and_purge(tmp_path, test_app):
    db = Path(test_app.config["DATABASE"])
    c = test_app.test_client()
    p = order_payload(expected_total=129900)
    p["customer"] = {}
    assert c.post("/api/orders", json=p).status_code == 201

    backup = tmp_path / "backups" / "forma-1.sqlite3"
    r = _manage(db, "backup", str(backup))
    assert r.returncode == 0, r.stderr
    assert "1 order(s)" in r.stdout
    assert _manage(db, "backup", str(backup)).returncode != 0  # never overwrites

    r = _manage(db, "purge-orders", "0")
    assert r.returncode == 0 and "Deleted 1 order(s)" in r.stdout
    conn = sqlite3.connect(db)
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM order_items").fetchone()[0] == 0
    conn.close()

    r = _manage(db, "restore", str(backup))
    assert r.returncode == 0, r.stderr
    conn = sqlite3.connect(db)
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 1
    conn.close()
    assert list(db.parent.glob("*.before-restore-*.sqlite3"))

    junk = tmp_path / "junk.sqlite3"
    junk.write_bytes(b"not a database")
    assert _manage(db, "restore", str(junk)).returncode != 0
