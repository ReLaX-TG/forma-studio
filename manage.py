"""Maintenance commands (the database is FORMA_DATABASE, default instance/forma.sqlite3).

  python manage.py init-db               create tables (if missing) and upsert the demo catalogue.
                                         Safe to run repeatedly: orders are never deleted and
                                         catalogue rows are not duplicated.
  python manage.py backup FILE           consistent copy of the live database (safe while the
                                         site is running), checked with PRAGMA integrity_check.
  python manage.py restore FILE          replace the database with a backup. Stop or disable the
                                         web app first; a copy of the current database is kept
                                         next to it as <name>.before-restore-<time>.sqlite3.
  python manage.py purge-orders DAYS     delete demo orders older than DAYS days (0 = all).
  python manage.py stats                 number of products, options and orders.
"""
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app import create_app
from app import db as dbmod
from app.seed import seed_catalog


def _db_path() -> str:
    return create_app().config["DATABASE"]


def _check(path: str) -> None:
    conn = sqlite3.connect(f"file:{Path(path).as_posix()}?mode=ro", uri=True)
    try:
        result = conn.execute("PRAGMA integrity_check").fetchone()[0]
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    finally:
        conn.close()
    if result != "ok" or not {"products", "orders", "order_items"} <= tables:
        sys.exit(f"{path}: not a valid Forma Studio database (integrity_check={result!r})")


def _copy(src: str, dest: str) -> None:
    """SQLite online backup: a consistent snapshot even while the site writes."""
    s = sqlite3.connect(src)
    d = sqlite3.connect(dest)
    try:
        s.backup(d)
    finally:
        d.close()
        s.close()


def stats(path: str | None = None) -> str:
    conn = dbmod.connect(path or _db_path())
    try:
        products = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        options = conn.execute("SELECT COUNT(*) FROM options WHERE active = 1").fetchone()[0]
        orders = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
    finally:
        conn.close()
    return f"{products} product(s), {options} active option(s), {orders} order(s)"


def init_db() -> None:
    path = _db_path()
    conn = dbmod.connect(path)
    try:
        dbmod.init_schema(conn)
        seed_catalog(conn)
    finally:
        conn.close()
    print(f"Database: {path}")
    print(f"Catalogue ready: {stats(path)}. Existing orders kept.")


def backup(dest: str) -> None:
    src = _db_path()
    dest_path = Path(dest)
    if dest_path.exists():
        sys.exit(f"{dest} already exists - choose a new file name")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    _copy(src, dest)
    _check(dest)
    print(f"Backup saved: {dest} ({dest_path.stat().st_size} bytes; {stats(dest)})")


def restore(src: str) -> None:
    if not Path(src).is_file():
        sys.exit(f"{src} not found")
    _check(src)
    live = Path(_db_path())
    if live.exists():
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        keep = live.with_name(f"{live.stem}.before-restore-{stamp}.sqlite3")
        _copy(str(live), str(keep))
        print(f"Current database kept as {keep}")
    _copy(src, str(live))
    _check(str(live))
    print(f"Restored {src} -> {live} ({stats(str(live))}). Now reload the web app.")


def purge_orders(days: str) -> None:
    if not days.isdigit():
        sys.exit("DAYS must be a whole number (0 = all orders)")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=int(days))).isoformat(timespec="seconds")
    conn = dbmod.connect(_db_path())
    try:
        conn.execute("BEGIN IMMEDIATE")
        n = conn.execute("DELETE FROM orders WHERE created_at < ?", (cutoff,)).rowcount
        conn.execute("COMMIT")  # order_items go with them (ON DELETE CASCADE)
        conn.execute("VACUUM")
    finally:
        conn.close()
    print(f"Deleted {n} order(s) created before {cutoff}")


COMMANDS = {"init-db": (init_db, 0), "backup": (backup, 1), "restore": (restore, 1),
            "purge-orders": (purge_orders, 1), "stats": (lambda: print(stats()), 0)}

if __name__ == "__main__":
    cmd = COMMANDS.get(sys.argv[1] if len(sys.argv) > 1 else "")
    if cmd is None or len(sys.argv) - 2 != cmd[1]:
        print(__doc__)
        sys.exit(1)
    cmd[0](*sys.argv[2:])
