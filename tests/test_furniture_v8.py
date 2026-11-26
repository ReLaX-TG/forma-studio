"""Living and dining furniture (catalogue v8): own parameter schemas per
product, compatibility rules on the server, integer-cent prices, dimensions,
supports and order snapshots - and the original six products unchanged."""
import json
import re

from app.catalog import load_catalog, unit_price, valid_selections, dimensions, leg_spec
from conftest import order_payload

FURNITURE = {
    # code: (category, groups, base price in cents)
    "forma-table-round": ("coffee-table", ["diameter", "wood"], 54900),
    "forma-table-oval": ("coffee-table", ["length", "stone", "wood"], 89900),
    "forma-table-nest": ("coffee-table", ["top", "metal"], 49900),
    "forma-media": ("storage", ["width", "carcass", "fronts", "base", "handles"], 109900),
    "forma-shelf": ("storage", ["height", "sections", "layout", "wood"], 64900),
    "forma-dining": ("dining-table", ["shape", "length", "top", "base", "wood"], 129900),
    "forma-chair-wood": ("chair", ["wood", "fabric", "color"], 24900),
    "forma-chair-soft": ("chair", ["fabric", "color", "metal"], 32900),
    "forma-chair-wrap": ("chair", ["fabric", "color", "wood"], 44900),
    "forma-pouf-round": ("pouf", ["size", "fabric", "color"], 29900),
    "forma-pouf-square": ("pouf", ["size", "fabric", "color", "wood"], 37900),
    "forma-bench": ("pouf", ["length", "fabric", "color", "wood"], 54900),
}
# The original products: base and "from" prices must not change.
OLD_PRICES = {"forma-one": 129900, "forma-slim": 109900, "forma-lounge": 179900,
              "forma-corner": 249900, "forma-armchair": 84900, "forma-ottoman": 49900}


def line(product, quantity=1, **options):
    return {"product": product, "options": options, "quantity": quantity}


def quote(client, *items):
    return client.post("/api/quote", json={"items": list(items)}).get_json()


def catalog(client):
    return {p["code"]: p for p in client.get("/api/catalog").get_json()["products"]}


# ---------- catalogue and schemas ----------
def test_twelve_new_products_with_own_schemas(client):
    c = catalog(client)
    for code, (category, groups, base) in FURNITURE.items():
        p = c[code]
        assert p["category"] == category, code
        assert p["family"] == "furniture"
        assert [g["code"] for g in p["groups"]] == groups, code
        # No universal panel: no sofa "legs" group, nothing that does not concern the product.
        assert "legs" not in groups and "chaise" not in groups
        assert p["basePrice"] == base and p["fromPrice"] == base, code
        assert p["currency"] == "USD"
        for lang in ("en", "uk"):
            assert p["name"][lang] and p["summary"][lang] and p["description"][lang], (code, lang)
            assert len(p["description"][lang]) > len(p["summary"][lang]) * 0.8
        for g in p["groups"]:
            assert len(g["options"]) >= 2, (code, g["code"])
            for o in g["options"]:
                assert o["name"]["en"] and o["name"]["uk"]
                assert isinstance(o["surcharge"], int) and o["surcharge"] >= 0
        d = p["defaultDimensions"]
        assert all(isinstance(v, int) and v > 0 for v in d.values())


def test_dimensions_are_a_small_set_of_concrete_sizes(client):
    c = catalog(client)
    sizes = {code: {g["code"]: [(o["attrs"].get("width_cm"), o["attrs"].get("depth_cm"), o["attrs"].get("height_cm"))
                                for o in g["options"]] for g in p["groups"]
                    if any(k in g["options"][0]["attrs"] for k in ("width_cm", "height_cm"))}
             for code, p in c.items() if code in FURNITURE}
    assert sizes["forma-table-round"] == {"diameter": [(80, 80, None), (95, 95, None)]}
    assert sizes["forma-table-oval"] == {"length": [(120, 62, None), (140, 70, None)]}
    assert sizes["forma-media"] == {"width": [(150, None, None), (180, None, None), (220, None, None)]}
    assert sizes["forma-shelf"]["height"] == [(None, None, 110), (None, None, 180), (None, None, 220)]
    assert sizes["forma-shelf"]["sections"] == [(164, None, None), (245, None, None), (326, None, None)]
    assert sizes["forma-dining"] == {"length": [(180, 90, None), (220, 100, None)]}
    assert sizes["forma-pouf-round"] == {"size": [(50, 50, 42), (60, 60, 44)]}
    assert sizes["forma-bench"] == {"length": [(120, 42, None), (150, 42, None)]}


def test_shelf_sections_keep_panel_thickness(client):
    # Width = bays x the same bay + (bays + 1) x the same 1.8 cm panel.
    shelf = catalog(client)["forma-shelf"]
    sec = {o["code"]: o["attrs"] for g in shelf["groups"] if g["code"] == "sections" for o in g["options"]}
    bays = [(a["width_cm"] - (a["bays"] + 1) * 1.8) / a["bays"] for a in sec.values()]
    assert max(bays) - min(bays) < 0.5


def test_texts_do_not_claim_materials_the_demo_does_not_define(client):
    c = catalog(client)
    for code in FURNITURE:
        p = c[code]
        texts = [p["summary"]["en"], p["description"]["en"]] + [
            o["description"]["en"] for g in p["groups"] for o in g["options"]]
        for text in texts:
            low = text.lower()
            assert "solid wood" not in low and "solid oak" not in low, (code, text)
            if "natural stone" in low:
                assert "no natural stone is claimed" in low, (code, text)


def test_original_products_and_prices_unchanged(client):
    c = catalog(client)
    for code, price in OLD_PRICES.items():
        assert c[code]["basePrice"] == price and c[code]["fromPrice"] == price, code
        assert c[code]["family"] == "sofa"
    assert [g["code"] for g in c["forma-one"]["groups"]] == ["size", "fabric", "color", "legs"]


# ---------- compatibility (server side) ----------
def test_rejected_combinations_of_new_products(client):
    data = quote(client,
                 # the soft oval top has no corners for four legs
                 line("forma-dining", shape="oval", length="l180", top="light-oak", base="four-legs", wood="light-oak"),
                 # wooden pulls are not offered with black metal legs
                 line("forma-media", width="w150", carcass="light-oak", fronts="match", base="metal-legs", handles="wood-pull"),
                 # black bars are not offered with wooden legs
                 line("forma-media", width="w150", carcass="light-oak", fronts="match", base="wood-legs", handles="metal-bar"),
                 # a colour that does not exist in this fabric
                 line("forma-chair-wood", wood="light-oak", fabric="leather", color="sand"),
                 # an option of another product
                 line("forma-table-round", diameter="d80", wood="light-oak", legs="light-oak"),
                 # an unknown finish
                 line("forma-table-oval", length="l120", stone="granite", wood="light-oak"),
                 # leather is not offered on the round pouf
                 line("forma-pouf-round", size="d50", fabric="leather", color="cognac"))
    codes = [ln["error"]["code"] for ln in data["lines"]]
    assert codes == ["incompatible_options", "incompatible_options", "incompatible_options", "incompatible_options",
                     "option_groups_mismatch", "unknown_option", "unknown_option"]
    assert data["total"] == 0


def test_rule_is_published_for_the_browser(client):
    c = catalog(client)
    dining = next(r for r in c["forma-dining"]["compat"] if r["from"] == "shape")
    assert dining["to"] == "base" and dining["allowed"]["oval"] == ["two-supports"]
    media = next(r for r in c["forma-media"]["compat"] if r["from"] == "base")
    assert media["allowed"]["metal-legs"] == ["metal-bar", "push"]


def test_every_allowed_configuration_is_priced_on_the_server(client, conn):
    products = load_catalog(conn)
    for code in FURNITURE:
        p = products[code]
        sels = list(valid_selections(p))
        assert sels, code
        # A sample across the whole space (first, last and every 7th).
        for sel in sels[::7] + [sels[-1]]:
            ln = quote(client, line(code, **sel))["lines"][0]
            assert ln["ok"], (code, sel)
            assert ln["unitPrice"] == unit_price(p, sel) == p.base_price + sum(p.options[g][sel[g]].surcharge for g in p.groups)
            assert sum(b["amount"] for b in ln["breakdown"]) == ln["unitPrice"]


# ---------- prices ----------
def test_surcharges_quantity_and_cents(client):
    data = quote(client,
                 line("forma-media", 1, width="w220", carcass="walnut", fronts="sage", base="plinth", handles="metal-bar"),
                 line("forma-chair-wrap", 6, fabric="boucle", color="clay", wood="walnut"),
                 line("forma-table-nest", 1, top="marble", metal="light-metal"),
                 line("forma-dining", 1, shape="oval", length="l220", top="travertine", base="two-supports", wood="walnut"))
    media, chairs, nest, dining = data["lines"]
    assert media["unitPrice"] == 109900 + 40000 + 15000 + 8000 + 0 + 4000 == 176900
    assert chairs["unitPrice"] == 44900 + 5000 + 0 + 3000 == 52900 and chairs["lineTotal"] == 6 * 52900
    assert nest["unitPrice"] == 49900 + 15000 + 4000 == 68900  # one set of two tables
    assert dining["unitPrice"] == 129900 + 15000 + 30000 + 40000 + 15000 + 10000 == 239900
    assert data["total"] == 176900 + 6 * 52900 + 68900 + 239900 and data["units"] == 9
    for ln in data["lines"]:
        assert all(isinstance(v, int) and not isinstance(v, bool) for v in (ln["unitPrice"], ln["lineTotal"]))


def test_tampered_prices_are_ignored(client):
    item = {**line("forma-bench", length="l150", fabric="linen", color="graphite", wood="light-oak"),
            "unitPrice": 1, "lineTotal": 1, "basePrice": 1}
    assert quote(client, item)["lines"][0]["unitPrice"] == 54900 + 10000


# ---------- dimensions and supports ----------
def test_dimensions_follow_the_chosen_sizes(client):
    d = lambda *items: [ln["dimensions"] for ln in quote(client, *items)["lines"]]
    shelf, media_plinth, media_legs, pouf, dining = d(
        line("forma-shelf", height="h220", sections="s4", layout="combined", wood="dark-wood"),
        line("forma-media", width="w180", carcass="light-oak", fronts="match", base="plinth", handles="push"),
        line("forma-media", width="w180", carcass="light-oak", fronts="match", base="wood-legs", handles="push"),
        line("forma-pouf-round", size="d60", fabric="linen", color="clay"),
        line("forma-dining", shape="rect", length="l220", top="light-oak", base="four-legs", wood="light-oak"))
    assert shelf == {"widthCm": 326, "depthCm": 38, "heightCm": 220}
    assert media_plinth == {"widthCm": 180, "depthCm": 45, "heightCm": 42 + 6}
    assert media_legs == {"widthCm": 180, "depthCm": 45, "heightCm": 42 + 14}
    assert pouf == {"widthCm": 60, "depthCm": 60, "heightCm": 44}
    assert dining == {"widthCm": 220, "depthCm": 100, "heightCm": 75}


def test_supports_follow_the_construction(client, conn):
    spec = lambda item: quote(client, item)["lines"][0]["spec"]["supports"]
    media = lambda width, base: spec(line("forma-media", width=width, carcass="light-oak", fronts="match", base=base, handles="push"))
    assert media("w180", "wood-legs")["count"] == 4
    assert media("w220", "wood-legs")["count"] == 6  # a long body gets two more legs
    assert media("w220", "metal-legs")["count"] == 6
    assert media("w220", "plinth") == {"style": "plinth", "kind": "plinth", "count": 1, "heightCm": 6}
    for sections, glides in (("s2", 6), ("s3", 8), ("s4", 10)):
        assert spec(line("forma-shelf", height="h180", sections=sections, layout="open", wood="walnut"))["count"] == glides
    dining = lambda base: spec(line("forma-dining", shape="rect", length="l180", top="light-oak", base=base, wood="light-oak"))
    assert dining("four-legs")["count"] == 4 and dining("two-supports") == {"style": "panel", "kind": "bases", "count": 2, "heightCm": 72}
    assert spec(line("forma-table-nest", top="light-oak", metal="matte-black"))["count"] == 7
    # The browser preview uses the same rule (catalog.js furnitureSupports): it
    # starts from the published product attrs; the server is the authority.
    products = load_catalog(conn)
    p = products["forma-media"]
    sel = {"width": "w220", "carcass": "walnut", "fronts": "match", "base": "wood-legs", "handles": "push"}
    assert leg_spec(p, sel)["count"] == 6 and dimensions(p, sel)["widthCm"] == 220


# ---------- orders ----------
def furniture_items():
    return [
        line("forma-dining", 1, shape="rect", length="l220", top="walnut", base="two-supports", wood="walnut"),
        line("forma-chair-soft", 6, fabric="velvet", color="midnight", metal="light-metal"),
        line("forma-shelf", 1, height="h180", sections="s3", layout="combined", wood="light-oak"),
    ]


def test_order_with_new_products_keeps_full_snapshot_and_is_idempotent(client, conn):
    total = quote(client, *furniture_items())["total"]
    res = client.post("/api/orders", json=order_payload(token="tok_furniture_v8_0001", items=furniture_items(), expected_total=total))
    assert res.status_code == 201
    rows = conn.execute("SELECT product_code, quantity, width_cm, depth_cm, height_cm, unit_price, spec_json, options_json, breakdown_json "
                        "FROM order_items ORDER BY line_no").fetchall()
    assert [r["product_code"] for r in rows] == ["forma-dining", "forma-chair-soft", "forma-shelf"]
    dining = rows[0]
    spec = json.loads(dining["spec_json"])
    assert spec["category"] == "dining-table" and spec["supports"]["kind"] == "bases" and spec["currency"] == "USD"
    assert (dining["width_cm"], dining["depth_cm"], dining["height_cm"]) == (220, 100, 75)
    opts = {o["group"]: (o["name"]["en"], o["surcharge"]) for o in json.loads(dining["options_json"])}
    assert opts == {"shape": ("Rectangular", 0), "length": ("220 × 100 cm", 30000), "top": ("Walnut", 25000),
                    "base": ("Two supports", 15000), "wood": ("Walnut", 10000)}
    assert rows[1]["quantity"] == 6 and rows[1]["unit_price"] == 32900 + 3000 + 2000
    assert json.loads(rows[2]["spec_json"])["construction"] == "height=h180|sections=s3|layout=combined"
    # Same token, same request -> the stored order, no duplicate.
    again = client.post("/api/orders", json=order_payload(token="tok_furniture_v8_0001", items=furniture_items(), expected_total=total))
    assert again.status_code == 200 and again.get_json()["replayed"] is True
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 1


def test_order_with_a_stale_price_is_refused(client, conn):
    items = [line("forma-table-round", 1, diameter="d95", wood="walnut")]
    res = client.post("/api/orders", json=order_payload(token="tok_furniture_v8_0002", items=items, expected_total=54900))
    assert res.status_code == 409 and res.get_json()["error"]["code"] == "price_changed"
    assert res.get_json()["error"]["quote"]["total"] == 54900 + 12000 + 8000
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0


# ---------- pages ----------
def test_configurator_and_collection_pages(client):
    for code in FURNITURE:
        res = client.get(f"/configure/{code}")
        assert res.status_code == 200 and f'data-product-code="{code}"' in res.get_data(as_text=True)
    assert client.get("/collection").status_code == 200


def test_ui_has_translations_for_every_new_group_and_category(client):
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent / "static" / "js" / "i18n"
    c = catalog(client)
    groups = {g["code"] for code in FURNITURE for g in c[code]["groups"]}
    cats = {c[code]["category"] for code in FURNITURE}
    for lang in ("en", "uk"):
        text = (root / f"{lang}.js").read_text(encoding="utf-8")
        keys = set(re.findall(r"^\s*'([^']+)':", text, re.M))
        for g in groups:
            assert f"group.{g}" in keys, (lang, g)
        for cat in cats:
            assert f"cat.{cat}" in keys, (lang, cat)
        for kind in ("pedestal", "bases", "nest", "glides", "hiddenFeet", "base"):
            assert f"supports.{kind}" in keys, (lang, kind)
