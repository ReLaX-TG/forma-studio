"""Malformed, extreme and hostile input must give 4xx, never 500."""
import pytest

from conftest import CUSTOMER, item, order_payload


def post_raw(client, path, body, content_type="application/json"):
    return client.post(path, data=body, content_type=content_type)


@pytest.mark.parametrize("body", [
    '{"items": [{"product": "forma-one", "options": {}, "quantity": NaN}]}',
    '{"items": [], "x": Infinity}',
    '{"items": [], "x": -Infinity}',
    '{"items": [',
    '[1, 2, 3]',
    '"string"',
    '{"items": [{"quantity": 1' + '0' * 5000 + '}]}',
])
def test_bad_json_is_400(client, body):
    for path in ("/api/quote", "/api/orders"):
        res = post_raw(client, path, body)
        assert res.status_code in (400, 422), (path, res.status_code)
        assert "error" in res.get_json()


def test_wrong_content_type_is_415(client):
    res = post_raw(client, "/api/orders", "requestToken=x", "application/x-www-form-urlencoded")
    assert res.status_code == 415


def test_oversized_body_is_413(client):
    res = post_raw(client, "/api/orders", '{"x": "' + "a" * 40000 + '"}')
    assert res.status_code == 413
    assert res.get_json()["error"]["code"] == "payload_too_large"


@pytest.mark.parametrize("qty", [0, -1, 11, 10**30, 1.5, 1e308, True, False, "2", None, [1]])
def test_bad_quantities(client, qty):
    data = client.post("/api/quote", json={"items": [item(quantity=qty)]}).get_json()
    assert data["lines"][0]["ok"] is False
    assert data["lines"][0]["error"]["code"] == "invalid_quantity"
    res = client.post("/api/orders", json=order_payload(items=[item(quantity=qty)], expected_total=0))
    assert res.status_code == 422


def test_too_many_lines_and_units(client):
    res = client.post("/api/quote", json={"items": [item()] * 21})
    assert res.status_code == 422 and res.get_json()["error"]["code"] == "too_many_lines"
    res = client.post("/api/quote", json={"items": [item(quantity=10)] * 4})
    assert res.status_code == 422 and res.get_json()["error"]["code"] == "too_many_units"


def test_empty_cart_rejected(client):
    res = client.post("/api/orders", json=order_payload(items=[], expected_total=0))
    assert res.status_code == 422 and res.get_json()["error"]["code"] == "empty_cart"


@pytest.mark.parametrize("token", [None, "", "short", "x" * 65, "bad token with spaces!!", 12345678901234567890, True])
def test_bad_tokens(client, token):
    res = client.post("/api/orders", json=order_payload(token=token, expected_total=129900))
    assert res.status_code == 422
    assert res.get_json()["error"]["code"] == "invalid_request_token"


@pytest.mark.parametrize("field,value,code", [
    ("name", "", "required"),
    ("name", "A", "too_short"),
    ("name", "x" * 81, "too_long"),
    ("email", "not-an-email", "invalid_format"),
    ("email", 123, "invalid_type"),
    ("phone", "12", "too_short"),
    ("phone", "abcdefghij", "invalid_format"),
    ("city", None, "required"),
    ("street", True, "invalid_type"),
    ("comment", "c" * 501, "too_long"),
    ("apartment", "a" * 21, "too_long"),
])
def test_customer_validation(client, field, value, code):
    customer = {**CUSTOMER, field: value}
    res = client.post("/api/orders", json=order_payload(customer=customer, expected_total=129900))
    assert res.status_code == 422
    body = res.get_json()["error"]
    assert body["code"] == "invalid_customer"
    assert body["fields"][field] == code


def test_customer_text_is_cleaned_not_rejected(client, conn):
    customer = {**CUSTOMER, "name": "  Test\u0000  Person  ", "comment": "line one\r\nline two <b>x</b>"}
    res = client.post("/api/orders", json=order_payload(customer=customer, expected_total=129900))
    assert res.status_code == 201
    row = conn.execute("SELECT customer_name, comment FROM orders").fetchone()
    assert row["customer_name"] == "Test Person"
    assert row["comment"] == "line one\nline two <b>x</b>"  # stored as text, escaped on output


def test_api_unknown_route_returns_json_404(client):
    res = client.get("/api/orders/1")
    assert res.status_code in (404, 405)
    assert "error" in res.get_json()


def test_no_endpoint_lists_orders(client):
    client.post("/api/orders", json=order_payload(expected_total=129900))
    for path in ("/api/orders", "/api/orders/1", "/api/orders/FS-AAAA"):
        res = client.get(path)
        assert res.status_code in (404, 405)
        assert "Test Person" not in res.get_data(as_text=True)


def test_dev_tools_are_off_by_default(client):
    assert client.post("/dev/snapshot", json={}).status_code in (404, 405)
    assert client.get("/dev/tests/unit.html").status_code == 404
    assert client.get("/dev/tests/room.html").status_code == 404
    assert client.get("/dev/fixtures/room-demo.jpg").status_code == 404


def test_security_headers(client):
    res = client.get("/")
    assert "default-src 'self'" in res.headers["Content-Security-Policy"]
    assert res.headers["X-Content-Type-Options"] == "nosniff"
