"""Administrator authentication: password hashes, session secret, CSRF and
the sign-in attempt limit. Used by app/admin.py and manage.py.

Nothing here ever logs or stores a password; only werkzeug's salted scrypt
hashes are kept in the `admins` table.
"""
from __future__ import annotations

import hmac
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

from werkzeug.security import check_password_hash, generate_password_hash

USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]{3,40}$")
MIN_PASSWORD = 12
MAX_PASSWORD = 256
MAX_FAILS = 5                       # failed sign-ins ...
FAIL_WINDOW = timedelta(minutes=15)  # ... within this window lock the IP and the user name
# A hash to check against when the user does not exist, so both cases take the same time.
_DUMMY_HASH = generate_password_hash(secrets.token_urlsafe(16))


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


# ---------- session secret ----------
def load_secret_key(db_path: str) -> str:
    """FORMA_SECRET_KEY (at least 32 characters) or a random key generated once
    and kept in `secret_key` next to the database (instance/, outside Git).
    Never a fixed value in the code."""
    env = os.environ.get("FORMA_SECRET_KEY", "")
    if len(env) >= 32:
        return env
    path = Path(db_path).resolve().parent / "secret_key"
    if path.is_file():
        key = path.read_text(encoding="utf-8").strip()
        if len(key) >= 32:
            return key
    key = secrets.token_urlsafe(48)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(key)
    return key


# ---------- accounts ----------
class AuthError(ValueError):
    """A problem with a user name or a new password (message is safe to show)."""


def check_new_password(username: str, password: str) -> None:
    if not isinstance(password, str) or not MIN_PASSWORD <= len(password) <= MAX_PASSWORD:
        raise AuthError(f"The password must be {MIN_PASSWORD}-{MAX_PASSWORD} characters long.")
    if password.strip() != password:
        raise AuthError("The password must not start or end with a space.")
    if username.lower() in password.lower():
        raise AuthError("The password must not contain the user name.")
    if len(set(password)) < 5:
        raise AuthError("The password is too simple (too few different characters).")


def create_admin(conn: sqlite3.Connection, username: str, password: str) -> None:
    if not USERNAME_RE.fullmatch(username or ""):
        raise AuthError("User name: 3-40 characters, letters, digits, '.', '_' or '-'.")
    check_new_password(username, password)
    if conn.execute("SELECT 1 FROM admins WHERE username = ?", (username,)).fetchone():
        raise AuthError(f"The administrator '{username}' already exists. Use set-password to change the password.")
    t = now().isoformat(timespec="microseconds")  # also the session version (see set_password)
    conn.execute(
        "INSERT INTO admins (username, password_hash, created_at, password_changed_at) VALUES (?, ?, ?, ?)",
        (username, generate_password_hash(password), t, t),
    )
    audit(conn, username, "admin.create", username)


def set_password(conn: sqlite3.Connection, username: str, password: str) -> None:
    row = conn.execute("SELECT username FROM admins WHERE username = ?", (username,)).fetchone()
    if row is None:
        raise AuthError(f"There is no administrator '{username}'.")
    check_new_password(row["username"], password)
    # A new password_changed_at signs out every open session of this account.
    conn.execute(
        "UPDATE admins SET password_hash = ?, password_changed_at = ? WHERE username = ?",
        (generate_password_hash(password), now().isoformat(timespec="microseconds"), row["username"]),
    )
    audit(conn, row["username"], "admin.password_changed", row["username"])


def verify(conn: sqlite3.Connection, username: str, password: str):
    """The admin row on a correct user name + password, otherwise None."""
    row = conn.execute("SELECT * FROM admins WHERE username = ?", (username or "",)).fetchone()
    if row is None:
        check_password_hash(_DUMMY_HASH, password or "")
        return None
    return row if check_password_hash(row["password_hash"], password or "") else None


# ---------- attempt limit ----------
def _keys(ip: str, username: str) -> list[str]:
    return [f"ip:{ip or '?'}", f"user:{(username or '').strip().lower()[:40]}"]


def locked_for(conn: sqlite3.Connection, ip: str, username: str) -> int:
    """Seconds until another attempt is allowed (0 = allowed now)."""
    since = iso(now() - FAIL_WINDOW)
    wait = 0
    for key in _keys(ip, username):
        rows = conn.execute(
            "SELECT at FROM login_attempts WHERE key = ? AND at > ? ORDER BY at", (key, since)
        ).fetchall()
        if len(rows) >= MAX_FAILS:
            oldest = datetime.fromisoformat(rows[-MAX_FAILS]["at"])
            wait = max(wait, int((oldest + FAIL_WINDOW - now()).total_seconds()) + 1)
    return max(wait, 0)


def record_failure(conn: sqlite3.Connection, ip: str, username: str) -> None:
    t = iso(now())
    for key in _keys(ip, username):
        conn.execute("INSERT INTO login_attempts (key, at) VALUES (?, ?)", (key, t))
    conn.execute("DELETE FROM login_attempts WHERE at < ?", (iso(now() - timedelta(days=1)),))


def clear_failures(conn: sqlite3.Connection, ip: str, username: str) -> None:
    for key in _keys(ip, username):
        conn.execute("DELETE FROM login_attempts WHERE key = ?", (key,))


# ---------- CSRF ----------
def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def csrf_ok(expected: str | None, sent: str | None) -> bool:
    return bool(expected) and isinstance(sent, str) and hmac.compare_digest(expected, sent)


# ---------- audit ----------
def audit(conn: sqlite3.Connection, author: str, action: str, target: str = "", details: dict | None = None) -> None:
    import json
    conn.execute(
        "INSERT INTO admin_audit (at, author, action, target, details) VALUES (?, ?, ?, ?, ?)",
        (iso(now()), author, action, target, json.dumps(details or {}, ensure_ascii=False, sort_keys=True)),
    )
