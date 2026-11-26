"""Download the CC0 Poly Haven textures and HDRI used by the 3D viewer.

Every file is fetched from the official Poly Haven API / CDN, its MD5 is checked
against the value published by the API, and it is stored unchanged in
static/assets/polyhaven/<asset>/. Licence: CC0 1.0 (https://polyhaven.com/license).

Run once (needs internet):  .venv\\Scripts\\python.exe scripts\\fetch_textures.py
The downloaded files are kept in the project, so normal use needs no internet.
"""
from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "static" / "assets" / "polyhaven"
API = "https://api.polyhaven.com"

TEXTURES = {
    "rough_linen": "1k",
    "velour_velvet": "1k",
    "wool_boucle": "1k",
    "oak_veneer_01": "1k",
    "european_walnut_veneer_04": "1k",
}
MAPS = {"Diffuse": "diff", "nor_gl": "nor_gl", "Rough": "rough"}
HDRIS = {"studio_small_09": "1k"}


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "forma-studio-asset-fetch"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def save(asset: str, entry: dict) -> dict:
    data = fetch(entry["url"])
    if hashlib.md5(data).hexdigest() != entry["md5"]:
        raise SystemExit(f"MD5 mismatch for {entry['url']}")
    name = entry["url"].rsplit("/", 1)[1]
    out = DEST / asset / name
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"  {asset}/{name}  {len(data)} bytes  md5 OK")
    return {"file": f"{asset}/{name}", "md5": entry["md5"], "bytes": len(data), "url": entry["url"]}


def main() -> None:
    manifest = {}
    for asset, res in TEXTURES.items():
        info = json.loads(fetch(f"{API}/info/{asset}"))
        files = json.loads(fetch(f"{API}/files/{asset}"))
        entries = [save(asset, files[key][res]["jpg"]) for key in MAPS]
        manifest[asset] = {"name": info["name"], "authors": info["authors"],
                           "dimensions_mm": info.get("dimensions"), "files": entries,
                           "page": f"https://polyhaven.com/a/{asset}", "license": "CC0 1.0"}
    for asset, res in HDRIS.items():
        info = json.loads(fetch(f"{API}/info/{asset}"))
        files = json.loads(fetch(f"{API}/files/{asset}"))
        manifest[asset] = {"name": info["name"], "authors": info["authors"],
                           "files": [save(asset, files["hdri"][res]["hdr"])],
                           "page": f"https://polyhaven.com/a/{asset}", "license": "CC0 1.0"}
    (DEST / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("manifest written")


if __name__ == "__main__":
    main()
