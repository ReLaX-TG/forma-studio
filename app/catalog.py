"""Read the catalogue from SQLite, validate configurations and calculate prices.

All money values are integers in minor units of the catalogue currency
(USD cents in the current catalogue). No floats are used.

Dimensions are kept in one unit - whole centimetres - and converted for
display in the browser only.
"""
from __future__ import annotations

import itertools
import json
import sqlite3
from dataclasses import dataclass, field

from .errors import ApiError

MAX_QUANTITY = 10
MAX_LINES = 20
MAX_UNITS = 30

# Groups that define the construction of a product (at most one per product).
CONSTRUCTION_GROUPS = ("size", "chaise")
# Frames wider than this get intermediate supports (front and back centre).
LONG_FRAME_CM = 190


@dataclass
class Option:
    group: str
    code: str
    name_en: str
    name_uk: str
    description_en: str
    description_uk: str
    surcharge: int
    is_default: bool
    sort: int
    attrs: dict
    default_surcharge: int = 0
    overridden: bool = False


@dataclass
class Product:
    code: str
    name_en: str
    name_uk: str
    summary_en: str
    summary_uk: str
    base_price: int
    currency: str
    body_height_cm: int
    category: str = "straight"
    attrs: dict = field(default_factory=dict)
    # v9: shown in the shop (admin); default (seed) values of the fields the
    # admin may override, and which of them are currently overridden.
    visible: bool = True
    defaults: dict = field(default_factory=dict)
    overridden: set = field(default_factory=set)
    groups: list[str] = field(default_factory=list)
    options: dict[str, dict[str, Option]] = field(default_factory=dict)
    # {(group_a, group_b): {code_a: {code_b, ...}}}
    compat: dict[tuple[str, str], dict[str, set[str]]] = field(default_factory=dict)

    @property
    def description_en(self) -> str:
        return self.attrs.get("description_en", self.summary_en)

    @property
    def description_uk(self) -> str:
        return self.attrs.get("description_uk", self.summary_uk)

    @property
    def construction_group(self) -> str | None:
        return next((g for g in self.groups if g in CONSTRUCTION_GROUPS), None)


PRODUCT_OVERRIDE_FIELDS = ("name_en", "name_uk", "summary_en", "summary_uk", "description_en", "description_uk", "base_price")


def load_catalog(conn: sqlite3.Connection) -> dict[str, Product]:
    """All active products, hidden ones included (Product.visible says which).
    Administrator overrides (product_overrides / option_overrides) are laid
    over the seed values here, so every price and text the shop uses comes
    from one place. Callers that serve the shop filter on `visible`."""
    products: dict[str, Product] = {}
    overrides = {row["code"]: row for row in conn.execute("SELECT * FROM product_overrides")}
    for row in conn.execute("SELECT * FROM products WHERE active = 1 ORDER BY sort, code"):
        attrs = json.loads(row["attrs"] or "{}")
        # The configurator description defaults to the *standard* short
        # description, so editing the short text in the admin does not
        # silently change the configurator text too.
        attrs.setdefault("description_en", row["summary_en"])
        attrs.setdefault("description_uk", row["summary_uk"])
        p = Product(
            code=row["code"], name_en=row["name_en"], name_uk=row["name_uk"],
            summary_en=row["summary_en"], summary_uk=row["summary_uk"],
            base_price=int(row["base_price"]), currency=row["currency"],
            body_height_cm=int(row["body_height_cm"]),
            category=row["category"], attrs=attrs,
            visible=bool(row["visible"]) if "visible" in row.keys() else True,
        )
        p.defaults = {
            "name_en": p.name_en, "name_uk": p.name_uk, "summary_en": p.summary_en, "summary_uk": p.summary_uk,
            "description_en": p.description_en, "description_uk": p.description_uk, "base_price": p.base_price,
        }
        ov = overrides.get(p.code)
        if ov is not None:
            for f in PRODUCT_OVERRIDE_FIELDS:
                if ov[f] is None:
                    continue
                p.overridden.add(f)
                if f == "base_price":
                    p.base_price = int(ov[f])
                elif f.startswith("description_"):
                    p.attrs = {**p.attrs, f: ov[f]}
                else:
                    setattr(p, f, ov[f])
        products[p.code] = p
    for row in conn.execute("SELECT * FROM option_groups ORDER BY product_code, sort"):
        p = products.get(row["product_code"])
        if p:
            p.groups.append(row["code"])
            p.options[row["code"]] = {}
    option_ov = {(r["product_code"], r["group_code"], r["code"]): int(r["surcharge"])
                 for r in conn.execute("SELECT product_code, group_code, code, surcharge FROM option_overrides")}
    for row in conn.execute("SELECT * FROM options WHERE active = 1 ORDER BY product_code, group_code, sort"):
        p = products.get(row["product_code"])
        if p and row["group_code"] in p.options:
            key = (row["product_code"], row["group_code"], row["code"])
            default = int(row["surcharge"])
            p.options[row["group_code"]][row["code"]] = Option(
                group=row["group_code"], code=row["code"],
                name_en=row["name_en"], name_uk=row["name_uk"],
                description_en=row["description_en"], description_uk=row["description_uk"],
                surcharge=option_ov.get(key, default), is_default=bool(row["is_default"]),
                sort=int(row["sort"]), attrs=json.loads(row["attrs"]),
                default_surcharge=default, overridden=key in option_ov,
            )
    for p in products.values():
        # A group left without active options is no longer part of the product.
        p.groups = [g for g in p.groups if p.options.get(g)]
    for row in conn.execute("SELECT * FROM option_compat"):
        p = products.get(row["product_code"])
        if p:
            p.compat.setdefault((row["group_a"], row["group_b"]), {}).setdefault(row["code_a"], set()).add(row["code_b"])
    return products


def is_compatible(product: Product, selection: dict[str, str]) -> bool:
    for (ga, gb), mapping in product.compat.items():
        a = selection.get(ga)
        b = selection.get(gb)
        if a is None or b is None:
            continue
        if b not in mapping.get(a, set()):
            return False
    return True


def valid_selections(product: Product):
    """Every allowed configuration of a product (the catalogue is small)."""
    groups = product.groups
    for codes in itertools.product(*(product.options[g].keys() for g in groups)):
        sel = dict(zip(groups, codes))
        if is_compatible(product, sel):
            yield sel


def unit_price(product: Product, selection: dict[str, str]) -> int:
    return product.base_price + sum(product.options[g][selection[g]].surcharge for g in product.groups)


def default_selection(product: Product) -> dict[str, str]:
    """The marked defaults, repaired in group order if a rule excludes one."""
    sel = {}
    for g in product.groups:
        opts = sorted(product.options[g].values(), key=lambda o: o.sort)
        sel[g] = next((o.code for o in opts if o.is_default), opts[0].code)
    for g in product.groups:
        if not is_compatible(product, sel):
            for o in sorted(product.options[g].values(), key=lambda o: o.sort):
                if is_compatible(product, {**sel, g: o.code}):
                    sel[g] = o.code
                    break
    return sel


def cheapest_selection(product: Product) -> dict[str, str]:
    """The lowest-priced allowed configuration (ties: the default one)."""
    default = default_selection(product)
    best = None
    for sel in valid_selections(product):
        key = (unit_price(product, sel), sel != default)
        if best is None or key < best[0]:
            best = (key, sel)
    return best[1]


def is_furniture(product: Product) -> bool:
    """Tables, storage, chairs and poufs: products with their own parameter
    schema (no shared "legs" group). Sofas, the armchair and the ottoman keep
    the original upholstered-sofa rules below."""
    return product.attrs.get("family") == "furniture"


def _selected_attrs(product: Product, selection: dict[str, str]):
    for g in product.groups:
        yield product.options[g][selection[g]].attrs


def furniture_dimensions(product: Product, selection: dict[str, str]) -> dict:
    """Whole centimetres. The product gives the standard size; a selected
    option may set its own width / depth / height (a size, a section count)
    and may lift the piece (`lift_cm`: e.g. legs instead of a plinth)."""
    a = product.attrs
    dims = {"widthCm": int(a["width_cm"]), "depthCm": int(a["depth_cm"]), "heightCm": int(product.body_height_cm)}
    lift = 0
    for attrs in _selected_attrs(product, selection):
        for key, out in (("width_cm", "widthCm"), ("depth_cm", "depthCm"), ("height_cm", "heightCm")):
            if key in attrs:
                dims[out] = int(attrs[key])
        lift += int(attrs.get("lift_cm", 0))
    dims["heightCm"] += lift
    return dims


def furniture_supports(product: Product, selection: dict[str, str]) -> dict:
    """How the piece stands: the product's standard supports, updated by the
    selected options in group order. A long piece may get extra supports
    (`wide_over_cm` / `wide_count`)."""
    spec = dict(product.attrs.get("supports", {}))
    for attrs in _selected_attrs(product, selection):
        spec.update(attrs.get("supports", {}))
    over = spec.pop("wide_over_cm", None)
    wide = spec.pop("wide_count", None)
    if over is not None and furniture_dimensions(product, selection)["widthCm"] >= int(over):
        spec["count"] = int(wide)
    return {"style": spec.get("style", ""), "kind": spec.get("kind", "legs"),
            "count": int(spec.get("count", 0)), "heightCm": int(spec.get("heightCm", 0))}


def dimensions(product: Product, selection: dict[str, str]) -> dict:
    if is_furniture(product):
        return furniture_dimensions(product, selection)
    cg = product.construction_group
    src = product.options[cg][selection[cg]].attrs if cg else product.attrs
    legs = product.options["legs"][selection["legs"]].attrs
    dims = {
        "widthCm": int(src["width_cm"]),
        "depthCm": int(src["depth_cm"]),
        "heightCm": int(product.body_height_cm) + int(legs["height_cm"]),
    }
    if "back_depth_cm" in src:  # corner sofa: depth of the part without the chaise
        dims["backDepthCm"] = int(src["back_depth_cm"])
    return dims


def leg_spec(product: Product, selection: dict[str, str]) -> dict:
    """How the piece stands on the floor: style, number of supports, height.
    The 3D view places exactly this number of supports."""
    if is_furniture(product):
        return furniture_supports(product, selection)
    legs = product.options["legs"][selection["legs"]].attrs
    style = legs["style"]
    width = dimensions(product, selection)["widthCm"]
    model = product.attrs.get("model", "straight")
    long_frame = width > LONG_FRAME_CM
    if style == "plinth":
        count, kind = 1, "plinth"
    elif style == "sled":
        # Two side frames; a long frame also gets a hidden centre glide.
        count, kind = (3 if long_frame else 2), "frames"
    elif model == "corner":
        # Open L-shaped frame: four outer corners, both chaise front corners,
        # the inner corner, plus two set-back supports under the stretchers
        # (long spans of the main part and of the chaise).
        count, kind = 8, "legs"
    else:
        count, kind = (6 if long_frame and model == "straight" else 4), "legs"
    return {"style": style, "kind": kind, "count": count, "heightCm": int(legs["height_cm"])}


def construction_key(product: Product, selection: dict[str, str]) -> str:
    if is_furniture(product):
        # Every group that shapes the piece (sizes, sections, shape, base...).
        return "|".join(f"{g}={selection[g]}" for g in product.groups
                        if g in product.attrs.get("geometry_groups", []))
    cg = product.construction_group
    return selection[cg] if cg else "_"


# Order of the catalogue categories (sofas and armchairs first, as before).
CATEGORY_ORDER = ["straight", "corner", "armchair", "coffee-table", "storage", "dining-table", "chair", "pouf", "ottoman"]


def visible_products(products: dict[str, Product]) -> dict[str, Product]:
    return {code: p for code, p in products.items() if p.visible}


def catalog_to_public(products: dict[str, Product]) -> dict:
    """The shop's catalogue: visible products only. Hidden ones are listed by
    code and name only, so an old cart can still say *which* product is no
    longer available (it cannot be configured, priced or ordered)."""
    hidden = [{
        "code": p.code,
        "name": {"en": p.name_en, "uk": p.name_uk},
        # names of the option groups and options, so the cart can describe the line
        "groups": [{"code": g, "options": {o.code: {"en": o.name_en, "uk": o.name_uk} for o in p.options[g].values()}}
                   for g in p.groups],
    } for p in products.values() if not p.visible]
    products = visible_products(products)
    out = []
    for p in products.values():
        cheapest = cheapest_selection(p)
        default = default_selection(p)
        leg_specs = {}
        if not is_furniture(p):
            for sel in valid_selections(p):
                leg_specs[f"{construction_key(p, sel)}|{sel['legs']}"] = leg_spec(p, sel)
        out.append({
            "code": p.code,
            "name": {"en": p.name_en, "uk": p.name_uk},
            "summary": {"en": p.summary_en, "uk": p.summary_uk},
            "description": {"en": p.description_en, "uk": p.description_uk},
            "category": p.category,
            "family": p.attrs.get("family", "sofa"),
            "model": p.attrs.get("model", "straight"),
            "style": p.attrs.get("style", "one"),
            "attrs": p.attrs,
            "constructionGroup": None if is_furniture(p) else p.construction_group,
            "basePrice": p.base_price,
            "currency": p.currency,
            "bodyHeightCm": p.body_height_cm,
            # "From" = the cheapest allowed configuration (not just the base price).
            "fromPrice": unit_price(p, cheapest),
            "fromSelection": cheapest,
            "defaultSelection": default,
            "defaultDimensions": dimensions(p, default),
            "legSpecs": leg_specs,
            "groups": [
                {
                    "code": g,
                    "options": [
                        {
                            "code": o.code,
                            "name": {"en": o.name_en, "uk": o.name_uk},
                            "description": {"en": o.description_en, "uk": o.description_uk},
                            "surcharge": o.surcharge,
                            "default": o.is_default,
                            "attrs": o.attrs,
                        }
                        for o in sorted(p.options[g].values(), key=lambda o: o.sort)
                    ],
                }
                for g in p.groups
            ],
            "compat": [
                {"from": ga, "to": gb, "allowed": {a: sorted(bs) for a, bs in mapping.items()}}
                for (ga, gb), mapping in p.compat.items()
            ],
        })
    return {
        "currency": catalog_currency(products),
        "demoPrices": True,
        "taxAndShippingIncluded": False,
        "limits": {"maxQuantity": MAX_QUANTITY, "maxLines": MAX_LINES, "maxUnits": MAX_UNITS},
        "categories": sorted({p.category for p in products.values()},
                             key=lambda c: CATEGORY_ORDER.index(c) if c in CATEGORY_ORDER else 99),
        "products": out,
        "unavailable": hidden,
    }


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def parse_item(products: dict[str, Product], raw) -> tuple[Product, dict[str, str], int]:
    """Validate one requested line. Any client-supplied price fields are ignored."""
    if not isinstance(raw, dict):
        raise ApiError(422, "invalid_item")
    product_code = raw.get("product")
    if not isinstance(product_code, str) or product_code not in products:
        raise ApiError(422, "unknown_product")
    product = products[product_code]
    if not product.visible:
        # Hidden by the administrator: not sold now (old orders keep their snapshot).
        raise ApiError(422, "product_unavailable")

    options = raw.get("options")
    if not isinstance(options, dict):
        raise ApiError(422, "invalid_options")
    if set(options.keys()) != set(product.groups):
        raise ApiError(422, "option_groups_mismatch")
    selection: dict[str, str] = {}
    for group in product.groups:
        code = options[group]
        if not isinstance(code, str) or code not in product.options[group]:
            raise ApiError(422, "unknown_option", {"group": group})
        selection[group] = code
    if not is_compatible(product, selection):
        raise ApiError(422, "incompatible_options")

    qty = raw.get("quantity")
    if not _is_int(qty) or not 1 <= qty <= MAX_QUANTITY:
        raise ApiError(422, "invalid_quantity", {"max": MAX_QUANTITY})
    return product, selection, qty


def price_line(product: Product, selection: dict[str, str], qty: int) -> dict:
    breakdown = [{"kind": "base", "amount": product.base_price}]
    unit = product.base_price
    options_snapshot = []
    for group in product.groups:
        opt = product.options[group][selection[group]]
        unit += opt.surcharge
        breakdown.append({"kind": "option", "group": group, "code": opt.code, "amount": opt.surcharge})
        options_snapshot.append({
            "group": group, "code": opt.code,
            "name": {"en": opt.name_en, "uk": opt.name_uk},
            "surcharge": opt.surcharge, "attrs": opt.attrs,
        })
    dims = dimensions(product, selection)
    spec = {
        "category": product.category,
        "model": product.attrs.get("model", "straight"),
        "style": product.attrs.get("style", "one"),
        "construction": construction_key(product, selection),
        "dimensions": dims,
        "supports": leg_spec(product, selection),
        "unit": "cm",
    }
    return {
        "product": product.code,
        "productName": {"en": product.name_en, "uk": product.name_uk},
        "options": dict(selection),
        "optionsSnapshot": options_snapshot,
        "quantity": qty,
        "basePrice": product.base_price,
        "unitPrice": unit,
        "lineTotal": unit * qty,
        "breakdown": breakdown,
        "dimensions": dims,
        "spec": spec,
        "currency": product.currency,
    }


def quote_items(products: dict[str, Product], raw_items, *, strict: bool) -> dict:
    """Price a list of requested lines.

    strict=True  -> any invalid line raises ApiError (used for orders).
    strict=False -> invalid lines are reported per line (used by the cart).
    """
    if not isinstance(raw_items, list) or not raw_items:
        raise ApiError(422, "empty_cart")
    if len(raw_items) > MAX_LINES:
        raise ApiError(422, "too_many_lines", {"max": MAX_LINES})
    lines = []
    total = 0
    units = 0
    for index, raw in enumerate(raw_items):
        try:
            product, selection, qty = parse_item(products, raw)
        except ApiError as err:
            if strict:
                err.details = {**(err.details or {}), "index": index}
                raise
            lines.append({"index": index, "ok": False, "error": {"code": err.code, **(err.details or {})}})
            continue
        line = price_line(product, selection, qty)
        line["index"] = index
        line["ok"] = True
        lines.append(line)
        total += line["lineTotal"]
        units += qty
    if units > MAX_UNITS:
        raise ApiError(422, "too_many_units", {"max": MAX_UNITS})
    return {"currency": catalog_currency(products), "lines": lines, "total": total, "units": units}


def catalog_currency(products: dict[str, Product]) -> str:
    """The single currency of the active catalogue (all products must share it)."""
    currencies = {p.currency for p in products.values()} or {"USD"}
    if len(currencies) != 1:
        raise ApiError(503, "catalog_currency_mismatch")
    return currencies.pop()
