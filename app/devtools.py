"""Local-only developer helpers. Registered only when FORMA_DEV_TOOLS=1.

POST /dev/snapshot  {"name": "...", "target": "screenshots"|"renders", "dataUrl": "data:image/...;base64,..."}
Saves a rendered 3D frame to docs/screenshots/ or static/img/renders/.
Used to make comparable before/after screenshots and the catalogue renders.
"""
from __future__ import annotations

import base64
import re
from pathlib import Path

from flask import abort, jsonify, render_template, render_template_string, request, send_from_directory

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,80}$")
TYPES = {"data:image/png;base64,": ".png", "data:image/webp;base64,": ".webp", "data:image/jpeg;base64,": ".jpg",
         # Blender hand-off (tests/browser/export_glb.*): the model and its report.
         "data:model/gltf-binary;base64,": ".glb", "data:application/json;base64,": ".json"}


def register_devtools(app, root: Path) -> None:
    targets = {
        "screenshots": root / "docs" / "screenshots",
        "renders": root / "static" / "img" / "renders",
        # Resized / cropped copies of the home hero picture (originals are kept).
        "home": root / "static" / "img" / "home",
        # Exports of the live 3D models for Blender (one folder per model).
        "blender-forma-corner": root / "artifacts" / "blender" / "forma_corner" / "export",
        "blender-forma-one": root / "artifacts" / "blender" / "forma_one" / "export",
        # Downscaled 512 px copies of the CC0 Poly Haven maps for phones.
        "textures512": root / "static" / "assets" / "polyhaven-512",
        # Fabric swatch thumbnails made from the same detail maps as the 3D material.
        "swatches": root / "static" / "img" / "swatches",
        "fixtures": root / "tests" / "browser" / "fixtures",
    }

    @app.before_request
    def _dev_limits():
        if request.path.startswith("/dev/"):
            if request.remote_addr not in ("127.0.0.1", "::1"):
                abort(403)
            request.max_content_length = 96 * 1024 * 1024  # GLB exports with textures

    def blender_folder(target):
        """blender-<product code> -> artifacts/blender/<code with _>/export (any catalogue product)."""
        m = re.fullmatch(r"blender-(forma-[a-z0-9-]{1,30})", target or "")
        return root / "artifacts" / "blender" / m.group(1).replace("-", "_") / "export" if m else None

    tests_dir = root / "tests" / "browser"

    @app.get("/dev/tests/room.html")
    def dev_room_tests():
        # The real configurator page plus the room / presentation test script.
        from .catalog import load_catalog
        from .db import get_db
        product = load_catalog(get_db())[request.args.get("product", "forma-one")]
        html = render_template("configure.html", page="configure", product=product)
        return html.replace("</body>", '<script type="module" src="/dev/tests/room.test.js"></script></body>')

    @app.get("/dev/tests/<name>")
    def dev_tests(name: str):
        # interior.*: renders the home page interior and material images
        # from the project's own 3D models (dev tooling, not shipped to visitors).
        if name not in {"unit.html", "unit.test.js", "room.test.js", "interior.html", "interior.js",
                        "export_glb.html", "export_glb.js", "catalog_shots.js", "catalog_e2e.js", "layout_check.js", "showroom.js",
                        # Forma Corner from Blender as a light GLB (test view, not the configurator)
                        "forma_corner_web.html", "forma_corner_web.js", "forma_corner_web.css"}:
            abort(404)
        if name.endswith(".html"):
            # Rendered so it gets the same import map (and CSP hash) as the site.
            return render_template_string((tests_dir / name).read_text(encoding="utf-8"))
        return send_from_directory(tests_dir, name)

    web_models_dir = root / "artifacts" / "blender" / "forma_corner" / "web"

    @app.get("/dev/models/<name>")
    def dev_models(name: str):
        # Light GLB exported from the Blender master scene (tools/blender/export_web.py).
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,60}\.glb", name):
            abort(404)
        return send_from_directory(web_models_dir, name, mimetype="model/gltf-binary", max_age=0)

    fixtures_dir = tests_dir / "fixtures"

    @app.get("/dev/fixtures/<name>")
    def dev_fixtures(name: str):
        # Test images for the room mode (browser tests only).
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,60}\.(jpg|png|webp|txt)", name):
            abort(404)
        return send_from_directory(fixtures_dir, name)

    @app.post("/dev/snapshot")
    def dev_snapshot():
        data = request.get_json(silent=True) or {}
        name, target, url = data.get("name"), data.get("target"), data.get("dataUrl")
        if not isinstance(name, str) or not NAME_RE.match(name) or not isinstance(url, str) \
                or (target not in targets and not blender_folder(target)):
            abort(400)
        for prefix, ext in TYPES.items():
            if url.startswith(prefix):
                raw = base64.b64decode(url[len(prefix):], validate=True)
                break
        else:
            abort(400)
        folder = targets.get(target) or blender_folder(target)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{name}{ext}"
        path.write_bytes(raw)
        return jsonify({"saved": str(path.relative_to(root)), "bytes": len(raw)})
