"""Build the compact deployment package: dist/forma-studio/ and dist/forma-studio.zip.

  .venv\\Scripts\\python.exe tools\\build_package.py

Contains only what the public site needs: the Flask app, templates, static files
(3D models, textures, previews, three.js), the entry points and the deploy guide.
Never included: artifacts/ (Blender), docs/screenshots/, instance/ and any SQLite
database or backup, tests, dev tooling, caches, virtual environments, .env files.
"""
from __future__ import annotations

import fnmatch
import hashlib
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
OUT = DIST / "forma-studio"
ZIP = DIST / "forma-studio.zip"

INCLUDE_DIRS = ["app", "templates", "static"]
INCLUDE_FILES = ["wsgi.py", "run.py", "manage.py", "requirements.txt",
                 "docs/deploy.md", "docs/publish_pythonanywhere.md", "docs/assets.md",
                 "deploy/pythonanywhere_wsgi.py"]

EXCLUDE = [
    "*/__pycache__/*", "*.pyc", "*.pyo",
    "app/devtools.py",                       # /dev/... tools: local only
    "*.sqlite3", "*.sqlite3-*", "*.db", "*secret_key*", "*.bak", "*.backup", ".env", ".env.*", "*.pem", "*.key",
    # previews that no page references any more (kept in the working copy)
    "static/img/renders/forma-one-2seat-linen-sand.webp",
    "static/img/renders/forma-one-3seat-boucle-ivory.webp",
    "static/img/renders/hero-forma-corner.webp",
]
# Safety net: refuse to build if any of these show up in the package.
FORBIDDEN = ["artifacts/*", "docs/screenshots/*", "instance/*", "tests/*", ".venv/*", "tools/*",
             "*.sqlite3", "*.blend", "*.blend1", ".env", "*secret_key*"]


def excluded(rel: str) -> bool:
    return any(fnmatch.fnmatch(rel, pat) for pat in EXCLUDE)


def files() -> list[str]:
    out = []
    for d in INCLUDE_DIRS:
        for p in sorted((ROOT / d).rglob("*")):
            rel = p.relative_to(ROOT).as_posix()
            if p.is_file() and not excluded(rel):
                out.append(rel)
    for f in INCLUDE_FILES:
        if not (ROOT / f).is_file():
            sys.exit(f"missing {f}")
        out.append(f)
    return out


def main() -> None:
    rels = files()
    bad = [r for r in rels if any(fnmatch.fnmatch(r, pat) for pat in FORBIDDEN)]
    if bad:
        sys.exit(f"refusing to package: {bad[:5]}")
    if OUT.exists():
        shutil.rmtree(OUT)
    lines, total = [], 0
    for rel in rels:
        src, dst = ROOT / rel, OUT / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        data = src.read_bytes()
        total += len(data)
        lines.append(f"{hashlib.sha256(data).hexdigest()}  {len(data):>9}  {rel}")
    (OUT / "MANIFEST.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    if ZIP.exists():
        ZIP.unlink()
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in sorted(OUT.rglob("*")):
            if p.is_file():
                z.write(p, Path("forma-studio") / p.relative_to(OUT))
    print(f"{len(rels)} files, {total / 1e6:.1f} MB -> {OUT.relative_to(ROOT)}")
    print(f"zip: {ZIP.relative_to(ROOT)} ({ZIP.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
