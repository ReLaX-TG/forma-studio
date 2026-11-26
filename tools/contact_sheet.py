"""Dev tool: contact sheet of catalogue screenshots (run with Blender's Python, no extra packages).

  blender --background --factory-startup --python tools/contact_sheet.py -- <tag> <kind> [cols] [codes...]
  kind: overall | close            one image per product
        pair-overall | pair-close  tag "before,after": the two side by side per product
Reads docs/screenshots/catalog_<tag>_<code>_<kind>.jpg, writes docs/screenshots/sheet_<tag>_<kind>.png.
"""
import sys
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
D = ROOT / "docs" / "screenshots"
args = sys.argv[sys.argv.index("--") + 1:]
tag, kind = args[0], args[1]
cols = int(args[2]) if len(args) > 2 else 3
CODES = args[3:] or ["forma-one", "forma-slim", "forma-lounge", "forma-corner", "forma-armchair", "forma-ottoman",
                     "forma-table-round", "forma-table-oval", "forma-table-nest", "forma-media", "forma-shelf", "forma-dining",
                     "forma-chair-wood", "forma-chair-soft", "forma-chair-wrap", "forma-pouf-round", "forma-pouf-square", "forma-bench"]


def load(p):
    im = bpy.data.images.load(str(p), check_existing=False)
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    a = a.reshape(h, w, 4)
    return a[::2, ::2] if w >= 1200 else a          # half size


tiles = []
for code in CODES:
    if kind.startswith("pair"):
        k = kind.split("-")[1] if "-" in kind else "close"
        before, after = tag.split(",")
        A = load(D / f"catalog_{before}_{code}_{k}.jpg")
        B = load(D / f"catalog_{after}_{code}_{k}.jpg")
        tiles.append(np.concatenate([A, np.ones((A.shape[0], 6, 4), np.float32), B], 1))
    else:
        tiles.append(load(D / f"catalog_{tag}_{code}_{kind}.jpg"))
h, w = tiles[0].shape[:2]
rows = (len(tiles) + cols - 1) // cols
sheet = np.ones((rows * (h + 6), cols * (w + 6), 4), np.float32)
for i, t in enumerate(tiles):
    r, c = divmod(i, cols)
    y = sheet.shape[0] - (r + 1) * (h + 6)          # Blender images are bottom-up
    sheet[y:y + h, c * (w + 6):c * (w + 6) + w] = t
out = bpy.data.images.new("sheet", sheet.shape[1], sheet.shape[0], alpha=False)
out.pixels.foreach_set(sheet.ravel())
name = f"sheet_{tag.replace(',', '_vs_')}_{kind}" + (f"_{CODES[0]}" if args[3:] and len(CODES) < 18 and kind.startswith("pair") else "") + ".png"
out.filepath_raw = str(D / name)
out.file_format = "PNG"
out.save()
print("SHEET", name, sheet.shape)
