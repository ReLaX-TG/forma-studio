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
    -- v9: shown in the shop (set only by the admin; the seed never changes it).
    visible         INTEGER NOT NULL DEFAULT 1,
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
    -- v9: new | processing | completed | cancelled (orders are never deleted)
    status          TEXT NOT NULL DEFAULT 'new',
    currency        TEXT NOT NULL,
    total           INTEGER NOT NULL CHECK (total >= 0),
    units           INTEGER NOT NULL CHECK (units > 0),
    customer_name   TEXT NOT NULL,
    customer_email  TEXT NOT NULL,
    customer_phone  TEXT NOT NULL,
    city            TEXT NOT NULL,
    street          TEXT NOT NULL,
    apartment       TEXT NOT NULL DEFAULT '',
    comment         TEXT NOT NULL DEFAULT '',
    -- v9: internal note of the administrator (never shown to the buyer)
    admin_note      TEXT NOT NULL DEFAULT ''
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

-- ---------- v9: administration ----------

-- Administrators. Passwords only as salted hashes (werkzeug scrypt);
-- accounts are created with `manage.py create-admin`, never from the web.
CREATE TABLE IF NOT EXISTS admins (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash        TEXT NOT NULL,
    created_at           TEXT NOT NULL,
    password_changed_at  TEXT NOT NULL
);

-- Failed sign-ins (by IP and by user name) for the attempt limit.
CREATE TABLE IF NOT EXISTS login_attempts (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    key     TEXT NOT NULL,
    at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts (key, at);

-- Status history of every order (who changed it and when).
CREATE TABLE IF NOT EXISTS order_status_history (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    at           TEXT NOT NULL,
    author       TEXT NOT NULL,
    from_status  TEXT,
    to_status    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_status_history_order ON order_status_history (order_id, at);

-- Catalogue changes made in the admin. The seed (init-db, migrations) keeps
-- the default values in products/options; these rows are laid over them, so
-- an upgrade never undoes an administrator's change. NULL = use the default.
CREATE TABLE IF NOT EXISTS product_overrides (
    code            TEXT PRIMARY KEY REFERENCES products(code),
    name_en         TEXT,
    name_uk         TEXT,
    summary_en      TEXT,
    summary_uk      TEXT,
    description_en  TEXT,
    description_uk  TEXT,
    base_price      INTEGER CHECK (base_price IS NULL OR base_price >= 0),
    updated_at      TEXT NOT NULL,
    updated_by      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS option_overrides (
    product_code    TEXT NOT NULL,
    group_code      TEXT NOT NULL,
    code            TEXT NOT NULL,
    surcharge       INTEGER NOT NULL CHECK (surcharge >= 0),
    updated_at      TEXT NOT NULL,
    updated_by      TEXT NOT NULL,
    PRIMARY KEY (product_code, group_code, code)
);

-- Audit log of administrative changes (prices, texts, visibility, statuses,
-- notes, sign-ins). Never contains passwords or secrets.
CREATE TABLE IF NOT EXISTS admin_audit (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        TEXT NOT NULL,
    author    TEXT NOT NULL,
    action    TEXT NOT NULL,
    target    TEXT NOT NULL DEFAULT '',
    details   TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS admin_audit_at ON admin_audit (at);
