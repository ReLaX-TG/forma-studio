"""Versioned database migrations (PRAGMA user_version).

v1 - first release: PLN catalogue.
v2 - USD catalogue. Existing orders keep their original currency and amounts
     (orders.currency stays 'PLN' for old rows, nothing is converted or renamed).
v3 - larger catalogue: products get `category` and `attrs`, order lines get
     `spec_json` (construction, dimensions and supports snapshot). New
     products and options are added by stable codes; existing products,
     options and all orders keep their IDs and values.
v9 - administration: products.visible, orders.admin_note, order statuses
     new | processing | completed | cancelled (old 'demo_received' -> 'new'),
     a first status-history row for every existing order. The new tables
     (admins, login_attempts, order_status_history, product/option overrides,
     admin_audit) are created by schema.sql. Orders, prices and the catalogue
     are not changed.

Before migrating a database that already has data, a full copy is written to
instance/backups/ with SQLite's online backup API. Every step is safe to run
again (columns are added only when missing, the catalogue seed is an upsert).
"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from .seed import seed_catalog

LATEST = 9

# table -> [(column, DDL)] added in v3
V3_COLUMNS = {
    "products": [
        ("category", "TEXT NOT NULL DEFAULT 'straight'"),
        ("attrs", "TEXT NOT NULL DEFAULT '{}'"),
    ],
    "order_items": [
        ("spec_json", "TEXT NOT NULL DEFAULT '{}'"),
    ],
}
# table -> [(column, DDL)] added in v9
V9_COLUMNS = {
    "products": [("visible", "INTEGER NOT NULL DEFAULT 1")],
    "orders": [("admin_note", "TEXT NOT NULL DEFAULT ''")],
}


def _user_version(conn: sqlite3.Connection) -> int:
    return int(conn.execute("PRAGMA user_version").fetchone()[0])


def _has_data(conn: sqlite3.Connection) -> bool:
    for table in ("products", "orders"):
        if conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]:
            return True
    return False


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}


def ensure_v3_columns(conn: sqlite3.Connection) -> list[str]:
    added = []
    for table, cols in [*V3_COLUMNS.items(), *V9_COLUMNS.items()]:
        existing = _columns(conn, table)
        for name, ddl in cols:
            if name not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
                added.append(f"{table}.{name}")
    return added


def backup_database(conn: sqlite3.Connection, db_path: str, label: str) -> Path:
    folder = Path(db_path).resolve().parent / "backups"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    target = folder / f"{Path(db_path).stem}-{stamp}-{label}.sqlite3"
    dest = sqlite3.connect(target)
    try:
        conn.backup(dest)
    finally:
        dest.close()
    return target


def migrate(conn: sqlite3.Connection, db_path: str) -> list[str]:
    """Bring the database to LATEST. Returns human-readable notes."""
    notes: list[str] = []
    version = _user_version(conn)
    if version >= LATEST:
        return notes
    had_data = _has_data(conn)
    if had_data:
        path = backup_database(conn, db_path, f"before-v{LATEST}")
        notes.append(f"backup: {path}")
    added = ensure_v3_columns(conn)
    if added:
        notes.append("schema: added " + ", ".join(added))
    # v2 (USD prices) and v3 (new products and options) both come from the
    # current seed. Orders are deliberately not touched.
    seed_catalog(conn)
    if had_data and version < 2:
        notes.append("catalogue switched to USD demo prices; existing orders keep their currency")
    if had_data and version < 3:
        notes.append("catalogue extended (v3); existing products, options and orders kept")
    if had_data and version < 4:
        # v4: Forma Slim reference 01 - its "Black metal" option is four thin
        # posts (was a sled frame) and the default legs. Prices unchanged.
        notes.append("catalogue updated (v4): Forma Slim black-metal legs and default; prices and orders unchanged")
    if had_data and version < 5:
        # v5: Forma Lounge reference 03 - rounded body; only the hidden plinth
        # and block legs are offered (light oak and the sled become inactive).
        # Carts that hold the old options show them as unavailable; orders
        # keep their snapshots. Prices unchanged.
        notes.append("catalogue updated (v5): Forma Lounge supports limited to hidden plinth and block legs; prices and orders unchanged")
    if had_data and version < 6:
        # v6: Forma Corner reference 02 - open wooden frame on wooden legs;
        # the hidden plinth becomes inactive, walnut cone legs are the default.
        # Carts that hold the plinth show it as unavailable; orders keep their
        # snapshots. Prices unchanged.
        notes.append("catalogue updated (v6): Forma Corner on an open wooden frame, wooden legs only (hidden plinth removed); prices and orders unchanged")
    if had_data and version < 7:
        # v7: Forma Armchair reference 03 - high-back wing chair: body height
        # 88 cm (was 66), "Black metal" = four slim splayed posts and the
        # default. Prices, width, depth and orders unchanged.
        notes.append("catalogue updated (v7): Forma Armchair high back (body 88 cm), black-metal legs as four slim posts and default; prices and orders unchanged")
    if had_data and version < 8:
        # v8: twelve new products (coffee tables, storage, dining, chairs,
        # poufs) with their own option groups. Existing products, options,
        # prices and orders unchanged; Forma Ottoman is listed under the new
        # "Poufs & benches" category.
        notes.append("catalogue extended (v8): 12 living and dining products added; existing products, prices and orders unchanged")
    if version < 9:
        notes += migrate_v9_orders(conn, had_data)
    conn.execute(f"PRAGMA user_version = {LATEST}")
    return notes


def migrate_v9_orders(conn: sqlite3.Connection, had_data: bool) -> list[str]:
    """Old status 'demo_received' becomes 'new'; every order without a status
    history gets its first row (author 'system', at the order's creation time)."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        renamed = conn.execute("UPDATE orders SET status = 'new' WHERE status = 'demo_received'").rowcount
        seeded = conn.execute(
            """INSERT INTO order_status_history (order_id, at, author, from_status, to_status)
               SELECT o.id, o.created_at, 'system', NULL, o.status FROM orders o
               WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id)"""
        ).rowcount
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    if not had_data:
        return []
    return [f"orders updated (v9): {renamed} status(es) 'demo_received' -> 'new', {seeded} first history row(s); "
            "admin tables added; orders, prices and catalogue unchanged"]
