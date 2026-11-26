"""Forma Studio - Forma Corner: linen upholstery material v2.

Opens the accepted geometry v1.1 (forma_corner_cushions_v1_1.blend, never
written), adds the new linen material, renders old vs new and saves
artifacts/blender/forma_corner/forma_corner_material_v2.blend.
Geometry, welts, body, wood, legs, cameras, lights and exposure: unchanged.

The material uses the SAME scheme as the site (static/js/viewer): a neutral
grey "detail" map (0.5 = average) multiplied by the upholstery colour x 2, a
tangent-space normal map and a roughness map, all tiling at the real size of
the scan (0.271 m per tile). So the three PNGs can go to the site unchanged
and the colour stays a single parameter. No baked shading: the site's
vertex-colour occlusion is NOT used here (a path tracer computes occlusion).

Source: Poly Haven "Rough Linen" (CC0), the 1K files already in the project
(static/assets/polyhaven/rough_linen/). Resolution is kept at 1K: 0.27 mm per
pixel, finer than a close-up camera resolves at 1200 px.

New maps (deterministic, tileable) in artifacts/blender/forma_corner/materials/linen_v2/:
  linen_v2_detail.png    - luminance of the scan, contrast lowered to 0.7 and
                           compressed above the mean (no clipped highlights),
                           plus slight periodic thread-thickness and tone
                           variation (sums of whole-period sines: still tiles)
  linen_v2_roughness.png - scan roughness remapped to 0.80 .. 0.94 (matte)
  linen_v2_normal.png    - the scan's OpenGL normal map, flattened to ~55 %
Run from FormaStudio:
  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup ^
      --python tools\\blender\\linen_material_v2.py -- [--samples 128] [--no-render]
"""
import json
import math
import sys
import time
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SOURCE_BLEND = OUT / "forma_corner_cushions_v1_1.blend"
TARGET = OUT / "forma_corner_material_v2.blend"
MAPS = OUT / "materials" / "linen_v2"
RENDERS = OUT / "renders" / "material_v2"
SCAN = ROOT / "static" / "assets" / "polyhaven" / "rough_linen"

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SAMPLES = int(args[args.index("--samples") + 1]) if "--samples" in args else 128
DO_RENDER = "--no-render" not in args
IVORY = "#E6DDCD"  # catalogue colour "Ivory" (app/seed.py)
NORMAL_FLATTEN = 0.8
report = {}


def say(*a):
    print("FORMA", *a, flush=True)


def srgb_to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hex_lin(h):
    return [float(srgb_to_lin(int(h[i:i + 2], 16) / 255)) for i in (1, 3, 5)]


def load(path):
    img = bpy.data.images.load(str(path), check_existing=False)
    w, h = img.size
    px = np.empty(w * h * img.channels, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, img.channels)
    bpy.data.images.remove(img)
    return px


def save_png(path, rgb, gray=False):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(path.stem, w, h, alpha=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = rgb[..., None] if gray else rgb
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


# ------------------------------------------------------------------ open v1.1 (read only)
bpy.ops.wm.open_mainfile(filepath=str(SOURCE_BLEND))
scene = bpy.context.scene
old = bpy.data.materials["fabric-linen"]

# ------------------------------------------------------------------ maps
MAPS.mkdir(parents=True, exist_ok=True)
diff = load(SCAN / "rough_linen_diff_1k.jpg")[..., :3]  # sRGB values (JPEG)
H, W = diff.shape[:2]
lin = srgb_to_lin(diff.astype(np.float64))
lum = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
ratio = lum / lum.mean()
d = 1 + (ratio - 1) * 1.35                      # weave contrast (the site uses 1.6 and clips)
d = np.where(d > 1, 1 + np.tanh((d - 1) / 0.4) * 0.4, d)  # soft shoulder: no clipped highlights
v, u = np.mgrid[0:H, 0:W]
u = u / W
v = v / H
rng = np.random.default_rng(20261121)          # fixed seed: same maps every run
# Thread-thickness variation: thin streaks along the weave (whole periods over
# the tile in both directions, so the map still tiles).
slub = np.zeros_like(u)
for _ in range(10):
    nu, nv_ = rng.integers(2, 7), rng.integers(70, 160)
    slub += rng.uniform(0.4, 1.0) * np.sin(2 * math.pi * (nu * u + nv_ * v) + rng.uniform(0, 2 * math.pi))
for _ in range(10):
    nu, nv_ = rng.integers(70, 160), rng.integers(2, 7)
    slub += rng.uniform(0.4, 1.0) * np.sin(2 * math.pi * (nu * u + nv_ * v) + rng.uniform(0, 2 * math.pi))
slub /= np.abs(slub).max()
tone = np.zeros_like(u)
for _ in range(4):
    nu, nv_ = rng.integers(1, 4), rng.integers(1, 4)
    tone += np.sin(2 * math.pi * (nu * u + nv_ * v) + rng.uniform(0, 2 * math.pi))
tone /= np.abs(tone).max()
d = d * (1 + 0.035 * slub + 0.02 * tone)
detail = np.clip(d * 0.5, 0, 1)
ivory = np.array(hex_lin(IVORY))
clip_share = float(np.mean((detail[..., None] * 2 * ivory) >= 0.999))
save_png(MAPS / "linen_v2_detail.png", detail, gray=True)
report["detail"] = {"mean": round(float(detail.mean()), 4), "min": round(float(detail.min()), 3),
                    "max": round(float(detail.max()), 3), "ivory_clipped_share_pct": round(clip_share * 100, 3)}

rough_src = load(SCAN / "rough_linen_rough_1k.jpg")[..., 0].astype(np.float64)
rn = (rough_src - rough_src.min()) / max(1e-6, rough_src.max() - rough_src.min())
rough = 0.80 + 0.14 * rn
save_png(MAPS / "linen_v2_roughness.png", rough, gray=True)
report["roughness"] = {"min": round(float(rough.min()), 3), "mean": round(float(rough.mean()), 3), "max": round(float(rough.max()), 3)}

nor = load(SCAN / "rough_linen_nor_gl_1k.jpg")[..., :3].astype(np.float64) * 2 - 1
nor[..., :2] *= NORMAL_FLATTEN
nor /= np.linalg.norm(nor, axis=-1, keepdims=True)
save_png(MAPS / "linen_v2_normal.png", nor * 0.5 + 0.5)
report["normal_flatten"] = NORMAL_FLATTEN
say("maps", report)

# ------------------------------------------------------------------ material
mat = bpy.data.materials.new("Linen v2 (Forma)")
nt = mat.node_tree
nt.nodes.clear()
N = nt.nodes
Lk = nt.links.new
out = N.new("ShaderNodeOutputMaterial")
out.location = (900, 0)
bsdf = N.new("ShaderNodeBsdfPrincipled")
bsdf.location = (600, 0)
uvn = N.new("ShaderNodeUVMap")
uvn.location = (-900, 0)


def tex(path, label, y):
    n = N.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(str(path), check_existing=True)
    n.image.colorspace_settings.name = "Non-Color"
    n.label = label
    n.location = (-600, y)
    Lk(uvn.outputs["UV"], n.inputs["Vector"])
    return n


t_detail = tex(MAPS / "linen_v2_detail.png", "Detail (0.5 = average)", 300)
t_rough = tex(MAPS / "linen_v2_roughness.png", "Roughness", 0)
t_nor = tex(MAPS / "linen_v2_normal.png", "Normal (OpenGL)", -300)
colour = N.new("ShaderNodeRGB")
colour.label = "Upholstery colour"
colour.name = "Upholstery colour"
colour.outputs[0].default_value = (*hex_lin(IVORY), 1.0)
colour.location = (-300, 520)
x2 = N.new("ShaderNodeMath")
x2.operation = "MULTIPLY"
x2.inputs[1].default_value = 2.0
x2.location = (-300, 300)
Lk(t_detail.outputs["Color"], x2.inputs[0])
mix = N.new("ShaderNodeMix")
mix.data_type = "RGBA"
mix.blend_type = "MULTIPLY"
mix.inputs["Factor"].default_value = 1.0
mix.location = (100, 400)
Lk(colour.outputs[0], mix.inputs["A"])
Lk(x2.outputs[0], mix.inputs["B"])
Lk(mix.outputs["Result"], bsdf.inputs["Base Color"])
Lk(t_rough.outputs["Color"], bsdf.inputs["Roughness"])
nm = N.new("ShaderNodeNormalMap")
nm.inputs["Strength"].default_value = 1.0
nm.location = (300, -300)
Lk(t_nor.outputs["Color"], nm.inputs["Color"])
Lk(nm.outputs["Normal"], bsdf.inputs["Normal"])
bsdf.inputs["Specular IOR Level"].default_value = 0.3   # matte fabric, no plastic highlight
bsdf.inputs["Sheen Weight"].default_value = 0.2        # soft fibre glow at grazing angles
bsdf.inputs["Sheen Roughness"].default_value = 0.6
bsdf.inputs["Sheen Tint"].default_value = (1.0, 1.0, 1.0, 1.0)
bsdf.inputs["Metallic"].default_value = 0.0
bsdf.inputs["Coat Weight"].default_value = 0.0
Lk(bsdf.outputs["BSDF"], out.inputs["Surface"])
mat["forma_site_scheme"] = "base = colour x (detail x 2); normal OpenGL; roughness map; tile 0.271 m (UV units already in tiles)"

users = []
for o in bpy.data.objects:
    if o.type == "MESH":
        for slot in o.material_slots:
            if slot.material == old:
                users.append(slot)
report["upholstered_slots"] = len(users)
say(f"{len(users)} upholstered material slots")


def use(m):
    for slot in users:
        slot.material = m


# ------------------------------------------------------------------ close-up camera for the fabric
cd = bpy.data.cameras.new("Material - cushion close-up")
cd.lens = 60
cam = bpy.data.objects.new("Material - cushion close-up", cd)
cam.location = (0.12, -0.40, 0.60)
tgt = bpy.data.objects.new("Material - cushion close-up target", None)
tgt.location = (0.0, -0.10, 0.435)
col = bpy.data.collections.get("Comparison cameras") or scene.collection
col.objects.link(cam)
col.objects.link(tgt)
tc = cam.constraints.new("TRACK_TO")
tc.target = tgt
tc.track_axis = "TRACK_NEGATIVE_Z"
tc.up_axis = "UP_Y"

scene.cycles.samples = SAMPLES
times = {}
if DO_RENDER:
    RENDERS.mkdir(parents=True, exist_ok=True)
    for key, camera in (("angle", bpy.data.objects["Camera - angle"]), ("closeup", cam)):
        for tag, m in (("old", old), ("new", mat)):
            use(m)
            scene.camera = camera
            scene.render.filepath = str(RENDERS / f"{key}_{tag}.png")
            t = time.time()
            bpy.ops.render.render(write_still=True)
            times[f"{key}_{tag}"] = round(time.time() - t, 1)
            say(f"rendered {key}_{tag} {times[f'{key}_{tag}']}s")

use(mat)
scene.camera = bpy.data.objects["Camera - angle"]
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
report["render_seconds"] = times
(OUT / "material_v2_check.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
say(f"saved {TARGET}")
say("FORMA_MATERIAL_V2_OK")
