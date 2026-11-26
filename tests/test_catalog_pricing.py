"""Catalogue, compatibility rules and price calculation."""
import json

from app.seed import seed_catalog
from conftest import item


def quote(client, items):
    return client.post("/api/quote", json={"items": items})


def test_catalog_lists_forma_one_with_all_option_groups(client):
    res = client.get("/api/catalog")
    assert res.status_code == 200
    data = res.get_json()
    assert data["currency"] == "USD" and data["demoPrices"] is True
    product = data["products"][0]
    assert product["code"] == "forma-one"
    groups = {g["code"]: [o["code"] for o in g["options"]] for g in product["groups"]}
    assert groups["size"] == ["two-seat", "three-seat"]
    # The original options keep their codes and order; new ones are appended.
    assert groups["fabric"][:3] == ["linen", "velvet", "boucle"]
    assert len(groups["color"]) >= 5
    assert groups["legs"][:3] == ["light-oak", "dark-wood", "black-metal"]
    for g in product["groups"]:
        for o in g["options"]:
            assert isinstance(o["surcharge"], int)
            assert o["name"]["en"] and o["name"]["uk"]


def test_base_price_and_surcharges(client):
    data = quote(client, [item()]).get_json()
    line = data["lines"][0]
    assert line["ok"] and line["unitPrice"] == 129900 and data["total"] == 129900  # $1,299.00
    data = quote(client, [item(size="three-seat", fabric="boucle", color="clay", legs="black-metal", quantity=2)]).get_json()
    line = data["lines"][0]
    # USD cents: 1299 + 400 (3-seat) + 250 (boucle) + 0 (clay) + 100 (metal) = $2,049.00
    assert line["unitPrice"] == 204900
    assert line["lineTotal"] == 409800
    assert data["total"] == 409800 and data["currency"] == "USD"
    assert sum(b["amount"] for b in line["breakdown"]) == line["unitPrice"]


def test_dimensions_follow_size_and_legs(client):
    d2 = quote(client, [item()]).get_json()["lines"][0]["dimensions"]
    d3 = quote(client, [item(size="three-seat", legs="black-metal")]).get_json()["lines"][0]["dimensions"]
    assert d2 == {"widthCm": 172, "depthCm": 92, "heightCm": 76}
    assert d3 == {"widthCm": 222, "depthCm": 92, "heightCm": 78}


def test_incompatible_colour_is_rejected(client):
    data = quote(client, [item(fabric="linen", color="midnight")]).get_json()
    assert data["lines"][0] == {"index": 0, "ok": False, "error": {"code": "incompatible_options"}}
    ok = quote(client, [item(fabric="velvet", color="midnight")]).get_json()
    assert ok["lines"][0]["ok"]


def test_unknown_product_and_options(client):
    bad = [
        {**item(), "product": "sofa-x"},
        item(size="four-seat"),
        {"product": "forma-one", "options": {"size": "two-seat"}, "quantity": 1},
        {"product": "forma-one", "options": {**item()["options"], "extra": "x"}, "quantity": 1},
        {"product": "forma-one", "options": {**item()["options"], "color": 5}, "quantity": 1},
    ]
    data = quote(client, bad).get_json()
    codes = [line["error"]["code"] for line in data["lines"]]
    assert codes == ["unknown_product", "unknown_option", "option_groups_mismatch",
                     "option_groups_mismatch", "unknown_option"]
    assert data["total"] == 0


def test_client_supplied_prices_are_ignored(client):
    tampered = item(unitPrice=1, lineTotal=1, price=1, surcharge=-100)
    data = quote(client, [tampered]).get_json()
    assert data["lines"][0]["unitPrice"] == 129900


def test_seed_is_repeatable_and_does_not_duplicate(conn):
    counts = lambda: tuple(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                           for t in ("products", "options", "option_compat"))
    before = counts()
    seed_catalog(conn)
    seed_catalog(conn)
    assert counts() == before


def test_reseed_keeps_orders(client, conn):
    from conftest import order_payload
    res = client.post("/api/orders", json=order_payload(expected_total=129900))
    assert res.status_code == 201
    seed_catalog(conn)
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 1


def test_catalog_json_has_no_floats(client):
    raw = client.get("/api/catalog").get_data(as_text=True)
    data = json.loads(raw)

    def walk(v):
        assert not isinstance(v, float)
        if isinstance(v, dict):
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    walk(data)
