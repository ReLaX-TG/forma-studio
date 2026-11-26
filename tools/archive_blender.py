"""Archive the Blender sources: scenes, the model exports they are built from,
check reports and notes, plus the scripts that create them.

  .venv\\Scripts\\python.exe tools\\archive_blender.py <output.zip>

Included: artifacts/blender/**/*.blend, *.glb (exports and web models), *.json, *.md;
tools/blender/*.py, tools/contact_sheet.py, tests/browser/export_glb.*, docs/catalog_v12.md.
Left out: rendered PNG images (can be rendered again from the scenes) and
Blender's automatic *.blend1 backup copies.
After writing, every entry is read back and compared with SHA-256 of the source file.
"""
from __future__ import annotations

import hashlib
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEEP_EXT = {".blend", ".glb", ".json", ".md"}


def sources() -> list[Path]:
    out = [p for p in sorted((ROOT / "artifacts" / "blender").rglob("*")) if p.is_file() and p.suffix in KEEP_EXT]
    out += sorted((ROOT / "tools" / "blender").glob("*.py"))
    out += [ROOT / "tools" / "contact_sheet.py", ROOT / "docs" / "catalog_v12.md"]
    out += sorted((ROOT / "tests" / "browser").glob("export_glb.*"))
    return out


def sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(dest: str) -> None:
    dest_path = Path(dest)
    if dest_path.exists():
        sys.exit(f"{dest} already exists")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    files = sources()
    manifest = []
    with zipfile.ZipFile(dest_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as z:
        for p in files:
            rel = p.relative_to(ROOT).as_posix()
            z.write(p, rel)
            manifest.append(f"{sha(p)}  {p.stat().st_size:>12}  {rel}")
        z.writestr("MANIFEST.txt", "\n".join(manifest) + "\n")
    # verify: CRC of every entry and SHA-256 against the source
    expected = {line.split()[2]: line.split()[0] for line in manifest}
    with zipfile.ZipFile(dest_path) as z:
        bad = z.testzip()
        if bad:
            sys.exit(f"CRC error in {bad}")
        for name, digest in expected.items():
            h = hashlib.sha256()
            with z.open(name) as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            if h.hexdigest() != digest:
                sys.exit(f"SHA-256 mismatch: {name}")
    total = sum(p.stat().st_size for p in files)
    blends = sum(1 for p in files if p.suffix == ".blend")
    print(f"{len(files)} files ({blends} .blend), {total / 1e9:.2f} GB -> {dest_path} "
          f"({dest_path.stat().st_size / 1e9:.2f} GB); all entries verified")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)
    main(sys.argv[1])
