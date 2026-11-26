"""Forma Studio - Forma Corner, cushions and welts v1 (geometry only).

Reproducible: every run opens the untouched baseline scene
(artifacts/blender/forma_corner/forma_corner_baseline.blend), works on COPIES
of the cushions and welts, and saves artifacts/blender/forma_corner/forma_corner_cushions_v1.blend.
The baseline file is never written, so deformations never accumulate.

Unchanged: body (base, arms, back panel), wooden frame, legs, materials and
textures, lights, exposure and the four control cameras. Added: comparison
cameras and a grey "clay" override for geometry-only close-ups.

Method (no cloth simulation): each cushion copy is welded at its UV seams,
subdivided twice (simple, shape-preserving) and deformed by explicit, smooth
functions of position and normal, with fixed per-cushion phases (no random
noise):
  seats  - flush on the base, a light extra crown, a soft compression band
           where the back cushions rest, short shallow ripples along the top
           seam, very low-frequency unevenness;
  backs  - light front fullness, shallow folds fanning from the lower front
           corners and along the top seam, low-frequency unevenness, then the
           lower front settles onto the seat (narrow contact, 0.6 mm left);
  welts  - rebuilt from the original cords: centre line smoothed (no kinks),
           thinner even profile (3.6 mm), partly sunk into the deformed seam,
           clean recomputed normals.

Run from FormaStudio:
  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup ^
      --python tools\\blender\\cushions_v1.py -- [--samples 128] [--no-render]
"""
import json
import math
import sys
import time
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
BASELINE = OUT / "forma_corner_baseline.blend"
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
# --variant v1   : the first version (default, kept as it is).
# --variant v1_1 : the same, with calmer welts - the shallow ripples and the
#                  corner folds fade out before they reach a seam, so the cord
#                  stays straight while the small folds still read beside it.
VARIANT = args[args.index("--variant") + 1] if "--variant" in args else "v1"
assert VARIANT in ("v1", "v1_1"), VARIANT
SUF = "." + VARIANT
TARGET = OUT / f"forma_corner_cushions_{VARIANT}.blend"
RENDERS = OUT / "renders" / f"cushions_{VARIANT}"
SAMPLES = int(args[args.index("--samples") + 1]) if "--samples" in args else 128
DO_RENDER = "--no-render" not in args

SEATS = ["seat_cushion_1", "seat_cushion_2", "chaise_cushion"]
BACKS = ["back_cushion_1", "back_cushion_2", "back_cushion_3"]
WELTS = {  # welt -> the cushion it belongs to
    "welt_seat_cushion_1_1": "seat_cushion_1", "welt_seat_cushion_2_1": "seat_cushion_2",
    "welt_chaise_cushion_1": "chaise_cushion", "welt_back_cushion_1_1": "back_cushion_1",
    "welt_back_cushion_2_1": "back_cushion_2", "welt_back_cushion_3_1": "back_cushion_3",
}
WELT_R0 = 0.0022  # cord radius of the site's welts (forma-corner.js SEAM_R)
WELT_R1 = 0.0018  # v1: thinner, even profile (3.6 mm across)
WELT_SINK = 0.35  # centre sits 0.35 x radius above the seam surface (65 % sunk)

report = {"baseline": str(BASELINE.relative_to(ROOT)), "blender": bpy.app.version_string}


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def phase(name, k):
    return (zlib.crc32(f"{name}:{k}".encode()) % 10000) / 10000 * 2 * math.pi


# ------------------------------------------------------------------ open baseline
bpy.ops.wm.open_mainfile(filepath=str(BASELINE))
scene = bpy.context.scene
obj = bpy.data.objects


def get_co(me):
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def set_co(me, co):
    me.vertices.foreach_set("co", co.ravel())
    me.update()


def vnormals(me):
    a = np.empty(len(me.vertices) * 3)
    me.vertex_normals.foreach_get("vector", a)
    return a.reshape(-1, 3)


def bvh_of(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def strip_normals(me):
    """Drop imported custom / sharp normals: smooth normals from the new shape."""
    for name in ("custom_normal", "sharp_edge", "sharp_face"):
        if name in me.attributes:
            me.attributes.remove(me.attributes[name])
    me.shade_smooth()


def copy_part(name, col, levels):
    src = obj[name]
    me = src.data.copy()
    me.name = f"{name}{SUF}"
    o = bpy.data.objects.new(f"{name}{SUF}", me)
    o.matrix_world = src.matrix_world.copy()
    col.objects.link(o)
    strip_normals(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-4)  # weld the UV-seam duplicates
    for _ in range(levels):
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True, smooth=0.0)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.update()
    return o


# Collections: copies in "Cushions v1"; originals kept, hidden in viewport and renders.
root = next(c for c in bpy.data.collections if c.name.startswith("Forma Corner"))
v1 = bpy.data.collections.new("Cushions and welts v1.1" if VARIANT == "v1_1" else "Cushions and welts v1")
root.children.link(v1)
originals = [obj[n] for n in SEATS + BACKS + list(WELTS)]

# ------------------------------------------------------------------ seats
base_bvh = [bvh_of(obj["base_1"]), bvh_of(obj["base_2"])]
seat_stats = {}
t0 = time.time()
for name in SEATS:
    o = copy_part(name, v1, 2)
    me = o.data
    co = get_co(me)
    n = vnormals(me)
    lo, hi = co.min(0), co.max(0)
    c = (lo + hi) / 2
    hw, hd, H = (hi - lo)[0] / 2, (hi - lo)[1] / 2, (hi - lo)[2]
    u = (co[:, 0] - c[0]) / hw
    v = (co[:, 1] - c[1]) / hd
    h = (co[:, 2] - lo[2]) / H
    top = smoothstep(0.3, 0.85, n[:, 2])
    inner = (1 - np.abs(u) ** 4) * (1 - np.abs(v) ** 4)  # keeps seams and edges clean
    d = np.zeros_like(co)
    # 1) Light extra crown (4 mm in the middle, 0 at the seams).
    crown = 0.004 if name != "chaise_cushion" else 0.0045
    d[:, 2] += crown * (1 - np.abs(u) ** 2.2) * (1 - np.abs(v) ** 2.2) * top
    # 2) Soft compression band where the back cushions rest (rear 6 cm), 2.5 mm.
    y_rest = 0.47
    d[:, 2] -= 0.0025 * np.exp(-((co[:, 1] - y_rest) / 0.028) ** 2) * top
    # 3) Shallow ripples along the top seam (short groups, not all around).
    dx = hw - np.abs(co[:, 0] - c[0])
    dy = hd - np.abs(co[:, 1] - c[1])
    edge_d = np.minimum(dx, dy)
    along = np.where(dx < dy, co[:, 1], co[:, 0])
    groups = np.maximum(0.0, np.sin(2 * math.pi * along / 0.42 + phase(name, 1))) ** 3
    if VARIANT == "v1_1":
        seam_env = smoothstep(0.007, 0.018, edge_d) * np.exp(-np.maximum(edge_d - 0.018, 0) / 0.022)
    else:
        seam_env = np.exp(-edge_d / 0.018)
    ripple = np.sin(2 * math.pi * along / 0.034 + phase(name, 2)) * groups * seam_env
    d += (0.0011 * ripple * top)[:, None] * n
    # 4) Very low-frequency unevenness along the normal (0.6 mm), fixed phases.
    x, y = co[:, 0], co[:, 1]
    une = (np.sin(2 * math.pi * x / 0.37 + phase(name, 3)) * np.sin(2 * math.pi * y / 0.29 + phase(name, 4))
           + 0.5 * np.sin(2 * math.pi * (x + y) / 0.53 + phase(name, 5)))
    d += (0.0006 / 1.5 * une * inner * top)[:, None] * n
    co = co + d
    # 5) Flush on the base: the bottom comes down to 0.3 mm over the base,
    #    fading out to nothing at mid-height (the top keeps its shape).
    gaps = np.zeros(len(co))
    for i in np.nonzero(h < 0.5)[0]:
        p = Vector(co[i]) + Vector((0, 0, 0.0005))
        best = None
        for t in base_bvh:
            hit = t.ray_cast(p, Vector((0, 0, -1)), 0.05)
            if hit[0] is not None:
                g = p.z - 0.0005 - hit[0].z
                best = g if best is None else min(best, g)
        gaps[i] = best if best is not None else 0.0
    bottom_gap = np.median(gaps[(h < 0.02) & (gaps > 0)]) if np.any((h < 0.02) & (gaps > 0)) else 0.0
    sink = np.clip(gaps - 0.0003, 0, 0.004) * (1 - smoothstep(0.0, 0.5, h))
    co[:, 2] -= sink
    set_co(me, co)
    seat_stats[name] = {"vertices": len(co), "bottom_gap_before_mm": round(float(bottom_gap) * 1000, 2)}
say(f"seats done in {time.time() - t0:.1f}s {seat_stats}")
report["seats"] = seat_stats

# ------------------------------------------------------------------ welts
def rebuild_welt(wname, cname):
    """New cord from the original: smoothed centre line, thinner even
    profile, seated partly into the deformed seam of its own cushion."""
    src = obj[wname]
    sme = src.data
    co0 = get_co(sme)
    # Radial direction per vertex from the imported (smooth) corner normals.
    cn = np.empty(len(sme.loops) * 3)
    sme.corner_normals.foreach_get("vector", cn)
    cn = cn.reshape(-1, 3)
    lv = np.empty(len(sme.loops), dtype=np.int64)
    sme.loops.foreach_get("vertex_index", lv)
    nv = np.zeros_like(co0)
    np.add.at(nv, lv, cn)
    nv /= np.linalg.norm(nv, axis=1, keepdims=True) + 1e-12
    centre = co0 - nv * WELT_R0
    # Smooth the centre line along the cord (removes kinks; rings stay rings).
    ev = np.empty(len(sme.edges) * 2, dtype=np.int64)
    sme.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    deg = np.bincount(ev.ravel(), minlength=len(co0)).astype(float)[:, None]
    for _ in range(14):
        acc = np.zeros_like(centre)
        np.add.at(acc, ev[:, 0], centre[ev[:, 1]])
        np.add.at(acc, ev[:, 1], centre[ev[:, 0]])
        centre = centre + 0.5 * (acc / np.maximum(deg, 1) - centre)
    tree = bvh_of(obj[f"{cname}{SUF}"])
    new_c = centre.copy()
    for i in range(len(centre)):
        q, ns, _, _ = tree.find_nearest(Vector(centre[i]), 0.02)
        if q is not None:
            new_c[i] = np.array(q) + np.array(ns) * (WELT_SINK * WELT_R1)
    co1 = new_c + nv * WELT_R1
    me = sme.copy()
    me.name = f"{wname}{SUF}"
    o = bpy.data.objects.new(f"{wname}{SUF}", me)
    o.matrix_world = src.matrix_world.copy()
    v1.objects.link(o)
    set_co(me, co1)
    strip_normals(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-5)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.update()
    return {"vertices": len(me.vertices), "radius_mm": WELT_R1 * 1000}


welt_stats = {}
t0 = time.time()
for wname, cname in WELTS.items():
    if cname in SEATS:
        welt_stats[wname] = rebuild_welt(wname, cname)

# ------------------------------------------------------------------ backs
# The back cushions settle onto the seats AND their welts (no cord inside a cushion).
seat_trees = [bvh_of(obj[f"{name}{SUF}"]) for name in SEATS] + [
    bvh_of(obj[f"{w}{SUF}"]) for w, c in WELTS.items() if c in SEATS]


def seat_below(p):
    """Highest seat surface under p (deformed seats), or None."""
    best = None
    for tr in seat_trees:
        hit = tr.ray_cast(p, Vector((0, 0, -1)), 0.06)
        if hit[0] is not None and (best is None or hit[0].z > best):
            best = hit[0].z
    return best
back_stats = {}
t0 = time.time()
for name in BACKS:
    o = copy_part(name, v1, 2)
    me = o.data
    co = get_co(me)
    n = vnormals(me)
    lo, hi = co.min(0), co.max(0)
    c = (lo + hi) / 2
    hw, H = (hi - lo)[0] / 2, (hi - lo)[2]
    u = (co[:, 0] - c[0]) / hw
    t = (co[:, 2] - c[2]) / (H / 2)
    front = smoothstep(0.3, 0.8, -n[:, 1])
    inner = (1 - np.abs(u) ** 4) * (1 - np.abs(t) ** 4)
    d = np.zeros_like(co)
    # 1) Light fullness of the front (3.5 mm).
    d[:, 1] -= 0.0035 * (1 - u ** 2) * np.clip(1 - t ** 2, 0, 1) ** 1.2 * front
    # 2) Shallow folds fanning from the two lower front corners (1.6 mm).
    for side in (-1, 1):
        xc = c[0] + side * hw
        rx = (xc - co[:, 0]) * side  # distance from the corner along x (inwards)
        rz = co[:, 2] - lo[2]
        r = np.hypot(rx, rz)
        th = np.arctan2(rz, np.maximum(rx, 1e-6))
        fold = np.sin(5.0 * th + phase(name, 10 + side)) * np.exp(-r / 0.07) * smoothstep(0.008, 0.03, r)
        if VARIANT == "v1_1":
            # the welt runs round the front panel: folds fade out 6-16 mm from it
            border = np.minimum.reduce([hw - np.abs(co[:, 0] - c[0]), co[:, 2] - lo[2], hi[2] - co[:, 2]])
            fold = fold * smoothstep(0.006, 0.016, border)
        d += (0.0016 * fold * front)[:, None] * n
    # 3) Short ripples under the top seam (front panel, near the top edge).
    top_d = hi[2] - co[:, 2]
    groups = np.maximum(0.0, np.sin(2 * math.pi * co[:, 0] / 0.38 + phase(name, 20))) ** 3
    if VARIANT == "v1_1":
        top_env = smoothstep(0.007, 0.018, top_d) * np.exp(-np.maximum(top_d - 0.018, 0) / 0.024)
    else:
        top_env = np.exp(-top_d / 0.02)
    ripple = np.sin(2 * math.pi * co[:, 0] / 0.032 + phase(name, 21)) * groups * top_env
    d += (0.0009 * ripple * front)[:, None] * n
    # 4) Low-frequency unevenness (0.6 mm).
    une = (np.sin(2 * math.pi * co[:, 0] / 0.33 + phase(name, 30)) * np.sin(2 * math.pi * co[:, 2] / 0.27 + phase(name, 31))
           + 0.5 * np.sin(2 * math.pi * (co[:, 0] - co[:, 2]) / 0.49 + phase(name, 32)))
    d += (0.0006 / 1.5 * une * inner * front)[:, None] * n
    co = co + d
    # 5) Narrow contact: the lower front settles onto the seat. Gap g to the
    #    seat below each low vertex; the closest band comes down to 0.6 mm,
    #    the effect fades out over the next 20 mm of gap. Never below 0.6 mm.
    low = np.nonzero(co[:, 2] < 0.52)[0]
    g = np.full(len(co), np.nan)
    for i in low:
        z = seat_below(Vector(co[i]))
        if z is not None:
            g[i] = co[i, 2] - z
    valid = ~np.isnan(g) & (g > 0)
    gmin = float(np.min(g[valid])) if np.any(valid) else 0.0
    G = 0.02
    tt = np.clip((g - gmin) / G, 0, 1)
    s = tt * tt * (3 - 2 * tt)
    drop = np.where(valid, np.clip(gmin * (1 - s) - 0.0006, 0, None), 0.0)
    # never deeper than the gap allows
    drop = np.where(valid, np.minimum(drop, g - 0.0006), 0.0)
    co[:, 2] -= np.nan_to_num(drop)
    set_co(me, co)
    back_stats[name] = {"vertices": len(co), "min_gap_to_seat_before_mm": round(gmin * 1000, 2),
                        "max_settle_mm": round(float(np.nanmax(drop)) * 1000, 2)}
say(f"backs done in {time.time() - t0:.1f}s {back_stats}")
report["backs"] = back_stats

# ------------------------------------------------------------------ back welts
for wname, cname in WELTS.items():
    if cname in BACKS:
        welt_stats[wname] = rebuild_welt(wname, cname)
say(f"welts done in {time.time() - t0:.1f}s")
report["welts"] = welt_stats

# Copies keep the original materials (nothing new is assigned).
for o in v1.objects:
    src = obj[o.name[:-len(SUF)]]
    if not o.data.materials:
        for m in src.data.materials:
            o.data.materials.append(m)

# ------------------------------------------------------------------ checks
def bbox_all(objs):
    pts = np.vstack([np.array([o.matrix_world @ Vector(c) for c in o.bound_box]) for o in objs])
    return pts.min(0), pts.max(0)


body = [o for o in bpy.data.objects if o.type == "MESH" and o.users_collection and any(c.name in {
    "Arms", "Base and back panel", "Frame", "Legs"} for c in o.users_collection)]
lo_b, hi_b = bbox_all(body + originals)
lo_a, hi_a = bbox_all(body + list(v1.objects))
report["overall_cm"] = {
    "before": [round(float(x) * 100, 2) for x in (hi_b - lo_b)],
    "after": [round(float(x) * 100, 2) for x in (hi_a - lo_a)],
}


def overlap(a, b):
    return len(bvh_of(a).overlap(bvh_of(b)))


pairs = [("seat_cushion_1.v1", "back_cushion_1.v1"), ("seat_cushion_2.v1", "back_cushion_2.v1"),
         ("chaise_cushion.v1", "back_cushion_3.v1"), ("seat_cushion_1.v1", "seat_cushion_2.v1"),
         ("seat_cushion_2.v1", "chaise_cushion.v1"), ("seat_cushion_1.v1", "base_1"),
         ("chaise_cushion.v1", "base_2"), ("chaise_cushion.v1", "arm_right"), ("seat_cushion_1.v1", "arm_left"),
         ("back_cushion_2.v1", "back_panel"), ("welt_seat_cushion_2_1.v1", "back_cushion_2.v1"),
         ("welt_chaise_cushion_1.v1", "back_cushion_3.v1"), ("welt_back_cushion_2_1.v1", "seat_cushion_2.v1")]
pairs = [(a.replace(".v1", SUF), b.replace(".v1", SUF)) for a, b in pairs]
strip = lambda s: s[:-len(SUF)] if s.endswith(SUF) else s  # noqa: E731
report["intersections_triangle_pairs"] = {
    f"{a} x {b}": {"baseline": overlap(obj[strip(a)], obj[strip(b)]), VARIANT: overlap(obj[a], obj[b])} for a, b in pairs}
say("intersections", report["intersections_triangle_pairs"])
report["overall_size_check"] = report["overall_cm"]
say("overall cm", report["overall_cm"])

# ------------------------------------------------------------------ cameras for the comparison
cams_col = bpy.data.collections.new("Comparison cameras")
scene.collection.children.link(cams_col)


def camera(name, loc, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    o.location = loc
    cams_col.objects.link(o)
    t = bpy.data.objects.new(f"{name} target", None)
    t.location = target
    cams_col.objects.link(t)
    tc = o.constraints.new("TRACK_TO")
    tc.target = t
    tc.track_axis = "TRACK_NEGATIVE_Z"
    tc.up_axis = "UP_Y"
    return o


cams = {
    "angle": obj["Camera - angle"],
    "joint": obj["Camera - close-up joint"],
    "seat": camera("Compare - seat close-up", (-0.62, -0.62, 0.86), (-0.32, 0.12, 0.42), 50),
    "chaise": camera("Compare - chaise cushion", (2.35, -2.05, 1.4), (0.86, -0.18, 0.4), 45),
}

grey = bpy.data.materials.new("Clay grey (geometry check)")
grey.use_nodes = True
pb = grey.node_tree.nodes["Principled BSDF"]
pb.inputs["Base Color"].default_value = (0.55, 0.55, 0.55, 1)
pb.inputs["Roughness"].default_value = 0.6


def show(version):
    for o in originals:
        o.hide_render = o.hide_viewport = version != "before"
    for o in v1.objects:
        o.hide_render = o.hide_viewport = version != "after"


def render(tag, cam, version, clay=False):
    show(version)
    scene.camera = cam
    scene.view_layers[0].material_override = grey if clay else None
    scene.render.filepath = str(RENDERS / f"{tag}_{version}{'_clay' if clay else ''}.png")
    t = time.time()
    bpy.ops.render.render(write_still=True)
    say(f"rendered {tag} {version}{' clay' if clay else ''} {time.time() - t:.1f}s")


scene.cycles.samples = SAMPLES
if DO_RENDER:
    RENDERS.mkdir(parents=True, exist_ok=True)
    for version in ("before", "after"):
        for tag in ("angle", "seat", "joint", "chaise"):
            render(tag, cams[tag], version)
        for tag in ("seat", "joint"):
            render(tag, cams[tag], version, clay=True)

# ------------------------------------------------------------------ save the working copy
show("after")
scene.view_layers[0].material_override = None
scene.camera = cams["angle"]
base_col = bpy.data.collections.new("Baseline cushions and welts (hidden)")
root.children.link(base_col)
for o in originals:
    for c in list(o.users_collection):
        c.objects.unlink(o)
    base_col.objects.link(o)
    o.hide_render = o.hide_viewport = True
bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True, copy=False)
(OUT / f"cushions_{VARIANT}_check.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
say(f"saved {TARGET}")
say(f"FORMA_CUSHIONS_{VARIANT.upper()}_OK")
