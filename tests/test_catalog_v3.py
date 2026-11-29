"""Extended catalogue (v3): products, compatibility rules, "from" prices,
supports, mixed orders and the v2 -> v3 migration."""
import json
import sqlite3

from app import create_app
from app.migrations import LATEST
from app import db as dbmod
from app.catalog import load_catalog, unit_price, valid_selections
from conftest import CUSTOMER, order_payload

SOFA_CODES = ["forma-one", "forma-slim", "forma-lounge", "forma-corner", "forma-armchair", "forma-ottoman"]
# v8: twelve living and dining products follow the original six.
FURNITURE_CODES = ["forma-table-round", "forma-table-oval", "forma-table-nest", "forma-media", "forma-shelf",
                   "forma-dining", "forma-chair-wood", "forma-chair-soft", "forma-chair-wrap",
                   "forma-pouf-round", "forma-pouf-square", "forma-bench"]
PRODUCT_CODES = SOFA_CODES + FURNITURE_CODES


def line(product, quantity=1, **options):
    return {"product": product, "options": options, "quantity": quantity}


def quote(client, *items):
    return client.post("/api/quote", json={"items": list(items)}).get_json()


def catalog(client):
    return {p["code"]: p for p in client.get("/api/catalog").get_json()["products"]}


# ---------- catalogue and stable IDs ----------
def test_six_products_with_stable_codes_and_categories(client):
    data = client.get("/api/catalog").get_json()
    assert [p["code"] for p in data["products"]] == PRODUCT_CODES
    cats = {p["code"]: p["category"] for p in data["products"] if p["code"] in SOFA_CODES}
    # v8: Forma Ottoman is listed with the new poufs and the bench.
    assert cats == {"forma-one": "straight", "forma-slim": "straight", "forma-lounge": "straight",
                    "forma-corner": "corner", "forma-armchair": "armchair", "forma-ottoman": "pouf"}
    assert data["categories"] == ["straight", "corner", "armchair", "coffee-table", "storage", "dining-table", "chair", "pouf"]
    for p in data["products"]:
        assert p["summary"]["en"] and p["summary"]["uk"]
        assert p["name"]["en"]


def test_each_product_has_its_own_construction_groups(client):
    c = catalog(client)
    groups = {code: [g["code"] for g in p["groups"]] for code, p in c.items()}
    assert groups["forma-one"] == ["size", "fabric", "color", "legs"]
    assert groups["forma-slim"] == ["size", "fabric", "color", "legs"]
    assert groups["forma-corner"] == ["chaise", "fabric", "color", "legs"]
    # No 2-seat / 3-seat choice for the armchair and the ottoman.
    assert groups["forma-armchair"] == ["fabric", "color", "legs"]
    assert groups["forma-ottoman"] == ["fabric", "color", "legs"]
    sides = [o["code"] for o in c["forma-corner"]["groups"][0]["options"]]
    assert sides == ["right", "left"]


def test_forma_slim_black_posts_by_default_prices_unchanged(client):
    # Reference "Forma Slim - 01": thin straight black legs are the default;
    # surcharges are unchanged, so "from" stays $1,099 (light oak is cheaper).
    slim = catalog(client)["forma-slim"]
    assert slim["defaultSelection"]["legs"] == "black-metal"
    assert slim["fromPrice"] == 109900
    legs = {o["code"]: o for g in slim["groups"] if g["code"] == "legs" for o in g["options"]}
    assert legs["black-metal"]["surcharge"] == 10000
    assert legs["black-metal"]["attrs"]["style"] == "post"
    # Other products keep the shared sled frame.
    one = catalog(client)["forma-one"]
    one_legs = {o["code"]: o for g in one["groups"] if g["code"] == "legs" for o in g["options"]}
    assert one_legs["black-metal"]["attrs"]["style"] == "sled"


def test_forma_lounge_hidden_supports_only_prices_unchanged(client):
    # Reference "Forma Lounge - 03": rounded body on hidden supports. Only the
    # recessed plinth (default) and block legs fit under the flat bottom.
    lounge = catalog(client)["forma-lounge"]
    legs = {o["code"]: o for g in lounge["groups"] if g["code"] == "legs" for o in g["options"]}
    assert set(legs) == {"hidden-plinth", "dark-wood"}
    assert lounge["defaultSelection"]["legs"] == "hidden-plinth"
    assert legs["hidden-plinth"]["surcharge"] == 0 and legs["dark-wood"]["surcharge"] == 5000
    assert lounge["fromPrice"] == 179900 and lounge["basePrice"] == 179900
    # Both sizes take both supports; the 3-seat surcharge is unchanged.
    for size in ("two-seat", "three-seat"):
        for leg in legs:
            assert quote(client, line("forma-lounge", size=size, fabric="linen", color="ivory", legs=leg))["lines"][0]["ok"]
    three = quote(client, line("forma-lounge", size="three-seat", fabric="linen", color="ivory", legs="dark-wood"))["lines"][0]
    assert three["unitPrice"] == 179900 + 50000 + 5000
    assert three["spec"]["supports"]["count"] == 6
    # A saved line with a leg option that is no longer offered is reported,
    # never silently replaced.
    old = quote(client, line("forma-lounge", size="two-seat", fabric="linen", color="ivory", legs="light-oak"))["lines"][0]
    assert not old["ok"] and old["error"]["code"] == "unknown_option"


def test_forma_corner_wooden_legs_only_prices_unchanged(client):
    # Reference "Forma Corner - 02": open wooden frame on tapered walnut legs.
    # Only wooden legs (the frame is made in their wood); no hidden plinth.
    corner = catalog(client)["forma-corner"]
    legs = {o["code"]: o for g in corner["groups"] if g["code"] == "legs" for o in g["options"]}
    assert set(legs) == {"walnut-cone", "light-oak", "dark-wood"}
    assert corner["defaultSelection"] == {"chaise": "right", "fabric": "linen", "color": "ivory", "legs": "walnut-cone"}
    assert (legs["walnut-cone"]["surcharge"], legs["light-oak"]["surcharge"], legs["dark-wood"]["surcharge"]) == (8000, 0, 5000)
    assert corner["basePrice"] == 249900 and corner["fromPrice"] == 249900
    assert corner["fromSelection"]["legs"] == "light-oak"
    assert "Forma One" not in corner["summary"]["en"] and "Forma One" not in corner["summary"]["uk"]
    for side in ("right", "left"):
        for leg in legs:
            ln = quote(client, line("forma-corner", chaise=side, fabric="linen", color="ivory", legs=leg))["lines"][0]
            assert ln["ok"] and ln["spec"]["supports"]["count"] == 8
            assert ln["dimensions"]["widthCm"] == 262 and ln["dimensions"]["depthCm"] == 160
    default = quote(client, line("forma-corner", **corner["defaultSelection"]))["lines"][0]
    assert default["unitPrice"] == 249900 + 8000
    # The chosen side is part of the line (both sides cost the same).
    assert default["options"]["chaise"] == "right"
    # A saved line with the removed plinth is reported, never silently replaced.
    old = quote(client, line("forma-corner", chaise="left", fabric="linen", color="stone", legs="hidden-plinth"))["lines"][0]
    assert not old["ok"] and old["error"]["code"] == "unknown_option"


def test_forma_armchair_high_back_black_posts_prices_unchanged(client):
    # Reference "Forma Armchair - 03": high-back wing chair on four slim
    # splayed black legs. Body 88 cm (was 66); width, depth and prices unchanged.
    chair = catalog(client)["forma-armchair"]
    legs = {o["code"]: o for g in chair["groups"] if g["code"] == "legs" for o in g["options"]}
    assert set(legs) == {"black-metal", "light-oak", "dark-wood", "walnut-cone", "brass-metal"}
    assert chair["defaultSelection"]["legs"] == "black-metal"
    assert legs["black-metal"]["attrs"] == {"style": "post", "finish": "matte-black", "height_cm": 14}
    assert [legs[c]["surcharge"] for c in ("black-metal", "light-oak", "dark-wood", "walnut-cone", "brass-metal")] == [6000, 0, 3000, 5000, 9000]
    assert chair["basePrice"] == 84900 and chair["fromPrice"] == 84900
    assert chair["bodyHeightCm"] == 88
    assert "Forma One" not in chair["summary"]["en"] and "Forma One" not in chair["summary"]["uk"]
    ln = quote(client, line("forma-armchair", **chair["defaultSelection"]))["lines"][0]
    assert ln["unitPrice"] == 84900 + 6000
    assert ln["dimensions"] == {"widthCm": 88, "depthCm": 90, "heightCm": 88 + 14}
    assert ln["spec"]["supports"] == {"style": "post", "kind": "legs", "count": 4, "heightCm": 14}
    # Other products keep their own "Black metal" (Forma One: the sled frame).
    one = catalog(client)["forma-one"]
    one_legs = {o["code"]: o for g in one["groups"] if g["code"] == "legs" for o in g["options"]}
    assert one_legs["black-metal"]["attrs"]["style"] == "sled"


def test_six_materials_six_legs_and_palettes(client):
    c = catalog(client)
    one = {g["code"]: g for g in c["forma-one"]["groups"]}
    assert [o["code"] for o in one["fabric"]["options"]] == ["linen", "velvet", "boucle", "chenille", "microfiber", "leather"]
    legs_all = {o["code"] for p in c.values() for g in p["groups"] if g["code"] == "legs" for o in g["options"]}
    assert legs_all == {"light-oak", "dark-wood", "walnut-cone", "black-metal", "brass-metal", "hidden-plinth"}
    rule = next(r for r in c["forma-one"]["compat"] if r["from"] == "fabric" and r["to"] == "color")
    for material, colors in rule["allowed"].items():
        assert 6 <= len(colors) <= 8, material
    assert set(rule["allowed"]["leather"]) == {"cream", "caramel", "cognac", "chocolate", "espresso", "black"}
    assert not set(rule["allowed"]["leather"]) & set(rule["allowed"]["linen"])


# ---------- allowed and rejected combinations ----------
def test_allowed_configurations_of_new_products(client):
    data = quote(client,
                 line("forma-slim", size="three-seat", fabric="leather", color="cognac", legs="brass-metal"),
                 line("forma-lounge", size="two-seat", fabric="boucle", color="ivory", legs="dark-wood"),
                 line("forma-corner", chaise="left", fabric="chenille", color="midnight", legs="walnut-cone"),
                 line("forma-armchair", fabric="velvet", color="sage", legs="black-metal"),
                 line("forma-ottoman", fabric="leather", color="black", legs="hidden-plinth"))
    assert [ln["ok"] for ln in data["lines"]] == [True] * 5


def test_rejected_combinations(client):
    data = quote(client,
                 # model -> materials: no bouclé on Slim, no leather on the corner sofa
                 line("forma-slim", size="two-seat", fabric="boucle", color="sand", legs="light-oak"),
                 line("forma-corner", chaise="right", fabric="leather", color="cognac", legs="light-oak"),
                 # model -> legs: no hidden plinth under the open wooden frame (reference 02)
                 line("forma-corner", chaise="right", fabric="linen", color="ivory", legs="hidden-plinth"),
                 # model -> legs: no sled frame under the rounded Lounge (reference 03)
                 line("forma-lounge", size="two-seat", fabric="linen", color="sand", legs="black-metal"),
                 # model -> legs: no hidden plinth for Forma One
                 line("forma-one", size="two-seat", fabric="linen", color="sand", legs="hidden-plinth"),
                 # no size for an armchair
                 line("forma-armchair", size="two-seat", fabric="linen", color="sand", legs="light-oak"),
                 # unknown chaise side
                 line("forma-corner", chaise="middle", fabric="linen", color="sand", legs="light-oak"))
    codes = [ln["error"]["code"] for ln in data["lines"]]
    assert codes == ["unknown_option", "unknown_option", "unknown_option", "unknown_option", "unknown_option",
                     "option_groups_mismatch", "unknown_option"]
    assert data["total"] == 0


def test_colours_that_do_not_belong_to_the_material(client):
    data = quote(client,
                 line("forma-armchair", fabric="leather", color="sand", legs="light-oak"),
                 line("forma-armchair", fabric="linen", color="cognac", legs="light-oak"),
                 line("forma-ottoman", fabric="microfiber", color="clay", legs="light-oak"))
    assert [ln["error"]["code"] for ln in data["lines"]] == ["incompatible_options"] * 3


def test_direct_order_with_forbidden_combination_is_rejected(client, conn):
    bad = line("forma-armchair", fabric="leather", color="sand", legs="light-oak")
    res = client.post("/api/orders", json=order_payload(token="tok_forbidden_combo01", items=[bad], expected_total=0))
    assert res.status_code == 422 and res.get_json()["error"]["code"] == "incompatible_options"
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0


# ---------- prices ----------
def test_from_price_is_the_cheapest_allowed_configuration(client, conn):
    products = load_catalog(conn)
    c = catalog(client)
    for code, p in products.items():
        cheapest = min(unit_price(p, s) for s in valid_selections(p))
        assert c[code]["fromPrice"] == cheapest, code
        sel = c[code]["fromSelection"]
        assert quote(client, line(code, **sel))["lines"][0]["unitPrice"] == cheapest
    assert c["forma-one"]["fromPrice"] == 129900  # existing Forma One tariff unchanged


def test_surcharges_quantity_and_integer_cents(client):
    data = quote(client,
                 line("forma-corner", 2, chaise="left", fabric="chenille", color="midnight", legs="walnut-cone"),
                 line("forma-armchair", 3, fabric="leather", color="cognac", legs="brass-metal"),
                 line("forma-ottoman", 1, fabric="boucle", color="ivory", legs="hidden-plinth"))
    a, b, c = data["lines"]
    assert a["unitPrice"] == 249900 + 0 + 25000 + 0 + 8000 == 282900 and a["lineTotal"] == 565800
    assert b["unitPrice"] == 84900 + 30000 + 0 + 9000 == 123900 and b["lineTotal"] == 371700
    assert c["unitPrice"] == 49900 + 8000 + 0 + 0 == 57900
    assert data["total"] == 565800 + 371700 + 57900 and data["units"] == 6
    for ln in (a, b, c):
        assert sum(x["amount"] for x in ln["breakdown"]) == ln["unitPrice"]
        assert all(isinstance(v, int) and not isinstance(v, bool) for v in (ln["unitPrice"], ln["lineTotal"]))


def test_tampered_prices_are_ignored_for_new_products(client):
    item = {**line("forma-ottoman", fabric="linen", color="sand", legs="light-oak"), "unitPrice": 1, "lineTotal": 1}
    assert quote(client, item)["lines"][0]["unitPrice"] == 49900


# ---------- dimensions and supports ----------
def test_dimensions_follow_construction_and_legs(client):
    d = lambda *items: [ln["dimensions"] for ln in quote(client, *items)["lines"]]
    one, corner, armchair, ottoman = d(
        line("forma-lounge", size="three-seat", fabric="linen", color="sand", legs="dark-wood"),
        line("forma-corner", chaise="right", fabric="linen", color="sand", legs="walnut-cone"),
        line("forma-armchair", fabric="linen", color="sand", legs="walnut-cone"),
        line("forma-ottoman", fabric="linen", color="sand", legs="light-oak"))
    assert one == {"widthCm": 254, "depthCm": 104, "heightCm": 66 + 12}
    assert corner == {"widthCm": 262, "depthCm": 160, "heightCm": 64 + 15, "backDepthCm": 92}
    assert armchair == {"widthCm": 88, "depthCm": 90, "heightCm": 88 + 15}
    assert ottoman == {"widthCm": 84, "depthCm": 64, "heightCm": 30 + 12}


def test_supports_count_and_height(client):
    spec = lambda item: quote(client, item)["lines"][0]["spec"]["supports"]
    assert spec(line("forma-one", size="two-seat", fabric="linen", color="sand", legs="light-oak"))["count"] == 4
    assert spec(line("forma-one", size="three-seat", fabric="linen", color="sand", legs="light-oak"))["count"] == 6
    assert spec(line("forma-one", size="three-seat", fabric="linen", color="sand", legs="black-metal"))["count"] == 3
    # Forma Slim builds "Black metal" as thin posts: 4 legs, 6 under the long 3-seat frame
    assert spec(line("forma-slim", size="two-seat", fabric="linen", color="sand", legs="black-metal"))["count"] == 4
    assert spec(line("forma-slim", size="three-seat", fabric="linen", color="sand", legs="black-metal"))["count"] == 6
    assert spec(line("forma-corner", chaise="left", fabric="linen", color="sand", legs="light-oak"))["count"] == 8
    plinth = spec(line("forma-ottoman", fabric="linen", color="sand", legs="hidden-plinth"))
    assert (plinth["kind"], plinth["count"], plinth["heightCm"]) == ("plinth", 1, 3)
    c = catalog(client)
    assert c["forma-corner"]["legSpecs"]["left|light-oak"]["count"] == 8


# ---------- orders ----------
def mixed_items():
    return [
        line("forma-lounge", 1, size="two-seat", fabric="velvet", color="midnight", legs="hidden-plinth"),
        line("forma-armchair", 2, fabric="leather", color="cognac", legs="brass-metal"),
        line("forma-ottoman", 1, fabric="leather", color="cognac", legs="light-oak"),
    ]


def test_order_with_different_products_keeps_full_snapshot(client, conn):
    total = quote(client, *mixed_items())["total"]
    res = client.post("/api/orders", json=order_payload(token="tok_mixed_products_01", items=mixed_items(), expected_total=total))
    assert res.status_code == 201
    rows = conn.execute("SELECT product_code, quantity, width_cm, height_cm, spec_json, options_json FROM order_items ORDER BY line_no").fetchall()
    assert [r["product_code"] for r in rows] == ["forma-lounge", "forma-armchair", "forma-ottoman"]
    spec = json.loads(rows[0]["spec_json"])
    assert spec["category"] == "straight" and spec["supports"]["kind"] == "plinth"
    assert spec["dimensions"]["heightCm"] == rows[0]["height_cm"] == 69 and spec["currency"] == "USD"
    assert json.loads(rows[1]["spec_json"])["supports"]["count"] == 4
    names = {o["group"]: o["name"]["en"] for o in json.loads(rows[1]["options_json"])}
    assert names["fabric"] == "Leather" and names["legs"] == "Brass-finish metal"

    # Same token, same request -> the stored order, no duplicate.
    again = client.post("/api/orders", json=order_payload(token="tok_mixed_products_01", items=mixed_items(), expected_total=total))
    assert again.status_code == 200 and again.get_json()["replayed"] is True
    assert again.get_json()["orderNumber"] == res.get_json()["orderNumber"]
    assert conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 1


def test_catalogue_change_does_not_alter_stored_orders(client, conn):
    from app.seed import PRODUCTS, seed_catalog
    import copy
    total = quote(client, *mixed_items())["total"]
    client.post("/api/orders", json=order_payload(token="tok_snapshot_check_01", items=mixed_items(), expected_total=total))
    before = [tuple(r) for r in conn.execute("SELECT * FROM order_items ORDER BY id")]
    changed = copy.deepcopy(PRODUCTS)
    for p in changed:
        p["base_price"] += 10000
        p["name_en"] += " II"
    seed_catalog(conn, changed)
    assert [tuple(r) for r in conn.execute("SELECT * FROM order_items ORDER BY id")] == before
    assert conn.execute("SELECT total FROM orders").fetchone()[0] == total
    seed_catalog(conn)  # back to the real catalogue


# ---------- pages ----------
def test_configurator_has_a_stable_link_per_product(client):
    for code in PRODUCT_CODES:
        res = client.get(f"/configure/{code}")
        assert res.status_code == 200
        assert f'data-product-code="{code}"' in res.get_data(as_text=True)
    for bad in ("/configure/forma-two", "/configure/FORMA-ONE", "/configure/" + "x" * 60):
        assert client.get(bad).status_code == 404


# ---------- migration v2 -> v3 ----------
V2_SCHEMA = """
CREATE TABLE products (code TEXT PRIMARY KEY, name_en TEXT NOT NULL, name_uk TEXT NOT NULL,
  summary_en TEXT NOT NULL, summary_uk TEXT NOT NULL, base_price INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
  body_height_cm INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE option_groups (product_code TEXT NOT NULL REFERENCES products(code), code TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_code, code));
CREATE TABLE options (product_code TEXT NOT NULL, group_code TEXT NOT NULL, code TEXT NOT NULL, name_en TEXT NOT NULL,
  name_uk TEXT NOT NULL, description_en TEXT NOT NULL DEFAULT '', description_uk TEXT NOT NULL DEFAULT '',
  surcharge INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, attrs TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (product_code, group_code, code),
  FOREIGN KEY (product_code, group_code) REFERENCES option_groups(product_code, code));
CREATE TABLE option_compat (product_code TEXT NOT NULL, group_a TEXT NOT NULL, code_a TEXT NOT NULL,
  group_b TEXT NOT NULL, code_b TEXT NOT NULL, PRIMARY KEY (product_code, group_a, code_a, group_b, code_b));
CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT NOT NULL UNIQUE, request_token TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'demo_received', currency TEXT NOT NULL,
  total INTEGER NOT NULL, units INTEGER NOT NULL, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL, city TEXT NOT NULL, street TEXT NOT NULL, apartment TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL DEFAULT '');
CREATE TABLE order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL, product_code TEXT NOT NULL, product_name_en TEXT NOT NULL, product_name_uk TEXT NOT NULL,
  options_json TEXT NOT NULL, width_cm INTEGER NOT NULL, depth_cm INTEGER NOT NULL, height_cm INTEGER NOT NULL,
  base_price INTEGER NOT NULL, unit_price INTEGER NOT NULL, quantity INTEGER NOT NULL, line_total INTEGER NOT NULL,
  breakdown_json TEXT NOT NULL, UNIQUE (order_id, line_no));
"""


def make_v2_database(path):
    conn = sqlite3.connect(path)
    conn.executescript(V2_SCHEMA)
    conn.execute("""INSERT INTO products VALUES ('forma-one', 'Forma One', 'Forma One', 's', 's', 129900, 'USD', 64, 1, 1)""")
    conn.execute("INSERT INTO option_groups VALUES ('forma-one', 'size', 0)")
    conn.execute("""INSERT INTO options (product_code, group_code, code, name_en, name_uk, surcharge, is_default, sort, attrs)
                    VALUES ('forma-one', 'size', 'two-seat', '2-seat', 'Двомісний', 0, 1, 0, '{"seats": 2, "width_cm": 172, "depth_cm": 92}')""")
    conn.execute("""INSERT INTO orders (public_id, request_token, request_hash, created_at, currency, total, units,
                    customer_name, customer_email, customer_phone, city, street)
                    VALUES ('FS-V2ORDER1', 'v2_order_token_00001', 'h', '2026-11-17T10:00:00+00:00', 'USD', 129900, 1,
                    'Old Customer', 'old@example.com', '+1 555 000 0000', 'Testville', 'Old Street 1')""")
    conn.execute("""INSERT INTO order_items (order_id, line_no, product_code, product_name_en, product_name_uk, options_json,
                    width_cm, depth_cm, height_cm, base_price, unit_price, quantity, line_total, breakdown_json)
                    VALUES (1, 1, 'forma-one', 'Forma One', 'Forma One', '[]', 172, 92, 76, 129900, 129900, 1, 129900, '[]')""")
    conn.execute("PRAGMA user_version = 2")
    conn.commit()
    conn.close()


def test_migration_v2_to_v3_keeps_orders_and_backs_up(tmp_path):
    db = tmp_path / "forma.sqlite3"
    make_v2_database(db)
    old_item = sqlite3.connect(db).execute("SELECT * FROM order_items").fetchone()
    create_app({"TESTING": True, "DATABASE": str(db)})
    conn = dbmod.connect(str(db))
    assert conn.execute("PRAGMA user_version").fetchone()[0] == LATEST
    assert [r[0] for r in conn.execute("SELECT code FROM products ORDER BY sort")] == PRODUCT_CODES
    item = conn.execute("SELECT * FROM order_items").fetchone()
    assert tuple(item)[:len(old_item)] == old_item and item["spec_json"] == "{}"
    assert tuple(conn.execute("SELECT public_id, total, currency FROM orders").fetchone()) == ("FS-V2ORDER1", 129900, "USD")
    assert conn.execute("SELECT base_price FROM products WHERE code='forma-one'").fetchone()[0] == 129900
    backups = list((tmp_path / "backups").glob(f"forma-*-before-v{LATEST}.sqlite3"))
    assert len(backups) == 1
    old = sqlite3.connect(backups[0])
    assert old.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 1
    assert old.execute("PRAGMA user_version").fetchone()[0] == 2
    old.close()
    # Running again: no second backup, no duplicates.
    create_app({"TESTING": True, "DATABASE": str(db)})
    assert len(list((tmp_path / "backups").glob("*.sqlite3"))) == 1
    assert conn.execute("SELECT COUNT(*) FROM products").fetchone()[0] == len(PRODUCT_CODES)
    conn.close()


def test_order_from_old_client_without_new_fields_still_works(client):
    """Requests carry only product, options and quantity; nothing new is required."""
    item = line("forma-one", size="two-seat", fabric="linen", color="sand", legs="light-oak")
    res = client.post("/api/orders", json=order_payload(token="tok_old_client_00001", items=[item], expected_total=129900))
    assert res.status_code == 201
    assert CUSTOMER["name"] == "Test Person"
