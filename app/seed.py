"""Demo catalogue for Forma Studio.

`seed_catalog` is idempotent: it upserts rows by their stable codes, marks
options that disappeared from this file as inactive and never touches orders.
All prices are DEMO values in integer minor units of the product currency
(USD cents: 129900 = $1,299.00). See docs/pricing-research.md for how they
were chosen; they are not a real manufacturer's price list.

Shared definitions (materials, colours, legs) are written once below; each
product then lists which of them it allows and at what surcharge. The rules
are stored per product in SQLite and served by the API - the browser never
keeps its own copy of them:
  model -> constructions (size / chaise side)   = the product's options
  model -> materials and legs                   = the product's options
  material -> colours                           = compat ("fabric", "color")
  model + construction -> legs                  = compat ("size", "legs") where needed
"""
from __future__ import annotations

import json
import sqlite3

# ---------- shared definitions ----------
COLORS = {
    # Fabric palette
    "ivory": ("Ivory", "Молочний", "#E6DDCD"),
    "sand": ("Sand", "Пісок", "#C9B293"),
    "stone": ("Stone grey", "Сірий камінь", "#A7A39C"),
    "sage": ("Sage", "Шавлія", "#939D84"),
    "clay": ("Clay", "Глина", "#A9694F"),
    "graphite": ("Graphite", "Графіт", "#4A4846"),
    "midnight": ("Midnight blue", "Нічна синь", "#2E3A50"),
    # Leather palette (natural tones)
    "cream": ("Cream", "Кремовий", "#E3D3B8"),
    "caramel": ("Caramel", "Карамельний", "#B07A45"),
    "cognac": ("Cognac", "Коньячний", "#8E4E28"),
    "chocolate": ("Chocolate", "Шоколадний", "#5A3626"),
    "espresso": ("Espresso", "Темно-коричневий", "#3B2A22"),
    "black": ("Black", "Чорний", "#1E1C1B"),
}
COLOR_ORDER = list(COLORS)

MATERIALS = {
    "linen": {
        "name_en": "Linen", "name_uk": "Льон",
        "description_en": "Washed linen blend: dry, matte hand and a visible slub weave.",
        "description_uk": "Пом’якшена лляна суміш: матова, суха на дотик, з помітним плетінням.",
        "colors": ["ivory", "sand", "stone", "sage", "clay", "graphite"],
    },
    "velvet": {
        "name_en": "Velvet", "name_uk": "Велюр",
        "description_en": "Dense velvet with a soft sheen that shifts with the light.",
        "description_uk": "Щільний велюр із м’яким блиском, що змінюється від світла.",
        "colors": ["sand", "stone", "clay", "sage", "graphite", "midnight"],
    },
    "boucle": {
        "name_en": "Bouclé", "name_uk": "Букле",
        "description_en": "Looped bouclé yarn with a deep, tactile texture.",
        "description_uk": "Петельна пряжа букле з глибокою тактильною фактурою.",
        "colors": ["ivory", "sand", "stone", "clay", "sage", "graphite"],
    },
    "chenille": {
        "name_en": "Chenille", "name_uk": "Шеніл",
        "description_en": "Soft chenille: a fine, short pile spun into the yarn, with a gentle lustre.",
        "description_uk": "М’який шеніл: дрібний короткий ворс у самій пряжі та легкий полиск.",
        "colors": ["ivory", "sand", "stone", "sage", "clay", "graphite", "midnight"],
    },
    "microfiber": {
        "name_en": "Microfiber", "name_uk": "Мікрофібра",
        "description_en": "Smooth microfiber with an even, very fine suede-like texture.",
        "description_uk": "Гладка мікрофібра з рівною, дуже дрібною фактурою, схожою на замшу.",
        "colors": ["ivory", "sand", "stone", "sage", "graphite", "midnight"],
    },
    "leather": {
        "name_en": "Leather", "name_uk": "Шкіра",
        "description_en": "The demo shows the look of natural leather: a visible grain and a soft satin sheen. No material composition is claimed.",
        "description_uk": "Демо показує вигляд натуральної шкіри: помітне зерно та м’який сатиновий блиск. Склад матеріалу не заявляється.",
        "colors": ["cream", "caramel", "cognac", "chocolate", "espresso", "black"],
    },
}

LEGS = {
    "light-oak": {
        "name_en": "Light oak", "name_uk": "Світлий дуб",
        "description_en": "Tapered round legs in oiled light oak.",
        "description_uk": "Звужені круглі ніжки зі світлого дуба під олією.",
        "attrs": {"style": "tapered", "finish": "oak", "height_cm": 12},
    },
    "dark-wood": {
        "name_en": "Dark wood", "name_uk": "Темне дерево",
        "description_en": "Square block legs in a dark walnut-tone stain.",
        "description_uk": "Квадратні ніжки-бруски з темним тонуванням під горіх.",
        "attrs": {"style": "block", "finish": "walnut", "height_cm": 12},
    },
    "walnut-cone": {
        "name_en": "Walnut cone", "name_uk": "Конічні з горіха",
        "description_en": "Slender conical legs in natural walnut, slightly taller.",
        "description_uk": "Тонкі конічні ніжки з натурального горіха, трохи вищі.",
        "attrs": {"style": "cone", "finish": "walnut-natural", "height_cm": 15},
    },
    "black-metal": {
        "name_en": "Black metal", "name_uk": "Чорний метал",
        "description_en": "Slim powder-coated steel sled frame.",
        "description_uk": "Тонка сталева рама-полоз із порошковим покриттям.",
        "attrs": {"style": "sled", "finish": "metal", "height_cm": 14},
    },
    "brass-metal": {
        "name_en": "Brass-finish metal", "name_uk": "Метал під латунь",
        "description_en": "Slim round steel legs with a brass-tone finish.",
        "description_uk": "Тонкі круглі сталеві ніжки з покриттям під латунь.",
        "attrs": {"style": "pin", "finish": "brass", "height_cm": 14},
    },
    "hidden-plinth": {
        "name_en": "Hidden plinth", "name_uk": "Прихований цоколь",
        "description_en": "A low plinth set back under the frame: the piece looks as if it floats, but it stands on the plinth.",
        "description_uk": "Низький цоколь, утоплений під корпусом: виріб ніби ширяє, але стоїть на цоколі.",
        "attrs": {"style": "plinth", "finish": "plinth", "height_cm": 3},
    },
}

CATEGORIES = ["straight", "corner", "armchair", "coffee-table", "storage", "dining-table", "chair", "pouf"]


def _material_options(surcharges: dict[str, int]) -> list[dict]:
    out = []
    for code, amount in surcharges.items():
        m = MATERIALS[code]
        out.append({"code": code, "name_en": m["name_en"], "name_uk": m["name_uk"],
                    "description_en": m["description_en"], "description_uk": m["description_uk"],
                    "surcharge": amount, "default": code == "linen", "attrs": {"material": code}})
    return out


def _color_options(materials, default_color="sand") -> list[dict]:
    used = {c for m in materials for c in MATERIALS[m]["colors"]}
    return [{"code": c, "name_en": COLORS[c][0], "name_uk": COLORS[c][1],
             "default": c == default_color, "attrs": {"hex": COLORS[c][2]}}
            for c in COLOR_ORDER if c in used]


def _leg_options(surcharges: dict[str, int], default: str, overrides=None) -> list[dict]:
    # `overrides`: per-product changes of a shared leg option (texts, attrs),
    # e.g. Forma Slim builds "Black metal" as four thin posts, not a sled frame.
    out = []
    for code, amount in surcharges.items():
        leg = {**LEGS[code], **(overrides or {}).get(code, {})}
        out.append({"code": code, "name_en": leg["name_en"], "name_uk": leg["name_uk"],
                    "description_en": leg["description_en"], "description_uk": leg["description_uk"],
                    "surcharge": amount, "default": code == default, "attrs": dict(leg["attrs"])})
    return out


def _product(code, *, name, summary_en, summary_uk, category, attrs, base_price, body_height_cm,
             sort, construction=None, materials, legs, default_legs, legs_by_construction=None,
             default_color="sand", leg_overrides=None):
    # Colours never change the price, so each product may show its own
    # standard colour; the default stays the cheapest configuration.
    groups = ([construction[0]] if construction else []) + ["fabric", "color", "legs"]
    options = {
        "fabric": _material_options(materials),
        "color": _color_options(materials, default_color),
        "legs": _leg_options(legs, default_legs, leg_overrides),
    }
    if construction:
        options[construction[0]] = construction[1]
    compat = {("fabric", "color"): {m: list(MATERIALS[m]["colors"]) for m in materials}}
    if legs_by_construction:
        compat[(construction[0], "legs")] = legs_by_construction
    return {
        "code": code, "name_en": name, "name_uk": name,
        "summary_en": summary_en, "summary_uk": summary_uk,
        "category": category, "attrs": attrs,
        "base_price": base_price, "currency": "USD",
        "body_height_cm": body_height_cm, "sort": sort,
        "groups": groups, "options": options, "compat": compat,
    }


PRODUCTS = [
    _product(
        "forma-one", name="Forma One", sort=1, category="straight",
        summary_en="A low, softly rounded sofa with deep seat cushions and a calm, architectural outline.",
        summary_uk="Низький, м’яко заокруглений диван із глибокими подушками та спокійним архітектурним силуетом.",
        attrs={"model": "straight", "style": "one"},
        base_price=129900,  # $1,299.00 - 2-seat, linen, light oak
        body_height_cm=64,
        construction=("size", [
            {"code": "two-seat", "name_en": "2-seat", "name_uk": "Двомісний",
             "description_en": "Compact frame for living rooms and studios.",
             "description_uk": "Компактна рама для вітальні чи студії.",
             "surcharge": 0, "default": True,
             "attrs": {"seats": 2, "width_cm": 172, "depth_cm": 92}},
            {"code": "three-seat", "name_en": "3-seat", "name_uk": "Тримісний",
             "description_en": "A longer frame with a third seat cushion.",
             "description_uk": "Довша рама з третьою подушкою сидіння.",
             "surcharge": 40000,
             "attrs": {"seats": 3, "width_cm": 222, "depth_cm": 92}},
        ]),
        materials={"linen": 0, "velvet": 15000, "boucle": 25000, "chenille": 15000,
                   "microfiber": 10000, "leather": 50000},
        legs={"light-oak": 0, "dark-wood": 5000, "black-metal": 10000,
              "walnut-cone": 8000, "brass-metal": 15000},
        default_legs="light-oak",
    ),
    _product(
        "forma-slim", name="Forma Slim", sort=2, category="straight",
        summary_en="A light, tailored sofa: very thin straight arms, one long seat cushion, two wide back cushions and a raised, airy stance.",
        summary_uk="Легкий, скроєний диван: дуже тонкі прямі підлокітники, одна довга подушка сидіння, дві широкі подушки спинки й піднятий, повітряний силует.",
        attrs={"model": "straight", "style": "slim"},
        base_price=109900, body_height_cm=62,
        construction=("size", [
            {"code": "two-seat", "name_en": "2-seat", "name_uk": "Двомісний",
             "description_en": "A narrow footprint for smaller rooms.",
             "description_uk": "Вузький корпус для невеликих кімнат.",
             "surcharge": 0, "default": True,
             "attrs": {"seats": 2, "width_cm": 168, "depth_cm": 86}},
            {"code": "three-seat", "name_en": "3-seat", "name_uk": "Тримісний",
             "description_en": "A longer frame with the same thin arms: still one seat cushion and two wider back cushions.",
             "description_uk": "Довша рама з тими самими тонкими підлокітниками: так само одна подушка сидіння та дві ширші подушки спинки.",
             "surcharge": 30000,
             "attrs": {"seats": 3, "width_cm": 214, "depth_cm": 86}},
        ]),
        materials={"linen": 0, "velvet": 15000, "chenille": 15000, "microfiber": 10000, "leather": 45000},
        legs={"light-oak": 0, "walnut-cone": 8000, "black-metal": 10000, "brass-metal": 15000},
        # Approved look (reference "Forma Slim - 01"): thin straight black legs
        # by default. The surcharge stays +$100, so the default configuration
        # costs $1,199; the cheapest ("from") price stays $1,099 with light oak.
        default_legs="black-metal", default_color="graphite",
        leg_overrides={"black-metal": {
            "description_en": "Four thin straight powder-coated steel legs with small foot caps.",
            "description_uk": "Чотири тонкі прямі сталеві ніжки з порошковим покриттям і невеликими опорними наконечниками.",
            "attrs": {"style": "post", "finish": "metal", "height_cm": 14},
        }},
    ),
    _product(
        "forma-lounge", name="Forma Lounge", sort=3, category="straight",
        summary_en="A low sofa with one rounded, continuous body: wide round arms flow into the back and hold deep seat and back cushions; it stands on hidden supports.",
        summary_uk="Низький диван із суцільним округлим корпусом: широкі округлі підлокітники плавно переходять у спинку й охоплюють глибокі подушки; стоїть на прихованих опорах.",
        attrs={"model": "straight", "style": "lounge"},
        base_price=179900, body_height_cm=66,
        construction=("size", [
            {"code": "two-seat", "name_en": "2-seat", "name_uk": "Двомісний",
             "description_en": "Two deep seats between wide arms.",
             "description_uk": "Два глибокі місця між широкими підлокітниками.",
             "surcharge": 0, "default": True,
             "attrs": {"seats": 2, "width_cm": 204, "depth_cm": 104}},
            {"code": "three-seat", "name_en": "3-seat", "name_uk": "Тримісний",
             "description_en": "Three deep seats for stretching out.",
             "description_uk": "Три глибокі місця, щоб витягнутися.",
             "surcharge": 50000,
             "attrs": {"seats": 3, "width_cm": 254, "depth_cm": 104}},
        ]),
        materials={"linen": 0, "velvet": 20000, "boucle": 30000, "chenille": 20000, "microfiber": 15000},
        # Approved look (reference "Forma Lounge - 03"): a rounded body with
        # rolled bottom edges on hidden supports. Supports must stand under the
        # flat part of the bottom: the recessed plinth (default) or solid block
        # legs set well back. Thin tapered legs and the sled frame no longer
        # fit (they would show under the rounded edges); they are not offered.
        # Prices unchanged: plinth $0, block legs +$50.
        legs={"hidden-plinth": 0, "dark-wood": 5000},
        default_legs="hidden-plinth", default_color="ivory",
        leg_overrides={"dark-wood": {
            "description_en": "Square dark walnut-tone block legs, set well back under the rounded body.",
            "description_uk": "Квадратні ніжки-бруски з темним тонуванням під горіх, глибоко під округлим корпусом.",
        }},
    ),
]

# Part B (corner sofa, armchair, ottoman) is appended below.
PRODUCTS += [
    _product(
        "forma-corner", name="Forma Corner", sort=4, category="corner",
        summary_en="A corner sofa on an open wooden frame with tapered legs: two wide seats and a long one-piece chaise on the left or the right, three soft back cushions and slim, slightly flared arms.",
        summary_uk="Кутовий диван на відкритій дерев’яній рамі з конічними ніжками: два широкі місця й довгий суцільний шезлонг ліворуч або праворуч, три м’які подушки спинки та тонкі, трохи розкриті підлокітники.",
        attrs={"model": "corner", "style": "corner"},
        base_price=249900, body_height_cm=64,
        construction=("chaise", [
            {"code": "right", "name_en": "Chaise on the right", "name_uk": "Шезлонг праворуч",
             "description_en": "Seen from the front, facing the sofa: the chaise is on your right.",
             "description_uk": "Якщо стояти перед диваном обличчям до нього, шезлонг праворуч від вас.",
             "surcharge": 0, "default": True,
             "attrs": {"side": "right", "seats": 2, "width_cm": 262, "depth_cm": 160, "back_depth_cm": 92}},
            {"code": "left", "name_en": "Chaise on the left", "name_uk": "Шезлонг ліворуч",
             "description_en": "Seen from the front, facing the sofa: the chaise is on your left.",
             "description_uk": "Якщо стояти перед диваном обличчям до нього, шезлонг ліворуч від вас.",
             "surcharge": 0,
             "attrs": {"side": "left", "seats": 2, "width_cm": 262, "depth_cm": 160, "back_depth_cm": 92}},
        ]),
        materials={"linen": 0, "velvet": 25000, "boucle": 35000, "chenille": 25000, "microfiber": 15000},
        # Approved look (reference "Forma Corner - 02"): an open wooden frame
        # under the whole soft part on tapered walnut legs. The frame is made
        # in the wood of the chosen legs, so only wooden legs are offered; the
        # hidden plinth no longer fits (it would hide the frame and the open
        # space under it) and is not offered. Surcharges unchanged; the default
        # is the walnut look of the reference (+$80), the "from" price stays
        # $2,499 with light oak.
        legs={"walnut-cone": 8000, "light-oak": 0, "dark-wood": 5000},
        default_legs="walnut-cone", default_color="ivory",
        leg_overrides={
            "walnut-cone": {
                "description_en": "Slender conical legs in natural walnut under an open walnut frame.",
                "description_uk": "Тонкі конічні ніжки з натурального горіха під відкритою рамою з горіха.",
            },
            "light-oak": {
                "description_en": "Tapered round legs in oiled light oak; the open frame in the same oak.",
                "description_uk": "Звужені круглі ніжки зі світлого дуба під олією; відкрита рама з того самого дуба.",
            },
            "dark-wood": {
                "description_en": "Square block legs; the open frame in the same dark walnut-tone stain.",
                "description_uk": "Квадратні ніжки-бруски; відкрита рама з тим самим темним тонуванням під горіх.",
            },
        },
    ),
    _product(
        "forma-armchair", name="Forma Armchair", sort=5, category="armchair",
        summary_en="A high-back armchair with small side wings: one smoothly upholstered body, low arms that rise into the wings, one wide seat cushion and slim splayed black metal legs.",
        summary_uk="Крісло з високою спинкою та невеликими боковими «крилами»: плавний суцільний оббитий корпус, низькі підлокітники, що піднімаються до крил, одна широка подушка сидіння й тонкі розставлені чорні металеві ніжки.",
        attrs={"model": "straight", "style": "armchair", "seats": 1, "width_cm": 88, "depth_cm": 90},
        # Approved look (reference "Forma Armchair - 03"): a high back, so the
        # body is 88 cm (was 66); width and depth unchanged. Overall height
        # with the black legs: 102 cm.
        base_price=84900, body_height_cm=88,
        materials={"linen": 0, "velvet": 10000, "boucle": 15000, "chenille": 10000,
                   "microfiber": 5000, "leather": 30000},
        legs={"black-metal": 6000, "light-oak": 0, "dark-wood": 3000, "walnut-cone": 5000, "brass-metal": 9000},
        # "Black metal" is built as four slim matte posts (was a sled frame)
        # and is the default. Surcharges unchanged: the default configuration
        # costs $909, the "from" price stays $849 with light oak.
        default_legs="black-metal", default_color="ivory",
        leg_overrides={"black-metal": {
            "description_en": "Four slim round matte black steel legs, splayed a little outwards, with small foot caps.",
            "description_uk": "Чотири тонкі круглі матові чорні сталеві ніжки, трохи розставлені назовні, з невеликими опорними наконечниками.",
            "attrs": {"style": "post", "finish": "matte-black", "height_cm": 14},
        }},
    ),
    _product(
        # v8: listed with the new poufs and the bench ("Poufs & benches");
        # the product itself, its options and prices are unchanged.
        "forma-ottoman", name="Forma Ottoman", sort=6, category="pouf",
        summary_en="An upholstered ottoman with a boxed, piped top cushion - a footrest or an extra seat.",
        summary_uk="Пуф із коробчастою подушкою з кантом зверху - підставка для ніг або додаткове місце.",
        attrs={"model": "ottoman", "style": "ottoman", "width_cm": 84, "depth_cm": 64},
        base_price=49900, body_height_cm=30,
        materials={"linen": 0, "velvet": 5000, "boucle": 8000, "chenille": 5000,
                   "microfiber": 3000, "leather": 20000},
        legs={"light-oak": 0, "dark-wood": 2000, "walnut-cone": 3000, "brass-metal": 6000, "hidden-plinth": 0},
        default_legs="light-oak", default_color="sage",
    ),
]

# Part C (v8): coffee tables, storage, dining, chairs, poufs - own schemas.
from .seed_furniture import furniture_products  # noqa: E402

PRODUCTS += furniture_products()


def seed_catalog(conn: sqlite3.Connection, products=None) -> None:
    products = PRODUCTS if products is None else products
    conn.execute("BEGIN IMMEDIATE")
    try:
        for p in products:
            conn.execute(
                """INSERT INTO products (code, name_en, name_uk, summary_en, summary_uk,
                       base_price, currency, body_height_cm, active, sort, category, attrs)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
                   ON CONFLICT(code) DO UPDATE SET
                       name_en=excluded.name_en, name_uk=excluded.name_uk,
                       summary_en=excluded.summary_en, summary_uk=excluded.summary_uk,
                       base_price=excluded.base_price, currency=excluded.currency,
                       body_height_cm=excluded.body_height_cm, active=1, sort=excluded.sort,
                       category=excluded.category, attrs=excluded.attrs""",
                (p["code"], p["name_en"], p["name_uk"], p["summary_en"], p["summary_uk"],
                 p["base_price"], p["currency"], p["body_height_cm"], p["sort"],
                 p.get("category", "straight"), json.dumps(p.get("attrs", {}), sort_keys=True)),
            )
            # Options of groups this product no longer uses become inactive
            # (the catalogue then skips the empty group); orders keep snapshots.
            conn.execute(
                f"UPDATE options SET active = 0 WHERE product_code = ? AND group_code NOT IN ({','.join('?' * len(p['groups']))})",
                (p["code"], *p["groups"]),
            )
            for gi, group in enumerate(p["groups"]):
                conn.execute(
                    """INSERT INTO option_groups (product_code, code, sort) VALUES (?, ?, ?)
                       ON CONFLICT(product_code, code) DO UPDATE SET sort=excluded.sort""",
                    (p["code"], group, gi),
                )
                conn.execute(
                    "UPDATE options SET active = 0 WHERE product_code = ? AND group_code = ?",
                    (p["code"], group),
                )
                for oi, o in enumerate(p["options"][group]):
                    conn.execute(
                        """INSERT INTO options (product_code, group_code, code, name_en, name_uk,
                               description_en, description_uk, surcharge, is_default, active, sort, attrs)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                           ON CONFLICT(product_code, group_code, code) DO UPDATE SET
                               name_en=excluded.name_en, name_uk=excluded.name_uk,
                               description_en=excluded.description_en,
                               description_uk=excluded.description_uk,
                               surcharge=excluded.surcharge, is_default=excluded.is_default,
                               active=1, sort=excluded.sort, attrs=excluded.attrs""",
                        (p["code"], group, o["code"], o["name_en"], o["name_uk"],
                         o.get("description_en", ""), o.get("description_uk", ""),
                         o.get("surcharge", 0), 1 if o.get("default") else 0, oi,
                         json.dumps(o.get("attrs", {}), sort_keys=True)),
                    )
            conn.execute("DELETE FROM option_compat WHERE product_code = ?", (p["code"],))
            for (ga, gb), mapping in p.get("compat", {}).items():
                for code_a, codes_b in mapping.items():
                    for code_b in codes_b:
                        conn.execute(
                            "INSERT INTO option_compat VALUES (?, ?, ?, ?, ?)",
                            (p["code"], ga, code_a, gb, code_b),
                        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def catalog_is_empty(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0
