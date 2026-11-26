"""Download a pinned Three.js release from the official npm registry,
verify the tarball against the registry's sha512 integrity value and copy
only the files Forma Studio needs into static/vendor/three/.

Run once (needs internet):  .venv\\Scripts\\python.exe scripts\\fetch_vendor.py
The vendored files are committed, so normal use does not need this script.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import tarfile
import urllib.request
from pathlib import Path

THREE_VERSION = "0.170.0"
FILES = {
    "package/LICENSE": "LICENSE",
    "package/build/three.module.js": "three.module.js",
    "package/examples/jsm/controls/OrbitControls.js": "addons/controls/OrbitControls.js",
    "package/examples/jsm/geometries/RoundedBoxGeometry.js": "addons/geometries/RoundedBoxGeometry.js",
    "package/examples/jsm/environments/RoomEnvironment.js": "addons/environments/RoomEnvironment.js",
    "package/examples/jsm/loaders/RGBELoader.js": "addons/loaders/RGBELoader.js",
}

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "static" / "vendor" / "three"


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "forma-studio-vendor-fetch"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def main() -> None:
    meta = json.loads(fetch(f"https://registry.npmjs.org/three/{THREE_VERSION}"))
    tar_url = meta["dist"]["tarball"]
    integrity = meta["dist"]["integrity"]
    algo, expected_b64 = integrity.split("-", 1)
    if algo != "sha512":
        raise SystemExit(f"Unexpected integrity algorithm: {algo}")

    data = fetch(tar_url)
    actual_b64 = base64.b64encode(hashlib.sha512(data).digest()).decode()
    if actual_b64 != expected_b64:
        raise SystemExit("Integrity check FAILED - tarball does not match npm registry")
    print(f"three@{THREE_VERSION}: tarball integrity OK ({len(data)} bytes)")

    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member_name, rel in FILES.items():
            member = tar.getmember(member_name)
            content = tar.extractfile(member).read()
            out = DEST / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(content)
            print(f"  {rel}  sha256={hashlib.sha256(content).hexdigest()}")


if __name__ == "__main__":
    main()
