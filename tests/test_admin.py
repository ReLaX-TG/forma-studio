"""Admin: authentication, access control, CSRF, attempt limit, orders,
catalogue editing, price/visibility behaviour and order snapshots."""
import json
import re
import sqlite3
from datetime import timedelta

import pytest

from app import auth, create_app
from app import db as dbmod
from app.migrations import LATEST
from app.seed import seed_catalog
from conftest import item, order_payload

PASSWORD = "Walnut-sofa-2026!"
ADMIN = "editor"


@pytest.fixture()
def app(tmp_path):
    application = create_app({"TESTING": True, "DATABASE": str(tmp_path / "admin.sqlite3"), "CHECKOUT_MODE": "test"})
    conn = dbmod.connect(application.config["DATABASE"])
    auth.create_admin(conn, ADMIN, PASSWORD)
    conn.close()
    return application


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def conn(app):
    c = dbmod.connect(app.config["DATABASE"])
    yield c
    c.close()


def csrf_from(html: str) -> str:
    m = re.search(r'name="csrf_token" value="([^"]+)"', html)
    assert m, "no CSRF token in the page"
    return m.group(1)


def login(client, username=ADMIN, password=PASSWORD):
    token = csrf_from(client.get("/admin/login").get_data(as_text=True))
    return client.post("/admin/login", data={"csrf_token": token, "username": username, "password": password})


def page_token(client, path="/admin/"):
    return csrf_from(client.get(path).get_data(as_text=True))


def place_order(client, items=None, token="tok_admin_test_00001", expected=None):
    payload = order_payload(token=token, items=items or [item()], expected_total=expected or 129900)
    payload["customer"] = {}
    res = client.post("/api/orders", json=payload)
    assert res.status_code == 201, res.get_json()
    return res.get_json()["orderNumber"]


# ---------- access control ----------
@pytest.mark.parametrize("path", ["/admin/", "/admin/orders", "/admin/orders/FS-ABCDEFGH", "/admin/products",
                                  "/admin/products/forma-one"])
def test_closed_pages_redirect_to_login(client, path):
    res = client.get(path)
    assert res.status_code == 302 and "/admin/login" in res.headers["Location"]


@pytest.mark.parametrize("path, data", [
    ("/admin/orders/FS-ABCDEFGH/status", {"status": "completed"}),
    ("/admin/orders/FS-ABCDEFGH/note", {"note": "x"}),
    ("/admin/products/forma-one", {"base_price": "1"}),
    ("/admin/products/forma-one/visibility", {"visible": "0"}),
    ("/admin/logout", {}),
])
def test_closed_actions_are_forbidden_without_session(client, path, data):
    token = csrf_from(client.get("/admin/login").get_data(as_text=True))  # even with a valid CSRF token
    res = client.post(path, data={**data, "csrf_token": token})
    assert res.status_code == 403


def test_public_api_exposes_no_orders_or_buyers(client):
    number = place_order(client)
    assert client.get("/api/orders").status_code == 405
    assert client.get(f"/api/orders/{number}").status_code in (404, 405)
    body = client.get("/api/catalog").get_data(as_text=True)
    assert number not in body and "test.buyer@example.test" not in body
    assert client.get(f"/admin/orders/{number}").status_code == 302


# ---------- sign in / out ----------
def test_wrong_password_is_rejected(client):
    res = login(client, password="wrong-password-123")
    assert res.status_code == 401
    assert "Wrong user name or password" in res.get_data(as_text=True)
    assert client.get("/admin/").status_code == 302


def test_unknown_user_gets_the_same_message(client):
    res = login(client, username="nobody", password=PASSWORD)
    assert res.status_code == 401 and "Wrong user name or password" in res.get_data(as_text=True)


def test_login_logout(client, conn):
    res = login(client)
    assert res.status_code == 302 and res.headers["Location"].endswith("/admin/")
    page = client.get("/admin/")
    assert page.status_code == 200 and "Signed in as editor" in page.get_data(as_text=True)
    assert page.headers["Cache-Control"] == "no-store"
    number = place_order(client)
    token = page_token(client)
    res = client.post("/admin/logout", data={"csrf_token": token})
    assert res.status_code == 302
    # after sign-out: every admin page and action is closed again, even with the old token
    for path in ("/admin/", "/admin/orders", f"/admin/orders/{number}", "/admin/products", "/admin/products/forma-one"):
        assert client.get(path).status_code == 302, path
    res = client.post(f"/admin/orders/{number}/status", data={"status": "cancelled", "csrf_token": token})
    assert res.status_code == 403
    assert conn.execute("SELECT status FROM orders WHERE public_id = ?", (number,)).fetchone()[0] == "new"
    assert client.get("/api/orders").status_code == 405
    actions = [r["action"] for r in conn.execute("SELECT action FROM admin_audit ORDER BY id")]
    assert "login" in actions and "logout" in actions


def test_login_redirects_only_inside_admin(client):
    token = csrf_from(client.get("/admin/login").get_data(as_text=True))
    res = client.post("/admin/login", data={"csrf_token": token, "username": ADMIN, "password": PASSWORD,
                                            "next": "https://evil.example/steal"})
    assert res.headers["Location"].endswith("/admin/")


def test_session_cookie_flags(app):
    c = app.test_client()
    res = login(c)
    cookie = res.headers["Set-Cookie"]
    assert "forma_admin=" in cookie and "HttpOnly" in cookie and "SameSite=Strict" in cookie and "Path=/admin" in cookie
    assert "Secure" not in cookie  # local http://127.0.0.1
    app.config["SESSION_COOKIE_SECURE"] = True  # FORMA_SECURE_COOKIES=1 behind HTTPS
    assert "Secure" in login(app.test_client()).headers["Set-Cookie"]
    # the shop itself sets no cookie at all
    assert "Set-Cookie" not in app.test_client().get("/collection").headers


def test_idle_session_expires(client):
    login(client)
    with client.session_transaction() as s:
        s["seen"] = (auth.now() - timedelta(minutes=31)).isoformat(timespec="seconds")
    res = client.get("/admin/orders")
    assert res.status_code == 302 and "/admin/login" in res.headers["Location"]


def test_password_change_ends_open_sessions(client, conn):
    login(client)
    assert client.get("/admin/").status_code == 200
    auth.set_password(conn, ADMIN, "Another-strong-pass-7")
    assert client.get("/admin/").status_code == 302
    assert login(client, password=PASSWORD).status_code == 401
    assert login(client, password="Another-strong-pass-7").status_code == 302


def test_passwords_are_stored_only_as_hashes(conn):
    row = conn.execute("SELECT password_hash FROM admins WHERE username = ?", (ADMIN,)).fetchone()
    assert row["password_hash"].startswith("scrypt:") and PASSWORD not in row["password_hash"]
    dump = "\n".join(conn.iterdump())
    assert PASSWORD not in dump


@pytest.mark.parametrize("password", ["short-pass", "editor-is-in-here-1", "aaaaaaaaaaaaaaaa", " leading-space-123"])
def test_weak_passwords_are_refused(conn, password):
    with pytest.raises(auth.AuthError):
        auth.create_admin(conn, "second", password if "editor" not in password else password.replace("editor", "second"))


def test_no_public_registration_and_no_default_admin(tmp_path):
    fresh = create_app({"TESTING": True, "DATABASE": str(tmp_path / "fresh.sqlite3")})
    c = fresh.test_client()
    page = c.get("/admin/login").get_data(as_text=True)
    assert "manage.py create-admin" in page
    for path in ("/admin/register", "/admin/signup", "/admin/admins"):
        assert c.get(path).status_code in (302, 404)
    conn = dbmod.connect(fresh.config["DATABASE"])
    assert conn.execute("SELECT COUNT(*) FROM admins").fetchone()[0] == 0
    conn.close()
    assert login(c, username="admin", password="admin").status_code == 401


# ---------- CSRF and attempt limit ----------
def test_login_without_csrf_token_fails(client):
    client.get("/admin/login")
    res = client.post("/admin/login", data={"username": ADMIN, "password": PASSWORD})
    assert res.status_code == 302 and "/admin/login" in res.headers["Location"]
    assert client.get("/admin/").status_code == 302


def test_actions_need_the_csrf_token(client, conn):
    number = place_order(client)
    login(client)
    for bad in ({}, {"csrf_token": "forged"}):
        res = client.post(f"/admin/orders/{number}/status", data={"status": "cancelled", **bad})
        assert res.status_code == 403
    assert conn.execute("SELECT status FROM orders WHERE public_id = ?", (number,)).fetchone()[0] == "new"
    token = page_token(client)
    res = client.post(f"/admin/orders/{number}/status", data={"status": "cancelled", "csrf_token": token},
                      headers={"Origin": "https://evil.example"})
    assert res.status_code == 403


def test_attempt_limit_locks_ip_and_user(client, conn):
    for _ in range(auth.MAX_FAILS):
        assert login(client, password="not-the-password-1").status_code == 401
    res = login(client)  # even the right password is refused while locked
    assert res.status_code == 429 and "Too many failed attempts" in res.get_data(as_text=True)
    assert login(client, username="other-user", password="x" * 12).status_code == 429  # same IP
    conn.execute("UPDATE login_attempts SET at = ?", ((auth.now() - timedelta(minutes=16)).isoformat(timespec="seconds"),))
    assert login(client).status_code == 302


# ---------- orders ----------
def test_customer_order_appears_with_details_and_status_history(client, conn):
    number = place_order(client)
    login(client)
    listing = client.get("/admin/orders").get_data(as_text=True)
    assert number in listing and "Test Buyer" in listing and "New" in listing
    detail = client.get(f"/admin/orders/{number}").get_data(as_text=True)
    for text in ("Test Buyer", "test.buyer@example.test", "Forma One", "Linen", "$1,299.00", "Demo order"):
        assert text in detail
    token = csrf_from(detail)
    res = client.post(f"/admin/orders/{number}/status", data={"status": "processing", "csrf_token": token})
    assert res.status_code == 303
    client.post(f"/admin/orders/{number}/status", data={"status": "cancelled", "csrf_token": token})
    history = conn.execute(
        "SELECT author, from_status, to_status FROM order_status_history h JOIN orders o ON o.id = h.order_id WHERE o.public_id = ? ORDER BY h.id",
        (number,)).fetchall()
    assert [tuple(h) for h in history] == [("customer", None, "new"), (ADMIN, "new", "processing"), (ADMIN, "processing", "cancelled")]
    audit = conn.execute("SELECT author, details FROM admin_audit WHERE action = 'order.status' ORDER BY id").fetchall()
    assert [json.loads(a["details"]) for a in audit] == [{"from": "new", "to": "processing"}, {"from": "processing", "to": "cancelled"}]
    page = client.get(f"/admin/orders/{number}").get_data(as_text=True)
    assert "Cancelled" in page and ADMIN in page
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 1  # cancelled, not deleted


def test_unknown_status_and_note(client, conn):
    number = place_order(client)
    login(client)
    token = page_token(client)
    client.post(f"/admin/orders/{number}/status", data={"status": "deleted", "csrf_token": token})
    assert conn.execute("SELECT status FROM orders").fetchone()[0] == "new"
    client.post(f"/admin/orders/{number}/note", data={"note": "Call back <b>tomorrow</b>", "csrf_token": token})
    assert conn.execute("SELECT admin_note FROM orders").fetchone()[0] == "Call back <b>tomorrow</b>"
    page = client.get(f"/admin/orders/{number}").get_data(as_text=True)
    assert "Call back &lt;b&gt;tomorrow&lt;/b&gt;" in page  # escaped, never rendered as HTML


def test_search_filter_sort_and_pages(client, conn):
    numbers = [place_order(client, token=f"tok_admin_pages_{i:05d}") for i in range(23)]
    login(client)
    token = page_token(client)
    client.post(f"/admin/orders/{numbers[0]}/status", data={"status": "completed", "csrf_token": token})
    first = client.get("/admin/orders").get_data(as_text=True)
    assert "23 order(s)" in first and "Page 1 of 2" in first
    assert numbers[-1] in first and numbers[0] not in first  # newest first, 20 per page
    second = client.get("/admin/orders?page=2").get_data(as_text=True)
    assert numbers[0] in second
    oldest = client.get("/admin/orders?sort=old").get_data(as_text=True)
    assert oldest.index(numbers[0]) < oldest.index(numbers[1])
    found = client.get(f"/admin/orders?q={numbers[5][:7].lower()}").get_data(as_text=True)
    assert numbers[5] in found
    done = client.get("/admin/orders?status=completed").get_data(as_text=True)
    assert "1 order(s)" in done and numbers[0] in done
    # LIKE wildcards in the search box are ignored (only letters, digits and '-')
    assert "23 order(s)" in client.get("/admin/orders?q=%25_").get_data(as_text=True)


# ---------- catalogue ----------
def product_form(client, code):
    html = client.get(f"/admin/products/{code}").get_data(as_text=True)
    fields = dict(re.findall(r'name="([^"]+)" value="([^"]*)"', html))
    for name in ("summary_en", "summary_uk", "description_en", "description_uk"):
        m = re.search(rf'name="{name}"[^>]*>(.*?)</textarea>', html, re.S)
        fields[name] = m.group(1).replace("&#39;", "'").replace("&amp;", "&").replace("&#34;", '"')
    if 'name="visible" value="1" checked' in html:
        fields["visible"] = "1"
    else:
        fields.pop("visible", None)
    return fields


def test_edit_price_surcharge_and_texts_apply_to_new_quotes_only(client, conn):
    quote0 = client.post("/api/quote", json={"items": [item(fabric="velvet")]}).get_json()
    old_number = place_order(client, items=[item(fabric="velvet")], expected=quote0["total"])
    login(client)
    form = product_form(client, "forma-one")
    form.update({"name_en": "Forma One Edited", "name_uk": "Forma One змінено", "summary_en": "A new short description for the test.",
                 "base_price": "1399.50", "opt__fabric__velvet": "450"})
    res = client.post("/admin/products/forma-one", data=form)
    assert res.status_code == 303
    cat = client.get("/api/catalog").get_json()
    one = next(p for p in cat["products"] if p["code"] == "forma-one")
    assert one["name"]["en"] == "Forma One Edited" and one["basePrice"] == 139950
    assert one["summary"]["en"] == "A new short description for the test."
    assert one["description"]["en"] != "A new short description for the test."  # independent fields
    velvet = next(o for g in one["groups"] if g["code"] == "fabric" for o in g["options"] if o["code"] == "velvet")
    assert velvet["surcharge"] == 45000
    quote = client.post("/api/quote", json={"items": [item(fabric="velvet")]}).get_json()
    assert quote["total"] == 139950 + 45000
    # the old order keeps its names, options and prices
    line = conn.execute("SELECT * FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.public_id = ?", (old_number,)).fetchone()
    assert (line["product_name_en"], line["base_price"], line["unit_price"]) == ("Forma One", 129900, quote0["total"])
    detail = client.get(f"/admin/orders/{old_number}").get_data(as_text=True)
    assert "Forma One Edited" not in detail and "Forma One" in detail
    # an old cart total is refused, the client must accept the new amount
    payload = order_payload(token="tok_after_price_change1", items=[item(fabric="velvet")], expected_total=quote0["total"])
    payload["customer"] = {}
    res = client.post("/api/orders", json=payload)
    assert res.status_code == 409 and res.get_json()["error"]["code"] == "price_changed"
    assert res.get_json()["error"]["quote"]["total"] == 139950 + 45000
    audit = {r["action"]: json.loads(r["details"]) for r in conn.execute("SELECT action, details FROM admin_audit")}
    assert audit["product.update"]["base_price"] == [129900, 139950]
    assert audit["product.surcharges"]["fabric/velvet"][1] == 45000


@pytest.mark.parametrize("value", ["abc", "-5", "12.345", "1,2,3", "", "999999999", "1e3"])
def test_invalid_prices_are_rejected_and_nothing_saved(client, conn, value):
    login(client)
    form = product_form(client, "forma-one")
    form["base_price"] = value
    res = client.post("/admin/products/forma-one", data=form)
    assert res.status_code == 400 and "Nothing was saved" in res.get_data(as_text=True)
    assert conn.execute("SELECT COUNT(*) FROM product_overrides").fetchone()[0] == 0


def test_invalid_texts_are_rejected(client, conn):
    login(client)
    form = product_form(client, "forma-one")
    form["name_uk"] = " "
    form["summary_en"] = "short"
    res = client.post("/admin/products/forma-one", data=form)
    assert res.status_code == 400
    assert conn.execute("SELECT COUNT(*) FROM product_overrides").fetchone()[0] == 0


def test_hide_and_show_product(client, conn):
    number = place_order(client)
    login(client)
    token = page_token(client, "/admin/products")
    assert client.post("/admin/products/forma-one/visibility", data={"visible": "0", "csrf_token": token}).status_code == 303
    cat = client.get("/api/catalog").get_json()
    assert "forma-one" not in [p["code"] for p in cat["products"]]
    hidden = next(h for h in cat["unavailable"] if h["code"] == "forma-one")
    assert hidden["name"] == {"en": "Forma One", "uk": "Forma One"}
    fabric = next(g for g in hidden["groups"] if g["code"] == "fabric")
    assert fabric["options"]["linen"]["en"] == "Linen" and "basePrice" not in hidden
    assert client.get("/configure/forma-one").status_code == 404
    q = client.post("/api/quote", json={"items": [item()]}).get_json()
    assert q["lines"][0]["ok"] is False and q["lines"][0]["error"]["code"] == "product_unavailable"
    payload = order_payload(token="tok_hidden_product_001", expected_total=129900)
    payload["customer"] = {}
    res = client.post("/api/orders", json=payload)
    assert res.status_code == 422 and res.get_json()["error"]["code"] == "product_unavailable"
    detail = client.get(f"/admin/orders/{number}").get_data(as_text=True)
    assert "Forma One" in detail and "hidden in the shop" in detail
    other = client.get("/configure/forma-slim")
    assert other.status_code == 200  # the rest of the catalogue still works
    client.post("/admin/products/forma-one/visibility", data={"visible": "1", "csrf_token": token})
    assert client.get("/configure/forma-one").status_code == 200
    assert "forma-one" in [p["code"] for p in client.get("/api/catalog").get_json()["products"]]
    actions = [json.loads(r["details"]) for r in conn.execute("SELECT details FROM admin_audit WHERE action = 'product.visibility'")]
    assert actions == [{"from": True, "to": False}, {"from": False, "to": True}]


def test_admin_changes_survive_init_db_and_reverting_removes_override(client, conn, app):
    login(client)
    form = product_form(client, "forma-bench")
    form["base_price"] = "600"
    client.post("/admin/products/forma-bench", data=form)
    seed_catalog(conn)  # what `manage.py init-db` and upgrades do
    cat = client.get("/api/catalog").get_json()
    assert next(p for p in cat["products"] if p["code"] == "forma-bench")["basePrice"] == 60000
    form = product_form(client, "forma-bench")
    form["base_price"] = "549.00"  # back to the standard price
    client.post("/admin/products/forma-bench", data=form)
    assert conn.execute("SELECT COUNT(*) FROM product_overrides").fetchone()[0] == 0


def test_all_18_products_still_quote_after_an_edit(client):
    login(client)
    form = product_form(client, "forma-corner")
    form["base_price"] = "2600"
    client.post("/admin/products/forma-corner", data=form)
    cat = client.get("/api/catalog").get_json()
    assert len(cat["products"]) == 18
    items = [{"product": p["code"], "options": p["defaultSelection"], "quantity": 1} for p in cat["products"]]
    q = client.post("/api/quote", json={"items": items}).get_json()
    assert all(line["ok"] for line in q["lines"])


# ---------- secret, migration, CLI ----------
def test_secret_key_is_generated_outside_the_code_and_reused(tmp_path, monkeypatch):
    monkeypatch.delenv("FORMA_SECRET_KEY", raising=False)
    a = create_app({"DATABASE": str(tmp_path / "s.sqlite3")})
    key_file = tmp_path / "secret_key"
    assert key_file.is_file() and len(a.secret_key) >= 32
    b = create_app({"DATABASE": str(tmp_path / "s.sqlite3")})
    assert a.secret_key == b.secret_key
    other = create_app({"DATABASE": str(tmp_path / "other" / "s.sqlite3")})
    assert other.secret_key != a.secret_key
    monkeypatch.setenv("FORMA_SECRET_KEY", "x" * 40)
    assert create_app({"DATABASE": str(tmp_path / "s.sqlite3")}).secret_key == "x" * 40


def test_migration_from_v8_keeps_orders_and_adds_history(tmp_path):
    db = tmp_path / "v8.sqlite3"
    first = create_app({"TESTING": True, "DATABASE": str(db), "CHECKOUT_MODE": "test"})
    number = place_order(first.test_client())
    conn = sqlite3.connect(db)
    conn.execute("DROP TABLE order_status_history")
    conn.execute("UPDATE orders SET status = 'demo_received'")
    conn.execute("PRAGMA user_version = 8")
    conn.commit()
    conn.close()
    create_app({"TESTING": True, "DATABASE": str(db)})
    conn = dbmod.connect(str(db))
    assert conn.execute("PRAGMA user_version").fetchone()[0] == LATEST
    row = conn.execute("SELECT status, total FROM orders WHERE public_id = ?", (number,)).fetchone()
    assert tuple(row) == ("new", 129900)
    assert conn.execute("SELECT author, to_status FROM order_status_history").fetchall()[0][:] == ("system", "new")
    assert list((tmp_path / "backups").glob("v8-*-before-v9.sqlite3"))
    conn.close()


def test_cli_create_admin_and_set_password(tmp_path, monkeypatch, capsys):
    import manage
    db = tmp_path / "cli.sqlite3"
    monkeypatch.setenv("FORMA_DATABASE", str(db))
    answers = iter(["Cli-password-2026", "Cli-password-2026", "Changed-pass-2027", "Changed-pass-2027"])
    monkeypatch.setattr(manage.getpass, "getpass", lambda prompt="": next(answers))
    manage._admin_command("create", "owner")
    manage._admin_command("set", "owner")
    out = capsys.readouterr().out
    assert "Cli-password-2026" not in out and "Changed-pass-2027" not in out
    conn = dbmod.connect(str(db))
    assert auth.verify(conn, "owner", "Changed-pass-2027") is not None
    assert auth.verify(conn, "owner", "Cli-password-2026") is None
    assert "Changed-pass-2027" not in "\n".join(conn.iterdump())
    conn.close()


def test_proxy_hops_use_the_forwarded_ip(tmp_path, monkeypatch):
    monkeypatch.setenv("FORMA_PROXY_HOPS", "1")
    a = create_app({"TESTING": True, "DATABASE": str(tmp_path / "p.sqlite3")})
    conn = dbmod.connect(a.config["DATABASE"])
    auth.create_admin(conn, ADMIN, PASSWORD)
    c = a.test_client()
    token = csrf_from(c.get("/admin/login").get_data(as_text=True))
    for _ in range(auth.MAX_FAILS):
        c.post("/admin/login", data={"csrf_token": token, "username": "x" * 5, "password": "bad-password-12"},
               headers={"X-Forwarded-For": "203.0.113.7"})
    # another visitor behind the same proxy is not locked out
    res = c.post("/admin/login", data={"csrf_token": token, "username": ADMIN, "password": PASSWORD},
                 headers={"X-Forwarded-For": "198.51.100.9"})
    assert res.status_code == 302
    keys = {r["key"] for r in conn.execute("SELECT key FROM login_attempts")}
    assert "ip:203.0.113.7" in keys
    conn.close()


def test_blocked_attempts_do_not_extend_the_lock(client, conn):
    for _ in range(auth.MAX_FAILS):
        login(client, password="not-the-password-1")
    rows_before = conn.execute("SELECT COUNT(*) FROM login_attempts").fetchone()[0]
    for _ in range(3):  # attempts while locked: refused, but not counted
        assert login(client, password="not-the-password-1").status_code == 429
        assert login(client).status_code == 429
    assert conn.execute("SELECT COUNT(*) FROM login_attempts").fetchone()[0] == rows_before
    wait = auth.locked_for(conn, "127.0.0.1", ADMIN)
    assert 0 < wait <= auth.FAIL_WINDOW.total_seconds() + 1
    # 15 minutes after the 5th failure the lock is over by itself
    old = (auth.now() - auth.FAIL_WINDOW - timedelta(seconds=5)).isoformat(timespec="seconds")
    conn.execute("UPDATE login_attempts SET at = ?", (old,))
    assert auth.locked_for(conn, "127.0.0.1", ADMIN) == 0
    assert login(client).status_code == 302
    # a successful sign-in clears this IP's and this user's failures
    assert conn.execute("SELECT COUNT(*) FROM login_attempts").fetchone()[0] == 0


def test_failures_before_the_account_existed_expire_normally(tmp_path):
    a = create_app({"TESTING": True, "DATABASE": str(tmp_path / "late.sqlite3")})
    c = a.test_client()
    conn = dbmod.connect(a.config["DATABASE"])
    for _ in range(auth.MAX_FAILS):
        assert login(c, username="LateAdmin", password="any-password-123").status_code == 401
    auth.create_admin(conn, "LateAdmin", PASSWORD)
    assert login(c, username="LateAdmin").status_code == 429
    old = (auth.now() - auth.FAIL_WINDOW - timedelta(seconds=5)).isoformat(timespec="seconds")
    conn.execute("UPDATE login_attempts SET at = ?", (old,))
    assert login(c, username="latEADMIN").status_code == 302  # user name is case-insensitive
    conn.close()
