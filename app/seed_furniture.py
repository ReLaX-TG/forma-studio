"""Living and dining furniture of the Forma collection (catalogue v8).

Twelve products with their own parameter schemas: coffee tables, storage,
a dining table, three chairs and three poufs. Unlike the sofas they have no
shared "legs" group; each product lists only the groups that concern it
(sizes, wood / stone / metal finishes, base, handles, upholstery...).

Rules used by the server (app/catalog.py) and mirrored in the browser:
  product attrs width_cm / depth_cm + body_height_cm = standard dimensions;
  an option may set width_cm / depth_cm / height_cm and add lift_cm;
  product attrs "supports", updated by option attrs "supports" = how it stands;
  compat pairs restrict combinations (fabric -> colour, shape -> base...).

All prices are DEMO values in USD cents, chosen after comparing regular US
retail prices of similar pieces (docs/pricing-research.md, checked
19.11.2026). Finishes are visual only: the catalogue does not claim solid
wood, natural stone or a fabric composition.
"""
from __future__ import annotations

# ---------- shared finishes (visual finishes, not material claims) ----------
WOODS = {
    "light-oak": {
        "name_en": "Light oak", "name_uk": "Світлий дуб",
        "description_en": "Light oak-look finish with a fine, straight grain and a matte oiled sheen.",
        "description_uk": "Оздоблення під світлий дуб: тонке пряме волокно й матовий олійний полиск.",
        "attrs": {"wood": "oak", "hex": "#C9A87C"},
    },
    "walnut": {
        "name_en": "Walnut", "name_uk": "Горіх",
        "description_en": "Warm walnut-look finish with a livelier figure and a soft satin sheen.",
        "description_uk": "Тепле оздоблення під горіх: виразніший малюнок і м’який сатиновий полиск.",
        "attrs": {"wood": "walnut-natural", "hex": "#7A5236"},
    },
    "dark-wood": {
        "name_en": "Dark-toned wood", "name_uk": "Темне тоноване дерево",
        "description_en": "Oak grain toned almost black-brown; the grain stays visible under the stain.",
        "description_uk": "Дубове волокно, тоноване майже до чорно-коричневого; малюнок видно крізь тонування.",
        "attrs": {"wood": "dark", "hex": "#3E2C22"},
    },
}

METALS = {
    "matte-black": {
        "name_en": "Matte black", "name_uk": "Матовий чорний",
        "description_en": "Matte black powder-coat look on slim steel profiles.",
        "description_uk": "Вигляд матового чорного порошкового покриття на тонких сталевих профілях.",
        "attrs": {"metal": "matte-black", "hex": "#1E1E1E"},
    },
    "light-metal": {
        "name_en": "Light matte metal", "name_uk": "Світлий матовий метал",
        "description_en": "A pale, warm grey matte metal finish with a soft brushed sheen.",
        "description_uk": "Світле тепло-сіре матове металеве оздоблення з м’яким шліфованим полиском.",
        "attrs": {"metal": "light-metal", "hex": "#B9B6AF"},
    },
}

STONES = {
    "travertine": {
        "name_en": "Light travertine look", "name_uk": "Під світлий травертин",
        "description_en": "Visual finish of light travertine: warm beige bands and small open pores. The demo shows the look only; no natural stone is claimed.",
        "description_uk": "Візуальне оздоблення під світлий травертин: теплі бежеві смуги й дрібні пори. Демо показує лише вигляд, натуральний камінь не заявляється.",
        "attrs": {"stone": "travertine", "hex": "#D9CBB2"},
    },
    "marble": {
        "name_en": "Light marble look", "name_uk": "Під світлий мармур",
        "description_en": "Visual finish of light marble: a white ground with soft grey veins and a gentle polish. Look only; no natural stone is claimed.",
        "description_uk": "Візуальне оздоблення під світлий мармур: білий фон із м’якими сірими прожилками й легким полиском. Лише вигляд, натуральний камінь не заявляється.",
        "attrs": {"stone": "marble", "hex": "#E8E5DF"},
    },
    "dark-stone": {
        "name_en": "Dark stone look", "name_uk": "Під темний камінь",
        "description_en": "Visual finish of a dark honed stone: charcoal with fine light flecks. Look only; no natural stone is claimed.",
        "description_uk": "Візуальне оздоблення під темний шліфований камінь: графітовий тон із дрібними світлими вкрапленнями. Лише вигляд, натуральний камінь не заявляється.",
        "attrs": {"stone": "dark-stone", "hex": "#3A3936"},
    },
}

PAINTS = {
    "ivory": ("Ivory lacquer", "Молочний лак", "#E7E0D3"),
    "sage": ("Sage lacquer", "Шавлієвий лак", "#9AA28A"),
    "clay": ("Clay lacquer", "Лак кольору глини", "#A86D55"),
    "graphite": ("Graphite lacquer", "Графітовий лак", "#4A4846"),
}


def _opt(code, src, surcharge, default=False, **extra_attrs):
    return {"code": code, "name_en": src["name_en"], "name_uk": src["name_uk"],
            "description_en": src["description_en"], "description_uk": src["description_uk"],
            "surcharge": surcharge, "default": default, "attrs": {**src["attrs"], **extra_attrs}}


def _woods(surcharges, default="light-oak"):
    return [_opt(c, WOODS[c], s, c == default) for c, s in surcharges.items()]


def _metals(surcharges, default="matte-black"):
    return [_opt(c, METALS[c], s, c == default) for c, s in surcharges.items()]


def _stones(surcharges, default="travertine"):
    return [_opt(c, STONES[c], s, c == default) for c, s in surcharges.items()]


def _sized(code, name_en, name_uk, desc_en, desc_uk, surcharge, default=False, **attrs):
    return {"code": code, "name_en": name_en, "name_uk": name_uk,
            "description_en": desc_en, "description_uk": desc_uk,
            "surcharge": surcharge, "default": default, "attrs": attrs}


def furniture_products():
    from .seed import MATERIALS, _color_options, _material_options

    def upholstery(materials, default_color):
        return {
            "fabric": _material_options(materials),
            "color": _color_options(materials, default_color),
        }, {("fabric", "color"): {m: list(MATERIALS[m]["colors"]) for m in materials}}

    def product(code, name, sort, category, *, summary_en, summary_uk, description_en, description_uk,
                attrs, base_price, height_cm, groups, options, compat=None, geometry_groups=()):
        assert set(groups) == set(options), code
        return {
            "code": code, "name_en": name, "name_uk": name,
            "summary_en": summary_en, "summary_uk": summary_uk,
            "category": category,
            "attrs": {"family": "furniture", "description_en": description_en, "description_uk": description_uk,
                      "geometry_groups": list(geometry_groups), **attrs},
            "base_price": base_price, "currency": "USD", "body_height_cm": height_cm, "sort": sort,
            "groups": groups, "options": options, "compat": compat or {},
        }

    out = []

    # ---------------- A. Forma Table Round ----------------
    out.append(product(
        "forma-table-round", "Forma Table Round", 10, "coffee-table",
        summary_en="A round coffee table on one solid central pedestal, with a thick top and a softly rounded edge.",
        summary_uk="Круглий журнальний столик на масивній центральній опорі, з товстою стільницею й м’яко заокругленим краєм.",
        description_en="A warm, modern round coffee table. A 4 cm top with a softly rounded edge rests on a solid "
                       "cylindrical pedestal with a wider foot disc, so nothing gets in the way of your knees. "
                       "Top and pedestal share the chosen wood finish. Two diameters.",
        description_uk="Теплий сучасний круглий журнальний столик. Стільниця завтовшки 4 см із м’яко заокругленим краєм "
                       "лежить на масивній циліндричній опорі з ширшим диском-основою, тож ніщо не заважає колінам. "
                       "Стільниця й опора в одному оздобленні дерева. Два діаметри.",
        attrs={"model": "table-round", "style": "table-round", "width_cm": 80, "depth_cm": 80,
               "supports": {"style": "pedestal", "kind": "pedestal", "count": 1}},
        base_price=54900,  # $549.00 - 80 cm, light oak
        height_cm=40,
        groups=["diameter", "wood"],
        geometry_groups=["diameter"],
        options={
            "diameter": [
                _sized("d80", "Ø 80 cm", "Ø 80 см", "For a 2-seat sofa or a smaller living room.",
                       "Для двомісного дивана або невеликої вітальні.", 0, True, width_cm=80, depth_cm=80, label="d"),
                _sized("d95", "Ø 95 cm", "Ø 95 см", "For a 3-seat or a corner sofa.",
                       "Для тримісного або кутового дивана.", 12000, width_cm=95, depth_cm=95, label="d"),
            ],
            "wood": _woods({"light-oak": 0, "walnut": 8000, "dark-wood": 6000}),
        },
    ))

    # ---------------- B. Forma Table Oval ----------------
    out.append(product(
        "forma-table-oval", "Forma Table Oval", 11, "coffee-table",
        summary_en="An oval coffee table: a 3 cm stone-look top on two sculpted wooden supports.",
        summary_uk="Овальний журнальний столик: стільниця під камінь завтовшки 3 см на двох скульптурних дерев’яних опорах.",
        description_en="A restrained, sculptural oval coffee table. The top has a real 3 cm thickness with a slightly "
                       "eased edge; the stone pattern runs over the edge as on a cut slab. Two rounded wooden "
                       "supports stand under the ends of the top. Choose the length, the stone finish and the wood.",
        description_uk="Стриманий скульптурний овальний журнальний столик. Стільниця має реальну товщину 3 см і трохи "
                       "пом’якшений край; малюнок каменю переходить на торець, як на розпиляній плиті. Дві заокруглені "
                       "дерев’яні опори стоять під кінцями стільниці. Оберіть довжину, оздоблення каменю й дерева.",
        attrs={"model": "table-oval", "style": "table-oval", "width_cm": 120, "depth_cm": 62,
               "supports": {"style": "slab", "kind": "bases", "count": 2}},
        base_price=89900,  # $899.00 - 120 cm, travertine look, light oak
        height_cm=38,
        groups=["length", "stone", "wood"],
        geometry_groups=["length"],
        options={
            "length": [
                _sized("l120", "120 cm", "120 см", "120 × 62 cm, for most living rooms.",
                       "120 × 62 см, для більшості віталень.", 0, True, width_cm=120, depth_cm=62, label="w"),
                _sized("l140", "140 cm", "140 см", "140 × 70 cm, for a long sofa or a corner sofa.",
                       "140 × 70 см, для довгого або кутового дивана.", 15000, width_cm=140, depth_cm=70, label="w"),
            ],
            "stone": _stones({"travertine": 0, "marble": 10000, "dark-stone": 10000}),
            "wood": _woods({"light-oak": 0, "walnut": 6000, "dark-wood": 4000}),
        },
    ))

    # ---------------- C. Forma Table Nest ----------------
    out.append(product(
        "forma-table-nest", "Forma Table Nest", 12, "coffee-table",
        summary_en="A set of two round nesting tables on slim metal legs; the lower one slides partly under the larger.",
        summary_uk="Комплект із двох круглих столиків на тонких металевих ніжках; нижчий частково засувається під більший.",
        description_en="Two round tables sold as one set: Ø 70 cm × 42 cm and Ø 50 cm × 36 cm. Slim round metal legs "
                       "are placed so the smaller table slides about 20 cm under the larger one without touching its "
                       "legs. Both tops share the chosen finish, both frames the chosen metal.",
        description_uk="Два круглі столики, що продаються як один комплект: Ø 70 см × 42 см і Ø 50 см × 36 см. Тонкі "
                       "круглі металеві ніжки розставлені так, що менший столик засувається під більший приблизно на "
                       "20 см і не торкається його ніжок. Обидві стільниці в одному оздобленні, обидва каркаси в одному металі.",
        attrs={"model": "table-nest", "style": "table-nest", "width_cm": 100, "depth_cm": 70, "set_pieces": 2,
               "pieces": [{"diameter_cm": 70, "height_cm": 42, "legs": 4}, {"diameter_cm": 50, "height_cm": 36, "legs": 3}],
               "supports": {"style": "rod", "kind": "nest", "count": 7}},
        base_price=49900,  # $499.00 per set of two - light oak tops, matte black
        height_cm=42,
        groups=["top", "metal"],
        options={
            "top": [_opt("light-oak", WOODS["light-oak"], 0, True, kind="wood"),
                    _opt("walnut", WOODS["walnut"], 6000, kind="wood"),
                    _opt("dark-wood", WOODS["dark-wood"], 4000, kind="wood"),
                    _opt("travertine", STONES["travertine"], 12000, kind="stone"),
                    _opt("marble", STONES["marble"], 15000, kind="stone"),
                    _opt("dark-stone", STONES["dark-stone"], 15000, kind="stone")],
            "metal": _metals({"matte-black": 0, "light-metal": 4000}),
        },
    ))

    # ---------------- D. Forma Media ----------------
    leg_note_en = "The legs are made in the body finish."
    leg_note_uk = "Ніжки в оздобленні корпусу."
    out.append(product(
        "forma-media", "Forma Media", 13, "storage",
        summary_en="A low media unit: a clean rectangular body, doors on both sides of an open centre and fine shadow gaps.",
        summary_uk="Низька тумба під телевізор: чистий прямокутний корпус, дверцята з обох боків відкритої центральної секції й тонкі тіньові зазори.",
        description_en="A low TV unit, 45 cm deep. A 1.8 cm body, an open centre bay with one shelf for devices and "
                       "doors with 3 mm gaps. The wider versions get wider doors (180 cm) or four doors (220 cm). It "
                       "stands on wooden legs, slim metal legs or a recessed plinth.",
        description_uk="Низька тумба під телевізор завглибшки 45 см. Корпус із плит 1,8 см, відкрита центральна секція з "
                       "полицею для техніки й дверцята із зазорами 3 мм. Ширші версії мають ширші дверцята (180 см) "
                       "або четверо дверцят (220 см). Стоїть на дерев’яних ніжках, тонких металевих ніжках або заглибленому цоколі.",
        attrs={"model": "media", "style": "media", "width_cm": 150, "depth_cm": 45,
               "supports": {"style": "tapered", "kind": "legs", "count": 4, "heightCm": 14}},
        base_price=109900,  # $1,099.00 - 150 cm, light oak, same fronts, wooden legs, push-to-open
        height_cm=42,
        groups=["width", "carcass", "fronts", "base", "handles"],
        geometry_groups=["width", "base", "handles"],
        options={
            "width": [
                _sized("w150", "150 cm", "150 см", "Two doors and an open centre bay.",
                       "Двоє дверцят і відкрита центральна секція.", 0, True, width_cm=150, doors=2, label="w"),
                _sized("w180", "180 cm", "180 см", "Two wider doors and an open centre bay.",
                       "Двоє ширших дверцят і відкрита центральна секція.", 20000, width_cm=180, doors=2, label="w"),
                _sized("w220", "220 cm", "220 см", "Four doors, two on each side of the open centre bay.",
                       "Четверо дверцят, по двоє з кожного боку відкритої секції.", 40000, width_cm=220, doors=4, label="w"),
            ],
            "carcass": _woods({"light-oak": 0, "walnut": 15000, "dark-wood": 10000}),
            "fronts": [
                {"code": "match", "name_en": "Same as body", "name_uk": "Як корпус",
                 "description_en": "Doors in the body wood finish, with the grain running across.",
                 "description_uk": "Дверцята в оздобленні корпусу, волокно йде поперек.",
                 "surcharge": 0, "default": True, "attrs": {"paint": None}},
                *[{"code": c, "name_en": n_en, "name_uk": n_uk,
                   "description_en": "Matte lacquered doors; the body keeps its wood finish.",
                   "description_uk": "Матові лаковані дверцята; корпус залишається в оздобленні дерева.",
                   "surcharge": 8000, "attrs": {"paint": hexv, "hex": hexv}} for c, (n_en, n_uk, hexv) in PAINTS.items()],
            ],
            "base": [
                {"code": "wood-legs", "name_en": "Wooden legs", "name_uk": "Дерев’яні ніжки",
                 "description_en": "Four tapered legs, 14 cm (six under the 220 cm body). " + leg_note_en,
                 "description_uk": "Чотири звужені ніжки, 14 см (шість під корпусом 220 см). " + leg_note_uk,
                 "surcharge": 0, "default": True,
                 "attrs": {"base": "wood-legs", "lift_cm": 14,
                           "supports": {"style": "tapered", "kind": "legs", "count": 4, "heightCm": 14,
                                        "wide_over_cm": 200, "wide_count": 6}}},
                {"code": "plinth", "name_en": "Recessed plinth", "name_uk": "Заглиблений цоколь",
                 "description_en": "A 6 cm plinth set 4 cm back under the body: the unit sits low and calm.",
                 "description_uk": "Цоколь 6 см, утоплений на 4 см під корпусом: тумба стоїть низько й спокійно.",
                 "surcharge": 0,
                 "attrs": {"base": "plinth", "lift_cm": 6,
                           "supports": {"style": "plinth", "kind": "plinth", "count": 1, "heightCm": 6}}},
                {"code": "metal-legs", "name_en": "Black metal legs", "name_uk": "Чорні металеві ніжки",
                 "description_en": "Slim matte black round legs, 14 cm (six under the 220 cm body).",
                 "description_uk": "Тонкі матові чорні круглі ніжки, 14 см (шість під корпусом 220 см).",
                 "surcharge": 5000,
                 "attrs": {"base": "metal-legs", "lift_cm": 14,
                           "supports": {"style": "post", "kind": "legs", "count": 4, "heightCm": 14,
                                        "wide_over_cm": 200, "wide_count": 6}}},
            ],
            "handles": [
                {"code": "push", "name_en": "Push to open", "name_uk": "Відкривання натиском",
                 "description_en": "No handles: press the door to open it.",
                 "description_uk": "Без ручок: щоб відкрити, натисніть на дверцята.",
                 "surcharge": 0, "default": True, "attrs": {"handle": "push"}},
                {"code": "wood-pull", "name_en": "Wooden pulls", "name_uk": "Дерев’яні ручки",
                 "description_en": "Small rounded pulls in the body finish.",
                 "description_uk": "Невеликі заокруглені ручки в оздобленні корпусу.",
                 "surcharge": 4000, "attrs": {"handle": "wood-pull"}},
                {"code": "metal-bar", "name_en": "Black bar handles", "name_uk": "Чорні ручки-планки",
                 "description_en": "Slim matte black bar handles, 16 cm.",
                 "description_uk": "Тонкі матові чорні ручки-планки, 16 см.",
                 "surcharge": 4000, "attrs": {"handle": "metal-bar"}},
            ],
        },
        # Handles that fit the chosen base: wooden pulls repeat the wood of
        # the legs, black bars the metal legs; the plinth takes either.
        compat={("base", "handles"): {
            "wood-legs": ["push", "wood-pull"],
            "plinth": ["push", "wood-pull", "metal-bar"],
            "metal-legs": ["push", "metal-bar"],
        }},
    ))

    # ---------------- E. Forma Shelf ----------------
    out.append(product(
        "forma-shelf", "Forma Shelf", 14, "storage",
        summary_en="A modular shelving unit of vertical bays: open shelves, or open shelves over closed bottom modules.",
        summary_uk="Модульний стелаж із вертикальних секцій: відкриті полиці або відкриті полиці над закритими нижніми модулями.",
        description_en="A shelving unit with 1.8 cm side panels and 2.4 cm shelves at about 35 cm spacing, 38 cm deep. "
                       "Choose the height, two to four bays and an open or combined version with closed modules at the "
                       "bottom. Panel and shelf thickness stay the same at every size; it stands on small glides.",
        description_uk="Стелаж із боковинами 1,8 см і полицями 2,4 см із кроком близько 35 см, завглибшки 38 см. Оберіть "
                       "висоту, від двох до чотирьох секцій і відкритий або комбінований варіант із закритими модулями "
                       "внизу. Товщина боковин і полиць однакова для всіх розмірів; стоїть на невеликих опорах-підп’ятниках.",
        attrs={"model": "shelf", "style": "shelf", "width_cm": 164, "depth_cm": 38,
               "supports": {"style": "glide", "kind": "glides", "count": 6, "heightCm": 1}},
        base_price=64900,  # $649.00 - 110 cm, 2 bays, open, light oak
        height_cm=110,
        groups=["height", "sections", "layout", "wood"],
        geometry_groups=["height", "sections", "layout"],
        options={
            "height": [
                _sized("h110", "110 cm", "110 см", "Low: three open levels.", "Низький: три відкриті рівні.",
                       0, True, height_cm=110, label="h"),
                _sized("h180", "180 cm", "180 см", "Five levels.", "П’ять рівнів.", 20000, height_cm=180, label="h"),
                _sized("h220", "220 cm", "220 см", "Six levels, close to the ceiling of many rooms.",
                       "Шість рівнів, майже до стелі багатьох кімнат.", 35000, height_cm=220, label="h"),
            ],
            "sections": [
                _sized("s2", "2 bays", "2 секції", "164 cm wide.", "Ширина 164 см.", 0, True,
                       width_cm=164, bays=2, supports={"count": 6}),
                _sized("s3", "3 bays", "3 секції", "245 cm wide.", "Ширина 245 см.", 30000,
                       width_cm=245, bays=3, supports={"count": 8}),
                _sized("s4", "4 bays", "4 секції", "326 cm wide.", "Ширина 326 см.", 60000,
                       width_cm=326, bays=4, supports={"count": 10}),
            ],
            "layout": [
                _sized("open", "Open", "Відкритий", "Open shelves on every level.",
                       "Відкриті полиці на всіх рівнях.", 0, True, closed=False),
                _sized("combined", "Combined", "Комбінований",
                       "A closed module with two doors at the bottom of every bay; open shelves above.",
                       "Закритий модуль із двома дверцятами внизу кожної секції; вище відкриті полиці.",
                       25000, closed=True),
            ],
            "wood": _woods({"light-oak": 0, "walnut": 15000, "dark-wood": 10000}),
        },
    ))

    # ---------------- F. Forma Dining ----------------
    out.append(product(
        "forma-dining", "Forma Dining", 15, "dining-table",
        summary_en="A dining table with a rectangular or soft oval top, on four wooden legs or two wooden supports.",
        summary_uk="Обідній стіл із прямокутною або м’якою овальною стільницею, на чотирьох дерев’яних ніжках або двох дерев’яних опорах.",
        description_en="A 75 cm dining table with a 3 cm top. Rectangular tops stand on four legs joined by a slim "
                       "apron (65 cm clear under it for the knees) or on two supports; the soft oval top stands on two "
                       "supports only. Supports sit well in from the ends, so chairs fit at the ends too. No extension "
                       "mechanism.",
        description_uk="Обідній стіл заввишки 75 см зі стільницею 3 см. Прямокутна стільниця стоїть на чотирьох ніжках, "
                       "з’єднаних тонкою царгою (65 см вільного простору для колін), або на двох опорах; м’яка овальна — "
                       "лише на двох опорах. Опори відступають від торців, тож стільці стають і з торців. Без механізму розкладання.",
        attrs={"model": "dining", "style": "dining", "width_cm": 180, "depth_cm": 90,
               "supports": {"style": "square", "kind": "legs", "count": 4, "heightCm": 72}},
        base_price=129900,  # $1,299.00 - rectangular 180 cm, light oak top, four legs, light oak base
        height_cm=75,
        groups=["shape", "length", "top", "base", "wood"],
        geometry_groups=["shape", "length", "base"],
        options={
            "shape": [
                _sized("rect", "Rectangular", "Прямокутна", "Straight sides with softly rounded corners.",
                       "Прямі сторони з м’яко заокругленими кутами.", 0, True, shape="rect"),
                _sized("oval", "Soft oval", "М’який овал", "A soft oval (superellipse): more room at the ends.",
                       "М’який овал (суперелліпс): більше місця з торців.", 15000, shape="oval"),
            ],
            "length": [
                _sized("l180", "180 × 90 cm", "180 × 90 см", "Seats 6.", "На 6 осіб.", 0, True, width_cm=180, depth_cm=90, label="wd"),
                _sized("l220", "220 × 100 cm", "220 × 100 см", "Seats 8.", "На 8 осіб.", 30000, width_cm=220, depth_cm=100, label="wd"),
            ],
            "top": [_opt("light-oak", WOODS["light-oak"], 0, True, kind="wood"),
                    _opt("walnut", WOODS["walnut"], 25000, kind="wood"),
                    _opt("dark-wood", WOODS["dark-wood"], 15000, kind="wood"),
                    _opt("travertine", STONES["travertine"], 40000, kind="stone")],
            "base": [
                {"code": "four-legs", "name_en": "Four legs", "name_uk": "Чотири ніжки",
                 "description_en": "Four square, slightly tapered legs joined by a slim apron.",
                 "description_uk": "Чотири квадратні, трохи звужені ніжки, з’єднані тонкою царгою.",
                 "surcharge": 0, "default": True,
                 "attrs": {"base": "four-legs", "supports": {"style": "square", "kind": "legs", "count": 4, "heightCm": 72}}},
                {"code": "two-supports", "name_en": "Two supports", "name_uk": "Дві опори",
                 "description_en": "Two rounded panel supports on wide feet, joined by a beam under the top.",
                 "description_uk": "Дві заокруглені опори-панелі на широких основах, з’єднані брусом під стільницею.",
                 "surcharge": 15000,
                 "attrs": {"base": "two-supports", "supports": {"style": "panel", "kind": "bases", "count": 2, "heightCm": 72}}},
            ],
            "wood": _woods({"light-oak": 0, "walnut": 10000, "dark-wood": 6000}),
        },
        # The soft oval top has no corners for four legs: two supports only.
        compat={("shape", "base"): {"rect": ["four-legs", "two-supports"], "oval": ["two-supports"]}},
    ))

    # ---------------- G. Forma Chair Wood ----------------
    opts, compat = upholstery({"linen": 0, "boucle": 3000, "velvet": 2000, "chenille": 2000, "leather": 6000}, "sand")
    out.append(product(
        "forma-chair-wood", "Forma Chair Wood", 16, "chair",
        summary_en="A light dining chair: an open wooden frame, a curved wooden back rail and a padded seat. Price per chair.",
        summary_uk="Легкий обідній стілець: відкритий дерев’яний каркас, вигнута дерев’яна спинка й м’яке сидіння. Ціна за один стілець.",
        description_en="A light Scandinavian-style dining chair without arms. Four round legs with a slight splay and "
                       "side stretchers carry a padded seat; the back is a curved wooden rail on two posts. "
                       "Seat height 46 cm. The price is for one chair.",
        description_uk="Легкий обідній стілець у скандинавському дусі, без підлокітників. Чотири круглі, трохи розставлені "
                       "ніжки з боковими царгами тримають м’яке сидіння; спинка — вигнута дерев’яна планка на двох "
                       "стійках. Висота сидіння 46 см. Ціна вказана за один стілець.",
        attrs={"model": "chair-wood", "style": "chair-wood", "width_cm": 46, "depth_cm": 54, "seat_height_cm": 46,
               "price_unit": "chair", "supports": {"style": "round", "kind": "legs", "count": 4, "heightCm": 42}},
        base_price=24900,  # $249.00 per chair - light oak, linen
        height_cm=79,
        groups=["wood", "fabric", "color"],
        options={"wood": _woods({"light-oak": 0, "walnut": 3000, "dark-wood": 2000}), **opts},
        compat=compat,
    ))

    # ---------------- H. Forma Chair Soft ----------------
    opts, compat = upholstery({"linen": 0, "velvet": 3000, "boucle": 4000, "chenille": 3000,
                               "microfiber": 2000, "leather": 8000}, "stone")
    out.append(product(
        "forma-chair-soft", "Forma Chair Soft", 17, "chair",
        summary_en="A fully upholstered dining chair with a compact rounded back on four slim metal legs. Price per chair.",
        summary_uk="Повністю оббитий обідній стілець із компактною округлою спинкою на чотирьох тонких металевих ніжках. Ціна за один стілець.",
        description_en="A soft dining chair without arms: an upholstered seat and a compact, curved upholstered back "
                       "joined into one body, on four slim round metal legs. Seat height 47 cm. The price is for one chair.",
        description_uk="М’який обідній стілець без підлокітників: оббите сидіння й компактна вигнута оббита спинка, "
                       "з’єднані в один корпус, на чотирьох тонких круглих металевих ніжках. Висота сидіння 47 см. "
                       "Ціна вказана за один стілець.",
        attrs={"model": "chair-soft", "style": "chair-soft", "width_cm": 50, "depth_cm": 55, "seat_height_cm": 47,
               "price_unit": "chair", "supports": {"style": "post", "kind": "legs", "count": 4, "heightCm": 40}},
        base_price=32900,  # $329.00 per chair - linen, matte black
        height_cm=79,
        groups=["fabric", "color", "metal"],
        options={**opts, "metal": _metals({"matte-black": 0, "light-metal": 2000})},
        compat=compat,
    ))

    # ---------------- I. Forma Chair Wrap ----------------
    opts, compat = upholstery({"linen": 0, "velvet": 4000, "boucle": 5000, "chenille": 4000, "leather": 10000}, "ivory")
    out.append(product(
        "forma-chair-wrap", "Forma Chair Wrap", 18, "chair",
        summary_en="A compact dining armchair: an upholstered back that flows into short arms, a fitted seat cushion and wooden legs. Price per chair.",
        summary_uk="Компактне обіднє крісло: оббита спинка плавно переходить у короткі підлокітники, припасована подушка сидіння й дерев’яні ніжки. Ціна за одне крісло.",
        description_en="A dining armchair with one curved upholstered shell: the back sweeps round into short, lower "
                       "arms. A separate fitted seat cushion sits inside the shell on a firm upholstered base; four "
                       "tapered wooden legs. Seat height 47 cm, arm height 64 cm. The price is for one chair.",
        description_uk="Обіднє крісло з однією вигнутою оббитою оболонкою: спинка плавно переходить у короткі нижчі "
                       "підлокітники. Окрема припасована подушка сидіння лежить усередині оболонки на щільній оббитій "
                       "основі; чотири звужені дерев’яні ніжки. Висота сидіння 47 см, підлокітників — 64 см. Ціна за одне крісло.",
        attrs={"model": "chair-wrap", "style": "chair-wrap", "width_cm": 58, "depth_cm": 57, "seat_height_cm": 47,
               "price_unit": "chair", "supports": {"style": "tapered", "kind": "legs", "count": 4, "heightCm": 30}},
        base_price=44900,  # $449.00 per chair - linen, light oak
        height_cm=78,
        groups=["fabric", "color", "wood"],
        options={**opts, "wood": _woods({"light-oak": 0, "walnut": 3000, "dark-wood": 2000})},
        compat=compat,
    ))

    # ---------------- J. Forma Pouf Round ----------------
    opts, compat = upholstery({"linen": 0, "velvet": 3000, "boucle": 4000, "chenille": 3000, "microfiber": 2000}, "clay")
    out.append(product(
        "forma-pouf-round", "Forma Pouf Round", 19, "pouf",
        summary_en="A round upholstered pouf with a softly domed top, a fine seam and hidden short feet.",
        summary_uk="Круглий оббитий пуф із м’яко опуклим верхом, тонким швом і прихованими короткими опорами.",
        description_en="A round pouf: a softly domed top panel joined to the side band with a fine welt, a slightly "
                       "rounded bottom edge and four short feet set well in, so it seems to sit on the floor. Two sizes.",
        description_uk="Круглий пуф: м’яко опукла верхня панель, з’єднана з боковою смугою тонким кантом, трохи "
                       "заокруглений нижній край і чотири короткі опори глибоко під корпусом, тож пуф ніби стоїть на "
                       "підлозі. Два розміри.",
        attrs={"model": "pouf-round", "style": "pouf-round", "width_cm": 50, "depth_cm": 50,
               "supports": {"style": "hidden", "kind": "hiddenFeet", "count": 4, "heightCm": 2}},
        base_price=29900,  # $299.00 - Ø 50 cm, linen
        height_cm=42,
        groups=["size", "fabric", "color"],
        geometry_groups=["size"],
        options={
            "size": [
                _sized("d50", "Ø 50 cm", "Ø 50 см", "Ø 50 cm, 42 cm high.", "Ø 50 см, висота 42 см.", 0, True,
                       width_cm=50, depth_cm=50, height_cm=42, label="d"),
                _sized("d60", "Ø 60 cm", "Ø 60 см", "Ø 60 cm, 44 cm high.", "Ø 60 см, висота 44 см.", 6000,
                       width_cm=60, depth_cm=60, height_cm=44, label="d"),
            ],
            **opts,
        },
        compat=compat,
    ))

    # ---------------- K. Forma Pouf Square ----------------
    opts, compat = upholstery({"linen": 0, "velvet": 3000, "boucle": 4000, "chenille": 3000, "leather": 8000}, "sand")
    out.append(product(
        "forma-pouf-square", "Forma Pouf Square", 20, "pouf",
        summary_en="A square pouf with softly rounded corners, a full top cushion and a low wooden base.",
        summary_uk="Квадратний пуф із м’яко заокругленими кутами, виразною верхньою подушкою й невисокою дерев’яною основою.",
        description_en="A square pouf: a full, boxed top cushion with piped seams on an upholstered body, standing in "
                       "a low open wooden base frame (8 cm). Two sizes.",
        description_uk="Квадратний пуф: виразна коробчаста верхня подушка з кантом на оббитому корпусі, що стоїть у "
                       "невисокій відкритій дерев’яній рамі-основі (8 см). Два розміри.",
        attrs={"model": "pouf-square", "style": "pouf-square", "width_cm": 50, "depth_cm": 50,
               "supports": {"style": "frame", "kind": "base", "count": 1, "heightCm": 8}},
        base_price=37900,  # $379.00 - 50 cm, linen, light oak
        height_cm=42,
        groups=["size", "fabric", "color", "wood"],
        geometry_groups=["size"],
        options={
            "size": [
                _sized("s50", "50 × 50 cm", "50 × 50 см", "A footrest or an extra seat.",
                       "Підставка для ніг або додаткове місце.", 0, True, width_cm=50, depth_cm=50, label="wd"),
                _sized("s60", "60 × 60 cm", "60 × 60 см", "Large enough to hold a tray.",
                       "Достатньо великий для таці.", 6000, width_cm=60, depth_cm=60, label="wd"),
            ],
            **opts,
            "wood": _woods({"light-oak": 0, "walnut": 3000, "dark-wood": 2000}),
        },
        compat=compat,
    ))

    # ---------------- L. Forma Bench ----------------
    opts, compat = upholstery({"linen": 0, "velvet": 4000, "boucle": 5000, "chenille": 4000, "leather": 12000}, "graphite")
    out.append(product(
        "forma-bench", "Forma Bench", 21, "pouf",
        summary_en="A long upholstered bench: one continuous soft cushion on an open wooden frame with four legs.",
        summary_uk="Довга оббита банкетка: одна суцільна м’яка подушка на відкритій дерев’яній рамі з чотирма ніжками.",
        description_en="A bench for the foot of a bed, a hall or a dining table: one continuous 10 cm cushion with "
                       "piped seams rests on an open wooden frame of rails and four square legs. Two lengths.",
        description_uk="Банкетка для спальні, передпокою чи обіднього столу: одна суцільна подушка 10 см із кантом лежить "
                       "на відкритій дерев’яній рамі з царг і чотирьох квадратних ніжок. Дві довжини.",
        attrs={"model": "bench", "style": "bench", "width_cm": 120, "depth_cm": 42,
               "supports": {"style": "square", "kind": "legs", "count": 4, "heightCm": 32}},
        base_price=54900,  # $549.00 - 120 cm, linen, light oak
        height_cm=46,
        groups=["length", "fabric", "color", "wood"],
        geometry_groups=["length"],
        options={
            "length": [
                _sized("l120", "120 cm", "120 см", "120 × 42 cm.", "120 × 42 см.", 0, True, width_cm=120, depth_cm=42, label="w"),
                _sized("l150", "150 cm", "150 см", "150 × 42 cm, for a king-size bed or a long table.",
                       "150 × 42 см, для великого ліжка або довгого столу.", 10000, width_cm=150, depth_cm=42, label="w"),
            ],
            **opts,
            "wood": _woods({"light-oak": 0, "walnut": 3000, "dark-wood": 2000}),
        },
        compat=compat,
    ))
    return out
