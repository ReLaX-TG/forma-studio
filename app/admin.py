"""Administration of the demo store: /admin (server-rendered, no JavaScript).

Every route of this blueprint is checked on the server: a valid admin session
for everything except the sign-in page, and a CSRF token on every POST.
Orders are never deleted (status "cancelled" instead); catalogue changes are
laid over the seed values (product_overrides / option_overrides) and logged in
admin_audit with time and author.
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from flask import (Blueprint, abort, current_app, flash, g, redirect, render_template, request, session,
                   url_for)

from . import auth
from . import db as dbmod
from .admin_i18n import category_name, group_name, translate
from .catalog import cheapest_selection, load_catalog, unit_price

log = logging.getLogger("forma")
bp = Blueprint("admin", __name__, url_prefix="/admin")

STATUSES = ("new", "processing", "completed", "cancelled")
PAGE_SIZE = 20
IDLE_LIMIT = timedelta(minutes=30)
MAX_PRICE = 10_000_000      # $100,000.00
MAX_SURCHARGE = 5_000_000   # $50,000.00
MAX_NOTE = 2000
TEXT_LIMITS = {"name": (2, 80), "summary": (10, 300), "description": (10, 1200)}
MONEY_RE = re.compile(r"^\d{1,6}(?:\.\d{1,2})?$")
THOUSANDS_RE = re.compile(r"^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$")  # 1,299.00
OPEN_ENDPOINTS = {"admin.login", "admin.lang"}


# ---------- helpers ----------
def t(key: str, **kw) -> str:
    return translate(g.get("lang", "en"), key, **kw)


def money(cents: int, currency: str = "USD") -> str:
    amount = f"{cents / 100:,.2f}"
    return f"${amount}" if currency == "USD" else f"{amount} {currency}"


def when(iso_text: str) -> str:
    try:
        return datetime.fromisoformat(iso_text).astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    except (TypeError, ValueError):
        return iso_text or ""


def parse_money(raw: str, maximum: int) -> int | None:
    raw = (raw or "").strip()
    if raw.startswith("$"):
        raw = raw[1:].strip()
    if "," in raw:
        if not THOUSANDS_RE.fullmatch(raw):
            return None
        raw = raw.replace(",", "")
    if not MONEY_RE.fullmatch(raw):
        return None
    whole, _, frac = raw.partition(".")
    cents = int(whole) * 100 + int((frac + "00")[:2])
    return cents if 0 <= cents <= maximum else None


def clean_text(value: str, multiline: bool = False) -> str:
    out = []
    for ch in unicodedata.normalize("NFC", value or ""):
        if ch == "\n" and multiline:
            out.append(ch)
        elif unicodedata.category(ch).startswith("C"):
            out.append(" ")
        else:
            out.append(ch)
    text = "".join(out)
    if multiline:
        return "\n".join(" ".join(line.split()) for line in text.split("\n")).strip()
    return " ".join(text.split())


def safe_next(target: str | None) -> str:
    """Only paths inside the admin; never an absolute or foreign URL."""
    if target and target.startswith("/admin") and not target.startswith("//") and not urlparse(target).netloc:
        return target
    return url_for("admin.overview")


def current_admin() -> str:
    return g.admin["username"]


@bp.app_template_filter("money")
def _money_filter(cents, currency="USD"):
    return money(int(cents), currency)


@bp.app_template_filter("when")
def _when_filter(value):
    return when(value)


# ---------- request guards ----------
@bp.before_request
def guard():
    g.lang = session.get("lang", "en")
    # same-origin check for state-changing requests (defence in depth next to CSRF)
    if request.method == "POST":
        origin = request.headers.get("Origin")
        if origin and urlparse(origin).netloc != request.host:
            abort(403)
        if not auth.csrf_ok(session.get("csrf"), request.form.get("csrf_token")):
            log.warning("admin: CSRF check failed on %s", request.path)
            if request.endpoint == "admin.login":
                flash(t("csrf.failed"), "error")
                return redirect(url_for("admin.login"))
            abort(403)
    if request.endpoint in OPEN_ENDPOINTS:
        return None
    conn = dbmod.get_db()
    admin = None
    if session.get("admin_id"):
        admin = conn.execute("SELECT * FROM admins WHERE id = ?", (session["admin_id"],)).fetchone()
        seen = session.get("seen")
        expired = not seen or datetime.fromisoformat(seen) + IDLE_LIMIT < auth.now()
        # A changed password (or a removed account) ends every older session.
        if admin is None or admin["password_changed_at"] != session.get("pwd") or expired:
            lang = g.lang
            session.clear()
            session["lang"] = lang
            if expired and admin is not None:
                flash(translate(lang, "login.expired"), "info")
            admin = None
    if admin is None:
        if request.method == "GET":
            return redirect(url_for("admin.login", next=request.full_path.rstrip("?")))
        abort(403)
    g.admin = admin
    session["seen"] = auth.iso(auth.now())
    return None


@bp.after_request
def no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["Pragma"] = "no-cache"
    return resp


@bp.app_context_processor
def inject_admin():
    if not request.path.startswith("/admin"):
        return {}
    if "csrf" not in session:
        session["csrf"] = auth.new_csrf_token()
    return {
        "t": t, "lang": g.get("lang", "en"), "csrf_token": session["csrf"], "admin": g.get("admin"),
        "STATUSES": STATUSES, "group_name": lambda c: group_name(g.get("lang", "en"), c),
        "category_name": lambda c: category_name(g.get("lang", "en"), c),
    }


# ---------- language ----------
@bp.get("/lang/<code>")
def lang(code: str):
    if code in ("en", "uk"):
        session["lang"] = code
    return redirect(safe_next(request.args.get("next")))


# ---------- sign in / out ----------
@bp.route("/login", methods=["GET", "POST"])
def login():
    conn = dbmod.get_db()
    has_admins = conn.execute("SELECT 1 FROM admins LIMIT 1").fetchone() is not None
    next_url = safe_next(request.values.get("next"))
    if request.method == "GET":
        if session.get("admin_id"):
            return redirect(next_url)
        return render_template("admin/login.html", page="admin-login", next_url=next_url, has_admins=has_admins)
    username = clean_text(request.form.get("username", ""))[:40]
    password = request.form.get("password", "")
    ip = request.remote_addr or "?"
    wait = auth.locked_for(conn, ip, username)
    if wait:
        auth.audit(conn, username or "?", "login.locked", ip)
        flash(t("login.locked", min=max(1, (wait + 59) // 60)), "error")
        return render_template("admin/login.html", page="admin-login", next_url=next_url,
                               has_admins=has_admins, username=username), 429
    row = auth.verify(conn, username, password)
    if row is None:
        auth.record_failure(conn, ip, username)
        auth.audit(conn, username or "?", "login.failed", ip)
        log.warning("admin: failed sign-in for %r from %s", username, ip)
        flash(t("login.failed"), "error")
        return render_template("admin/login.html", page="admin-login", next_url=next_url,
                               has_admins=has_admins, username=username), 401
    auth.clear_failures(conn, ip, username)
    lang_code = g.lang
    session.clear()  # new session on sign-in (no fixation)
    session.permanent = True
    session.update({
        "admin_id": row["id"], "pwd": row["password_changed_at"], "seen": auth.iso(auth.now()),
        "csrf": auth.new_csrf_token(), "lang": lang_code,
    })
    auth.audit(conn, row["username"], "login", ip)
    log.info("admin: %s signed in", row["username"])
    return redirect(next_url)


@bp.post("/logout")
def logout():
    auth.audit(dbmod.get_db(), current_admin(), "logout")
    lang_code = g.lang
    session.clear()
    session["lang"] = lang_code
    flash(translate(lang_code, "login.loggedOut"), "info")
    return redirect(url_for("admin.login"))


# ---------- overview ----------
@bp.get("/")
def overview():
    conn = dbmod.get_db()
    counts = {s: 0 for s in STATUSES}
    for row in conn.execute("SELECT status, COUNT(*) n FROM orders GROUP BY status"):
        counts[row["status"]] = counts.get(row["status"], 0) + row["n"]
    latest = conn.execute(
        "SELECT public_id, created_at, status, total, currency, units, customer_name FROM orders ORDER BY created_at DESC, id DESC LIMIT 5"
    ).fetchall()
    products = load_catalog(conn)
    visible = sum(1 for p in products.values() if p.visible)
    return render_template("admin/overview.html", page="admin-overview", counts=counts,
                           total=sum(counts.values()), latest=latest, visible=visible, product_total=len(products))


# ---------- orders ----------
@bp.get("/orders")
def orders():
    conn = dbmod.get_db()
    q = re.sub(r"[^A-Za-z0-9-]", "", request.args.get("q", ""))[:20].upper()
    status = request.args.get("status", "")
    status = status if status in STATUSES else ""
    sort = "old" if request.args.get("sort") == "old" else "new"
    where, args = [], []
    if q:
        where.append("public_id LIKE ? ESCAPE '\\'")
        args.append("%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    if status:
        where.append("status = ?")
        args.append(status)
    sql_where = ("WHERE " + " AND ".join(where)) if where else ""
    total = conn.execute(f"SELECT COUNT(*) FROM orders {sql_where}", args).fetchone()[0]
    pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
    try:
        page = min(max(1, int(request.args.get("page", "1"))), pages)
    except ValueError:
        page = 1
    order_by = "created_at ASC, id ASC" if sort == "old" else "created_at DESC, id DESC"
    rows = conn.execute(
        f"""SELECT o.*, (SELECT GROUP_CONCAT(product_name_en || ' ×' || quantity, ', ')
                         FROM order_items i WHERE i.order_id = o.id) AS items_en,
                        (SELECT GROUP_CONCAT(product_name_uk || ' ×' || quantity, ', ')
                         FROM order_items i WHERE i.order_id = o.id) AS items_uk
            FROM orders o {sql_where} ORDER BY {order_by} LIMIT ? OFFSET ?""",
        [*args, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    ).fetchall()
    params = {k: v for k, v in {"q": q, "status": status, "sort": sort if sort == "old" else ""}.items() if v}
    return render_template("admin/orders.html", page="admin-orders", rows=rows, q=q, status=status, sort=sort,
                           total=total, page_no=page, pages=pages, params=params)


def _order_or_404(conn, public_id: str):
    if not re.fullmatch(r"FS-[A-Z0-9]{8}", public_id or ""):
        abort(404)
    row = conn.execute("SELECT * FROM orders WHERE public_id = ?", (public_id,)).fetchone()
    if row is None:
        abort(404)
    return row


@bp.get("/orders/<public_id>")
def order_detail(public_id: str):
    conn = dbmod.get_db()
    order = _order_or_404(conn, public_id)
    products = load_catalog(conn)
    lines = []
    for item in conn.execute("SELECT * FROM order_items WHERE order_id = ? ORDER BY line_no", (order["id"],)):
        snap = json.loads(item["options_json"] or "[]")
        options = snap if isinstance(snap, list) else [{"group": k, "code": v, "name": {"en": v, "uk": v}} for k, v in snap.items()]
        current = products.get(item["product_code"])
        lines.append({
            "row": item, "options": options,
            "name": item["product_name_uk"] if g.lang == "uk" else item["product_name_en"],
            "hidden": current is not None and not current.visible,
        })
    history = conn.execute(
        "SELECT * FROM order_status_history WHERE order_id = ? ORDER BY at, id", (order["id"],)
    ).fetchall()
    return render_template("admin/order.html", page="admin-order", order=order, lines=lines, history=history,
                           note=order["admin_note"])


@bp.post("/orders/<public_id>/status")
def order_status(public_id: str):
    conn = dbmod.get_db()
    order = _order_or_404(conn, public_id)
    new = request.form.get("status", "")
    if new not in STATUSES:
        flash(t("err.status"), "error")
        return redirect(url_for("admin.order_detail", public_id=public_id)), 303
    if new == order["status"]:
        flash(t("flash.statusSame"), "info")
        return redirect(url_for("admin.order_detail", public_id=public_id)), 303
    at = auth.iso(auth.now())
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("UPDATE orders SET status = ? WHERE id = ?", (new, order["id"]))
        conn.execute(
            "INSERT INTO order_status_history (order_id, at, author, from_status, to_status) VALUES (?, ?, ?, ?, ?)",
            (order["id"], at, current_admin(), order["status"], new),
        )
        auth.audit(conn, current_admin(), "order.status", public_id, {"from": order["status"], "to": new})
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    flash(t("flash.statusSaved", status=t(f"status.{new}")), "success")
    return redirect(url_for("admin.order_detail", public_id=public_id)), 303


@bp.post("/orders/<public_id>/note")
def order_note(public_id: str):
    conn = dbmod.get_db()
    order = _order_or_404(conn, public_id)
    note = clean_text(request.form.get("note", ""), multiline=True)
    if len(note) > MAX_NOTE:
        flash(t("err.note", max=MAX_NOTE), "error")
        return redirect(url_for("admin.order_detail", public_id=public_id)), 303
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("UPDATE orders SET admin_note = ? WHERE id = ?", (note, order["id"]))
        auth.audit(conn, current_admin(), "order.note", public_id, {"length": len(note)})
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    flash(t("flash.noteSaved"), "success")
    return redirect(url_for("admin.order_detail", public_id=public_id)), 303


# ---------- products ----------
@bp.get("/products")
def products():
    conn = dbmod.get_db()
    catalog = load_catalog(conn)
    rows = []
    for p in catalog.values():
        edited = bool(p.overridden) or any(o.overridden for grp in p.options.values() for o in grp.values())
        rows.append({"p": p, "from": unit_price(p, cheapest_selection(p)), "edited": edited})
    return render_template("admin/products.html", page="admin-products", rows=rows)


def _product_or_404(conn, code: str):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", code or ""):
        abort(404)
    product = load_catalog(conn).get(code)
    if product is None:
        abort(404)
    return product


@bp.post("/products/<code>/visibility")
def product_visibility(code: str):
    conn = dbmod.get_db()
    product = _product_or_404(conn, code)
    visible = request.form.get("visible") == "1"
    if visible != product.visible:
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute("UPDATE products SET visible = ? WHERE code = ?", (1 if visible else 0, code))
            auth.audit(conn, current_admin(), "product.visibility", code, {"from": product.visible, "to": visible})
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
    name = product.name_uk if g.lang == "uk" else product.name_en
    flash(t("product.shownAgain" if visible else "product.nowHidden", name=name), "success")
    return redirect(safe_next(request.form.get("next")) if request.form.get("next") else url_for("admin.products")), 303


def _form_values(product):
    values = {f: getattr(product, f) if not f.startswith("description_") else product.attrs.get(f, getattr(product, f))
              for f in ("name_en", "name_uk", "summary_en", "summary_uk", "description_en", "description_uk")}
    values["base_price"] = f"{product.base_price / 100:.2f}"
    values["visible"] = product.visible
    values["options"] = {(gc, oc): f"{o.surcharge / 100:.2f}" for gc, grp in product.options.items() for oc, o in grp.items()}
    return values


@bp.get("/products/<code>")
def product_edit(code: str):
    conn = dbmod.get_db()
    product = _product_or_404(conn, code)
    return render_template("admin/product.html", page="admin-product", p=product, values=_form_values(product),
                           errors={}, from_price=unit_price(product, cheapest_selection(product)))


@bp.post("/products/<code>")
def product_save(code: str):
    conn = dbmod.get_db()
    product = _product_or_404(conn, code)
    form = request.form
    errors: dict = {}
    values = _form_values(product)
    new_texts = {}
    for field in ("name_en", "name_uk", "summary_en", "summary_uk", "description_en", "description_uk"):
        kind = field.split("_")[0]
        lo, hi = TEXT_LIMITS[kind]
        raw = form.get(field, "")
        text = clean_text(raw, multiline=(kind == "description"))
        values[field] = raw
        if not text:
            errors[field] = t("err.required")
        elif not lo <= len(text) <= hi:
            errors[field] = t("err.length", min=lo, max=hi)
        new_texts[field] = text
    values["base_price"] = form.get("base_price", "")
    base = parse_money(values["base_price"], MAX_PRICE)
    if base is None:
        errors["base_price"] = t("err.money", max=money(MAX_PRICE))
    new_surcharges = {}
    for gc, grp in product.options.items():
        for oc in grp:
            key = f"opt__{gc}__{oc}"
            raw = form.get(key, "")
            values["options"][(gc, oc)] = raw
            cents = parse_money(raw, MAX_SURCHARGE)
            if cents is None:
                errors[key] = t("err.money", max=money(MAX_SURCHARGE))
            new_surcharges[(gc, oc)] = cents
    visible = form.get("visible") == "1"
    values["visible"] = visible
    if errors:
        flash(t("product.errors"), "error")
        return render_template("admin/product.html", page="admin-product", p=product, values=values, errors=errors,
                               from_price=unit_price(product, cheapest_selection(product))), 400

    # what changed (current value -> new value), for the audit log
    changes = {}
    for field, text in new_texts.items():
        current = values_current = getattr(product, field) if not field.startswith("description_") else product.attrs.get(field, getattr(product, field))
        if text != values_current:
            changes[field] = [current, text]
    if base != product.base_price:
        changes["base_price"] = [product.base_price, base]
    option_changes = {}
    for (gc, oc), cents in new_surcharges.items():
        if cents != product.options[gc][oc].surcharge:
            option_changes[f"{gc}/{oc}"] = [product.options[gc][oc].surcharge, cents]
    if visible != product.visible:
        changes["visible"] = [product.visible, visible]
    if not changes and not option_changes:
        flash(t("product.noChanges"), "info")
        return redirect(url_for("admin.product_edit", code=code)), 303

    at = auth.iso(auth.now())
    who = current_admin()
    # Store only the differences from the seed values (NULL = standard value).
    stored = {}
    for field in ("name_en", "name_uk", "summary_en", "summary_uk", "description_en", "description_uk"):
        stored[field] = None if new_texts[field] == product.defaults[field] else new_texts[field]
    stored["base_price"] = None if base == product.defaults["base_price"] else base
    conn.execute("BEGIN IMMEDIATE")
    try:
        if all(v is None for v in stored.values()):
            conn.execute("DELETE FROM product_overrides WHERE code = ?", (code,))
        else:
            conn.execute(
                """INSERT INTO product_overrides (code, name_en, name_uk, summary_en, summary_uk, description_en,
                       description_uk, base_price, updated_at, updated_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(code) DO UPDATE SET name_en=excluded.name_en, name_uk=excluded.name_uk,
                       summary_en=excluded.summary_en, summary_uk=excluded.summary_uk,
                       description_en=excluded.description_en, description_uk=excluded.description_uk,
                       base_price=excluded.base_price, updated_at=excluded.updated_at, updated_by=excluded.updated_by""",
                (code, stored["name_en"], stored["name_uk"], stored["summary_en"], stored["summary_uk"],
                 stored["description_en"], stored["description_uk"], stored["base_price"], at, who),
            )
        for (gc, oc), cents in new_surcharges.items():
            if cents == product.options[gc][oc].default_surcharge:
                conn.execute("DELETE FROM option_overrides WHERE product_code = ? AND group_code = ? AND code = ?", (code, gc, oc))
            else:
                conn.execute(
                    """INSERT INTO option_overrides (product_code, group_code, code, surcharge, updated_at, updated_by)
                       VALUES (?, ?, ?, ?, ?, ?)
                       ON CONFLICT(product_code, group_code, code) DO UPDATE SET surcharge=excluded.surcharge,
                           updated_at=excluded.updated_at, updated_by=excluded.updated_by""",
                    (code, gc, oc, cents, at, who),
                )
        if "visible" in changes:
            conn.execute("UPDATE products SET visible = ? WHERE code = ?", (1 if visible else 0, code))
        if any(k != "visible" for k in changes):
            auth.audit(conn, who, "product.update", code, {k: v for k, v in changes.items() if k != "visible"})
        if option_changes:
            auth.audit(conn, who, "product.surcharges", code, option_changes)
        if "visible" in changes:
            auth.audit(conn, who, "product.visibility", code, {"from": product.visible, "to": visible})
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    flash(t("product.saved"), "success")
    return redirect(url_for("admin.product_edit", code=code)), 303
