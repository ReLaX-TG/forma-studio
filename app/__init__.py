"""Forma Studio demo store - Flask application factory."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import mimetypes
import os
from pathlib import Path

import re
from datetime import timedelta

from flask import Flask, abort, jsonify, render_template, request
from markupsafe import Markup
from werkzeug.exceptions import HTTPException

from . import db as dbmod
from .catalog import catalog_to_public, load_catalog, quote_items
from .errors import ApiError
from .migrations import migrate
from .orders import create_order, public_quote
from .seed import catalog_is_empty, seed_catalog
from .validation import read_json

ROOT = Path(__file__).resolve().parent.parent
THREE_VERSION = "0.170.0"
ASSET_VERSION = "17"  # 29.11.2026: warm studio surroundings in the 3D viewer
PRODUCT_CODE_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")

IMPORT_MAP = json.dumps({
    "imports": {
        "three": f"/static/vendor/three/three.module.js?v={THREE_VERSION}",
        "three/addons/": "/static/vendor/three/addons/",
    }
}, separators=(",", ":"))
IMPORT_MAP_HASH = base64.b64encode(hashlib.sha256(IMPORT_MAP.encode("utf-8")).digest()).decode()

CSP = "; ".join([
    "default-src 'self'",
    f"script-src 'self' 'sha256-{IMPORT_MAP_HASH}'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])

log = logging.getLogger("forma")


mimetypes.add_type("model/gltf-binary", ".glb")  # not in every OS MIME table


def _static_max_age() -> int:
    """FORMA_STATIC_MAX_AGE (seconds, 0..31536000); anything else -> 0 (revalidate)."""
    raw = os.environ.get("FORMA_STATIC_MAX_AGE", "0").strip()
    return int(raw) if raw.isdigit() and int(raw) <= 31536000 else 0


def _checkout_mode() -> str:
    """FORMA_CHECKOUT: "test" (default) - no contact form, the server stores a fixed
    fictional buyer; "form" - the full contact form (local use only)."""
    return "form" if os.environ.get("FORMA_CHECKOUT", "").strip().lower() == "form" else "test"


def _secure_cookies() -> bool:
    """FORMA_SECURE_COOKIES=1 behind HTTPS: the admin cookie is then sent only over HTTPS.
    Off by default, because the local server is plain http://127.0.0.1."""
    return os.environ.get("FORMA_SECURE_COOKIES", "").strip() == "1"


def _noindex() -> bool:
    """FORMA_NOINDEX: on unless explicitly "0" - pages ask search engines not to index them."""
    return os.environ.get("FORMA_NOINDEX", "1").strip() != "0"


def create_app(test_config: dict | None = None) -> Flask:
    app = Flask(
        __name__,
        static_folder=str(ROOT / "static"),
        template_folder=str(ROOT / "templates"),
        instance_path=str(ROOT / "instance"),
    )
    app.config.update(
        DATABASE=os.environ.get("FORMA_DATABASE", str(Path(app.instance_path) / "forma.sqlite3")),
        MAX_CONTENT_LENGTH=32 * 1024,
        JSON_SORT_KEYS=False,
        # Browser cache for /static (seconds). 0 = always revalidate (development).
        # On a public server, versioned URLs (?v=...) allow e.g. FORMA_STATIC_MAX_AGE=604800.
        SEND_FILE_MAX_AGE_DEFAULT=_static_max_age(),
        CHECKOUT_MODE=_checkout_mode(),
        NOINDEX=_noindex(),
        # Admin session (the shop itself has no session): signed cookie only
        # for /admin, not readable by scripts, not sent cross-site; ends after
        # 8 hours at the latest (and after 30 min of inactivity, see admin.py).
        SESSION_COOKIE_NAME="forma_admin",
        SESSION_COOKIE_PATH="/admin",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        SESSION_COOKIE_SECURE=_secure_cookies(),
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
    )
    if test_config:
        app.config.update(test_config)
    hops = os.environ.get("FORMA_PROXY_HOPS", "").strip()
    if hops.isdigit() and 0 < int(hops) <= 3:
        # Behind a reverse proxy (nginx, Caddy, a hosting front end): trust exactly
        # that many X-Forwarded-* hops, so the sign-in limit sees the visitor's IP.
        from werkzeug.middleware.proxy_fix import ProxyFix
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=int(hops), x_proto=int(hops), x_host=int(hops))
    if not app.config.get("SECRET_KEY"):
        # FORMA_SECRET_KEY or a random key kept next to the database (outside Git).
        from .auth import load_secret_key
        app.config["SECRET_KEY"] = load_secret_key(app.config["DATABASE"])
    app.json.ensure_ascii = False

    Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
    conn = dbmod.connect(app.config["DATABASE"])
    try:
        dbmod.init_schema(conn)
        for note in migrate(conn, app.config["DATABASE"]):
            log.warning("database migration: %s", note)
        if catalog_is_empty(conn):
            seed_catalog(conn)
    finally:
        conn.close()

    app.teardown_appcontext(dbmod.close_db)

    @app.context_processor
    def inject_globals():
        return {
            "import_map": Markup(IMPORT_MAP),
            "asset_v": ASSET_VERSION,
            "checkout_mode": app.config["CHECKOUT_MODE"],
            "noindex": app.config["NOINDEX"],
        }

    @app.after_request
    def security_headers(resp):
        resp.headers["Content-Security-Policy"] = CSP
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "same-origin"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
        if app.config["NOINDEX"]:
            # Covers every response (pages, API, models, images). Not a privacy control:
            # it only asks well-behaved crawlers not to list the test site.
            resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        if request.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        return resp

    # ---------- pages ----------
    pages = {
        "/": ("index.html", "home"),
        "/collection": ("collection.html", "collection"),
        "/cart": ("cart.html", "cart"),
        "/checkout": ("checkout.html", "checkout"),
    }
    for path, (template, name) in pages.items():
        app.add_url_rule(path, name, (lambda t=template, n=name: render_template(t, page=n)))

    @app.get("/configure/<code>")
    def configure(code: str):
        # Stable link per product: an unknown or retired code is a 404, never
        # silently another product.
        if not PRODUCT_CODE_RE.fullmatch(code):
            abort(404)
        product = load_catalog(dbmod.get_db()).get(code)
        if product is None or not product.visible:  # hidden by the admin = not offered now
            abort(404)
        return render_template("configure.html", page="configure", product=product)

    # ---------- API ----------
    @app.get("/api/catalog")
    def api_catalog():
        return jsonify(catalog_to_public(load_catalog(dbmod.get_db())))

    @app.post("/api/quote")
    def api_quote():
        data = read_json()
        quote = quote_items(load_catalog(dbmod.get_db()), data.get("items"), strict=False)
        return jsonify(public_quote(quote))

    @app.post("/api/orders")
    def api_orders():
        data = read_json()
        status, body = create_order(dbmod.get_db(), data, test_buyer=app.config["CHECKOUT_MODE"] == "test")
        return jsonify(body), status

    # ---------- administration ----------
    from .admin import bp as admin_bp
    app.register_blueprint(admin_bp)

    # ---------- dev tooling (off unless FORMA_DEV_TOOLS=1) ----------
    if app.config.get("DEV_TOOLS", os.environ.get("FORMA_DEV_TOOLS") == "1"):
        try:
            from .devtools import register_devtools
        except ImportError:  # the deployment package ships without dev tooling
            log.warning("FORMA_DEV_TOOLS=1 ignored: dev tools are not part of this package")
        else:
            register_devtools(app, ROOT)

    @app.errorhandler(ApiError)
    def handle_api_error(err: ApiError):
        return jsonify(err.to_dict()), err.status

    @app.errorhandler(HTTPException)
    def handle_http(err: HTTPException):
        if request.path.startswith("/api/"):
            code = {413: "payload_too_large", 404: "not_found", 405: "method_not_allowed"}.get(err.code, "http_error")
            return jsonify({"error": {"code": code}}), err.code
        if request.path.startswith("/admin") and err.code in (403, 404, 405):
            from flask import g, session
            from .admin_i18n import translate
            g.lang = session.get("lang", "en")
            key = "csrf.failed" if err.code == 403 else "nf"
            return render_template("admin/error.html", page="admin-error", code=err.code,
                                   message=translate(g.lang, key)), err.code
        if err.code == 404:
            return render_template("404.html", page="notfound"), 404
        return err

    @app.errorhandler(Exception)
    def handle_unexpected(err: Exception):
        # Log only the exception type and path - never request bodies or personal data.
        # The innermost frame (file:line) helps to find the bug; the message is left out
        # because it may echo submitted values.
        tb = err.__traceback__
        while tb is not None and tb.tb_next is not None:
            tb = tb.tb_next
        where = f"{Path(tb.tb_frame.f_code.co_filename).name}:{tb.tb_lineno}" if tb else "?"
        log.error("Unhandled %s at %s on %s %s", type(err).__name__, where, request.method, request.path)
        if request.path.startswith("/api/"):
            return jsonify({"error": {"code": "server_error"}}), 500
        return "Internal error", 500

    return app
