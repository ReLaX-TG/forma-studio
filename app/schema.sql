-- Forma Studio demo database schema (SQLite).
-- Money is stored as INTEGER minor units of the row's currency (no floats).
-- The current catalogue is in USD cents: 129900 = $1,299.00.
-- Old orders may be in PLN grosze; orders.currency says which.

CREATE TABLE IF NOT EXISTS products (
    code            TEXT PRIMARY KEY,
    name_en         TEXT NOT NULL,
    name_uk         TEXT NOT NULL,
    summary_en      TEXT NOT NULL,
    summary_uk      TEXT NOT NULL,
    base_price      INTEGER NOT NULL CHECK (base_price >= 0),
    currency        TEXT NOT NULL DEFAULT 'USD',
    body_height_cm  INTEGER NOT NULL CHECK (body_height_cm > 0),
    active          INTEGER NOT NULL DEFAULT 1,
    sort            INTEGER NOT NULL DEFAULT 0,
    -- v3: catalogue category (straight | corner | armchair | ottoman) and
    -- JSON attributes: 3D model kind/style, fixed dimensions of products
    -- without a size choice. Older databases get these columns by migration.
    category        TEXT NOT NULL DEFAULT 'straight',
    attrs           TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS option_groups (
    product_code    TEXT NOT NULL REFERENCES products(code),
    code            TEXT NOT NULL,
    sort            INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (product_code, code)
);

CREATE TABLE IF NOT EXISTS options (
    product_code    TEXT NOT NULL,
    group_code      TEXT NOT NULL,
    code            TEXT NOT NULL,
    name_en         TEXT NOT NULL,
    name_uk         TEXT NOT NULL,
    description_en  TEXT NOT NULL DEFAULT '',
    description_uk  TEXT NOT NULL DEFAULT '',
    surcharge       INTEGER NOT NULL DEFAULT 0 CHECK (surcharge >= 0),
    is_default      INTEGER NOT NULL DEFAULT 0,
    active          INTEGER NOT NULL DEFAULT 1,
    sort            INTEGER NOT NULL DEFAULT 0,
    attrs           TEXT NOT NULL DEFAULT '{}',   -- JSON: dimensions, colour hex, leg style...
    PRIMARY KEY (product_code, group_code, code),
    FOREIGN KEY (product_code, group_code) REFERENCES option_groups(product_code, code)
);

-- Allowed pairs between two option groups. If any rows exist for a pair of
-- groups (e.g. fabric -> color), only the listed combinations are valid.
CREATE TABLE IF NOT EXISTS option_compat (
    product_code    TEXT NOT NULL,
    group_a         TEXT NOT NULL,
    code_a          TEXT NOT NULL,
    group_b         TEXT NOT NULL,
    code_b          TEXT NOT NULL,
    PRIMARY KEY (product_code, group_a, code_a, group_b, code_b)
);

CREATE TABLE IF NOT EXISTS orders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    public_id       TEXT NOT NULL UNIQUE,
    request_token   TEXT NOT NULL UNIQUE,
    request_hash    TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'demo_received',
    currency        TEXT NOT NULL,
    total           INTEGER NOT NULL CHECK (total >= 0),
    units           INTEGER NOT NULL CHECK (units > 0),
    customer_name   TEXT NOT NULL,
    customer_email  TEXT NOT NULL,
    customer_phone  TEXT NOT NULL,
    city            TEXT NOT NULL,
    street          TEXT NOT NULL,
    apartment       TEXT NOT NULL DEFAULT '',
    comment         TEXT NOT NULL DEFAULT ''
);

-- Each line is a full snapshot: later catalogue changes never alter it.
CREATE TABLE IF NOT EXISTS order_items (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id        INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    line_no         INTEGER NOT NULL,
    product_code    TEXT NOT NULL,
    product_name_en TEXT NOT NULL,
    product_name_uk TEXT NOT NULL,
    options_json    TEXT NOT NULL,
    width_cm        INTEGER NOT NULL,
    depth_cm        INTEGER NOT NULL,
    height_cm       INTEGER NOT NULL,
    base_price      INTEGER NOT NULL,
    unit_price      INTEGER NOT NULL,
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    line_total      INTEGER NOT NULL,
    breakdown_json  TEXT NOT NULL,
    -- v3: snapshot of category, model, construction (e.g. chaise side),
    -- dimensions and supports (legs: style, count, height). '{}' on older rows.
    spec_json       TEXT NOT NULL DEFAULT '{}',
    UNIQUE (order_id, line_no)
);
