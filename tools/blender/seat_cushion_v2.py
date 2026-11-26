"""Forma Studio - Forma Corner: ONE seat cushion, shape v2 (geometry only).

Source: forma_corner_lighting_v2.blend (v1.1 geometry, linen v2 material,
lighting v2). That file is never written. Only the middle seat cushion
(seat_cushion_2) and its top welt are reworked, on copies with suffix ".v2";
the v1.1 originals are kept, hidden from render. Everything else is untouched.
Saves forma_corner_seat_v2.blend and seat_v2_check.json.

Shape, read from photographs of real boxed and welted seat cushions (foam core
with a soft wrap; top panel + boxing strip + one welt on the top seam):
  * the top is domed across its whole width, not a plateau with a rolled rim;
  * the fill is compacted towards the sides (the cushion meets a neighbour):
    the top falls away there and the side boxing is drawn in at the top;
  * the corners are the lowest and most drawn-in points of the top seam:
    the welt line runs slightly higher in the middle of each side;
  * the front boxing is convex in plan as well as in height (fuller in the
    middle, drawn in at the corners);
  * the top rolls softly into the front over a wide band, not a tight radius;
  * a restrained, low-frequency unevenness of the fill (fixed phases, no noise).
The welt is moved with the same displacement field and re-seated on the new
seam (same thin profile as v1.1).

All displacements are smooth functions of the position inside the cushion's
own box (u across, v front-to-back, h bottom-to-top), so the top, the rolled
edge and the boxing stay continuous. The back band under the back cushion
(y > 0.44) and the bottom are not moved, so the seat size and the contacts
stay as they are.

  --test-render     two 600x400 previews (before / after) into --out
  --final           the 1200x800 before/after pair into renders/seat_v2
  --samples N       (default 128)
"""
import json
import math
import sys
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SRC = OUT / "forma_corner_lighting_v2.blend"
TARGET = OUT / "forma_corner_seat_v2.blend"
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def phase(k):
    return (zlib.crc32(f"seat_v2:{k}".encode()) % 10000) / 10000 * 2 * math.pi


MM = 0.001
# Amplitudes (metres). Proportions taken from the reference photos and scaled
# to a 16 cm, fairly firm sofa cushion (the photos show softer, thinner ones).
DOME = 4.5 * MM          # extra dome of the top, middle of the cushion
SETTLE = 1.5 * MM        # the whole top settles a little (keeps the seat height)
SIDE_COMPACT = 6 * MM    # top falls away within ~18 cm of each side
BACK_CORNER_DROP = 4 * MM  # back corners (under the back cushion) settle a little too
CORNER_DROP = 10 * MM    # top seam lowest at the front corners (~16 cm reach)
FRONT_ROLL = 3 * MM      # wider, softer roll from the top into the front
FRONT_FULL = 3 * MM      # front boxing fuller in the middle of the span (plan)
CORNER_DRAW = 5 * MM     # ...and drawn in towards the corners
PLAN_RC = 0.060          # plan corners: soft rounding inside a 6 cm quadrant
PLAN_W = 0.012           # (smooth onset; the old 1.5 cm corner becomes ~3.5 cm)
SIDE_DRAW = 1.5 * MM     # side boxing drawn in at the top (meets a neighbour)
UNEVEN = 1.0 * MM        # low-frequency fill unevenness
REAR_KEEP_Y = (0.36, 0.44)  # nothing moves behind this band (under the back cushion)

bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
SEAT, WELT = "seat_cushion_2.v1_1", "welt_seat_cushion_2_1.v1_1"
src_seat, src_welt = obj[SEAT], obj[WELT]
report = {"source": SRC.name, "parts": [SEAT, WELT]}


def get_co(me):
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def set_co(me, co):
    me.vertices.foreach_set("co", co.ravel())
    me.update()


def bvh_of(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def copy_obj(src, name, col):
    me = src.data.copy()
    me.name = name
    o = bpy.data.objects.new(name, me)
    o.matrix_world = src.matrix_world.copy()
    col.objects.link(o)
    return o


col = bpy.data.collections.new("Seat cushion v2")
next(c for c in bpy.data.collections if c.name.startswith("Forma Corner")).children.link(col)
seat = copy_obj(src_seat, "seat_cushion_2.v2", col)
welt = copy_obj(src_welt, "welt_seat_cushion_2_1.v2", col)
assert all(abs(x) < 1e-9 for x in seat.matrix_world.translation) and seat.scale[:] == (1, 1, 1)

co0 = get_co(seat.data)
lo, hi = co0.min(0), co0.max(0)
c = (lo + hi) / 2
hw, hd, H = (hi - lo)[0] / 2, (hi - lo)[1] / 2, (hi - lo)[2]


def field(p):
    """Displacement (N x 3) at points p (N x 3), world = local here."""
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    u = np.clip((x - c[0]) / hw, -1, 1)
    v = np.clip((y - c[1]) / hd, -1, 1)          # -1 = front, +1 = back
    h = np.clip((z - lo[2]) / H, 0, 1)
    keep = 1 - smoothstep(*REAR_KEEP_Y, y)       # 0 under the back cushion
    d = np.zeros_like(p)
    wT = smoothstep(0.45, 0.95, h)               # upper part of the cushion
    # distances (m) from the sides and from the front, in plan
    ds = hw - np.abs(x - c[0])
    df = y - lo[1]
    # 1) dome across the width and depth (peak a little forward of centre)
    vf = (v + 0.15) / 1.15
    dome = (1 - u ** 2) * np.clip(1 - vf ** 2, 0, 1)
    # 2) compaction towards the sides
    side = 1 - smoothstep(0.0, 0.18, ds)
    # 3) corner drop: strongest at the front corners, fades over ~13 cm
    corner = (1 - smoothstep(0.0, 0.16, ds)) * (1 - smoothstep(0.0, 0.16, df))
    # 4) soft roll into the front: top lowered in a ~6 cm band behind the front seam
    roll = (1 - smoothstep(0.0, 0.06, df)) * (1 - 0.5 * side)
    # 5) unevenness: two broad waves, fixed phases
    une = (np.sin(2 * math.pi * x / 0.31 + phase(1)) * np.sin(2 * math.pi * y / 0.27 + phase(2))
           + 0.6 * np.sin(2 * math.pi * (x - 0.7 * y) / 0.45 + phase(3))) / 1.6
    une *= (1 - u ** 4) * (1 - v ** 4)
    dz = DOME * dome - SETTLE - SIDE_COMPACT * side - CORNER_DROP * corner - FRONT_ROLL * roll + UNEVEN * une
    d[:, 2] += dz * wT * keep
    back_corner = (1 - smoothstep(0.0, 0.12, ds)) * (1 - smoothstep(0.0, 0.12, hi[1] - y))
    d[:, 2] -= BACK_CORNER_DROP * back_corner * wT * (1 - keep)
    # 0) rounder plan corners (all four): inside a PLAN_RC quadrant at each
    #    corner, points beyond radius PLAN_RC from the quadrant centre are pulled
    #    towards it with a smooth onset (order kept, no folding); rounder at the
    #    top seam than at the bottom, where the base keeps the cushion square.
    wH = 0.4 + 0.6 * smoothstep(0.2, 0.95, h)
    for sx in (-1, 1):
        for sy in (-1, 1):
            cx_ = c[0] + sx * (hw - PLAN_RC)
            cy_ = c[1] + sy * (hd - PLAN_RC)
            rx_, ry_ = (x - cx_) * sx, (y - cy_) * sy   # > 0 towards the corner
            inq = (rx_ > 0) & (ry_ > 0)
            r = np.hypot(rx_, ry_)
            e = np.clip(r - PLAN_RC, 0, None)
            s = np.where(e < PLAN_W, e * e / (2 * PLAN_W), e - PLAN_W / 2) * 0.8
            s = np.where(inq, s * wH, 0.0)
            rr = np.maximum(r, 1e-9)
            d[:, 0] -= sx * s * rx_ / rr
            d[:, 1] -= sy * s * ry_ / rr
    # 6) front boxing in plan: fuller mid-span, drawn in at the corners;
    #    full at mid height, fading towards the top seam and the bottom.
    belly = np.clip(np.sin(math.pi * np.clip((h - 0.05) / 0.85, 0, 1)), 0, 1) ** 0.8
    seam_band = 1 - smoothstep(0.80, 0.98, h)
    wF = smoothstep(0.55, 0.92, -v)
    plan = FRONT_FULL * (1 - u ** 2) * belly - CORNER_DRAW * (u ** 4) * smoothstep(0.1, 0.9, h)
    d[:, 1] -= plan * wF * np.where(plan > 0, seam_band, 1.0)
    # 7) sides drawn in towards the top (neighbours meet with a soft V)
    wS = smoothstep(0.80, 0.98, np.abs(u))
    d[:, 0] -= np.sign(u) * SIDE_DRAW * smoothstep(0.55, 1.0, h) * wS * (0.3 + 0.7 * keep)
    # the front corner draw also pulls the side boxing near the front corner
    d[:, 0] -= np.sign(u) * CORNER_DRAW * 0.5 * wS * (1 - smoothstep(0.0, 0.10, df)) * smoothstep(0.1, 0.9, h)
    return d


d_seat = field(co0)
set_co(seat.data, co0 + d_seat)
for name in ("custom_normal", "sharp_edge", "sharp_face"):
    if name in seat.data.attributes:
        seat.data.attributes.remove(seat.data.attributes[name])
seat.data.shade_smooth()

# ------------------------------------------------------------------ welt
# Its centre line moves with the field of the nearest cushion vertex, then is
# re-seated on the new seam: centre 0.35 x radius above the surface (as v1.1).
WELT_R, WELT_SINK = 0.0018, 0.35
wme = welt.data
wco = get_co(wme)
cn = np.empty(len(wme.loops) * 3)
wme.corner_normals.foreach_get("vector", cn)
lv = np.empty(len(wme.loops), dtype=np.int64)
wme.loops.foreach_get("vertex_index", lv)
nv = np.zeros_like(wco)
np.add.at(nv, lv, cn.reshape(-1, 3))
nv /= np.linalg.norm(nv, axis=1, keepdims=True) + 1e-12
centre = wco - nv * WELT_R
kd = KDTree(len(co0))
for i, p in enumerate(co0):
    kd.insert(p, i)
kd.balance()
moved = centre.copy()
for i, p in enumerate(centre):
    _, j, _ = kd.find(p)
    moved[i] += d_seat[j]
tree = bvh_of(seat)
for i in range(len(moved)):
    q, ns, _, _ = tree.find_nearest(Vector(moved[i]), 0.02)
    if q is not None:
        moved[i] = np.array(q) + np.array(ns) * (WELT_SINK * WELT_R)
set_co(wme, moved + nv * WELT_R)
wme.shade_smooth()

src_seat.hide_render = src_welt.hide_render = True
src_seat.hide_viewport = src_welt.hide_viewport = True

# ------------------------------------------------------------------ checks
co1 = get_co(seat.data)
top0 = co0[:, 2] > hi[2] - 0.04
report["size_cm"] = {"before": [round(float(x) * 100, 2) for x in (hi - lo)],
                     "after": [round(float(x) * 100, 2) for x in (co1.max(0) - co1.min(0))]}
report["top_mm"] = {"peak_before": round(float(co0[:, 2].max()) * 1000, 1), "peak_after": round(float(co1[:, 2].max()) * 1000, 1),
                    "mean_top_before": round(float(co0[top0, 2].mean()) * 1000, 2), "mean_top_after": round(float(co1[top0, 2].mean()) * 1000, 2)}
report["max_displacement_mm"] = round(float(np.linalg.norm(d_seat, axis=1).max()) * 1000, 2)


def profile(co, axis, fixed_axis, fixed_val, n=13):
    s = co[np.abs(co[:, fixed_axis] - fixed_val) < 0.008]
    edges = np.linspace(lo[axis], hi[axis], n + 1)
    out = []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (s[:, axis] >= a) & (s[:, axis] < b)
        out.append(round(float(s[m, 2].max()) * 1000, 1) if m.any() else None)
    return out


report["top_profile_across_mm"] = {"before": profile(co0, 0, 1, c[1] - 0.05), "after": profile(co1, 0, 1, c[1] - 0.05)}
report["top_profile_front_to_back_mm"] = {"before": profile(co0, 1, 0, c[0]), "after": profile(co1, 1, 0, c[0])}
mh = np.abs(co0[:, 2] - (lo[2] + 0.08)) < 0.005
fr = co0[:, 1] < lo[1] + 0.02
report["front_plan_y_mm_across"] = {
    k: [round(float(cc[mh & fr & (np.abs(cc[:, 0] - xx) < 0.02), 1].min()) * 1000, 1) for xx in np.linspace(lo[0] + 0.03, hi[0] - 0.03, 9)]
    for k, cc in (("before", co0), ("after", co1))}
pairs = [("seat_cushion_2.v2", "seat_cushion_1.v1_1"), ("seat_cushion_2.v2", "chaise_cushion.v1_1"),
         ("seat_cushion_2.v2", "back_cushion_2.v1_1"), ("seat_cushion_2.v2", "base_1"),
         ("seat_cushion_2.v2", "back_panel"), ("welt_seat_cushion_2_1.v2", "back_cushion_2.v1_1"),
         ("welt_seat_cushion_2_1.v2", "seat_cushion_1.v1_1"), ("welt_seat_cushion_2_1.v2", "chaise_cushion.v1_1"),
         ("welt_back_cushion_2_1.v1_1", "seat_cushion_2.v2")]
# gap opened under the back cushion (rays down from its lowest band onto the seat)
bc = get_co(obj["back_cushion_2.v1_1"].data)
over = bc[(bc[:, 1] < hi[1] - 0.004) & (np.abs(bc[:, 0] - c[0]) < hw - 0.004)]  # the part resting on the seat
low = over[over[:, 2] < over[:, 2].min() + 0.01]
t0_, t1_ = bvh_of(src_seat), bvh_of(seat)
gaps = []
for p in low[::7]:
    a = t0_.ray_cast(Vector(p) + Vector((0, 0, 0.001)), Vector((0, 0, -1)), 0.05)
    b = t1_.ray_cast(Vector(p) + Vector((0, 0, 0.001)), Vector((0, 0, -1)), 0.05)
    if a[0] is not None and b[0] is not None:
        gaps.append((a[0].z - b[0].z) * 1000)
report["back_cushion_gap_increase_mm"] = {"median": round(float(np.median(gaps)), 2), "max": round(float(np.max(gaps)), 2)} if gaps else None
report["intersections_triangle_pairs"] = {}
for a, b in pairs:
    before = len(bvh_of(obj[a.replace(".v2", ".v1_1")]).overlap(bvh_of(obj[b])))
    after = len(bvh_of(obj[a]).overlap(bvh_of(obj[b])))
    report["intersections_triangle_pairs"][f"{a} x {b}"] = {"v1_1": before, "v2": after}
for k, v in report.items():
    say(k, v)

bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / "seat_v2_check.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
say("saved", TARGET.name)

# ------------------------------------------------------------------ comparison render (not saved)
mode = "final" if "--final" in args else "test" if "--test-render" in args else None
if mode is None:
    raise SystemExit(0)
dst = Path(arg("--out")) if mode == "test" else OUT / "renders" / "seat_v2"
dst.mkdir(parents=True, exist_ok=True)
STUDIO = {"Cyclorama", "Backdrop (side view)"}
for o in obj:
    if o.type == "MESH" and o.name not in STUDIO:
        o.hide_render = True
    if o.type == "LIGHT":
        o.hide_render = True
# The cushion alone, set down on the studio floor (render only; not saved).
lift = -float(co1[:, 2].min())
for o in (seat, welt, src_seat, src_welt):
    o.location.z += lift
bpy.context.view_layer.update()
k_e, f_e, w_s, expo = [float(x) for x in arg("--light", "220,70,0.25,-1.0").split(",")]
aim = bpy.data.objects.new("Seat v2 - aim", None)
aim.location = (c[0], c[1] - 0.02, (hi[2] - lo[2]) * 0.55)
scene.collection.objects.link(aim)


def area(name, loc, size, size_y, energy):
    dl = bpy.data.lights.new(name, "AREA")
    dl.shape, dl.size, dl.size_y, dl.energy = "RECTANGLE", size, size_y, energy
    o = bpy.data.objects.new(name, dl)
    o.location = loc
    # fixed rotation (no constraint): identical for every render in this run
    o.rotation_euler = (Vector(aim.location) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(o)


# soft key: from the side (-X), slightly behind and above; weak fill from the front right
area("Seat v2 - key", (-1.80, 0.35, 1.25), 1.6, 1.2, k_e)
area("Seat v2 - fill", (1.5, -1.8, 0.55), 2.0, 1.4, f_e)
bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs[1].default_value = w_s
scene.view_settings.exposure = expo
grey = bpy.data.materials.get("Studio neutral grey (lighting v2)")
for n in STUDIO:
    for s in obj[n].material_slots:
        s.material = grey
cd = bpy.data.cameras.new("Seat v2 - camera")
cd.lens = 65
cam = bpy.data.objects.new("Seat v2 - camera", cd)
scene.collection.objects.link(cam)
target = Vector(aim.location)
direction = (target - Vector((c[0] - 1.05, c[1] - 1.55, 0.95))).normalized()
pts = [Vector(p) + Vector((0, 0, lift)) for p in co1[::50]]
rx, ry = 1200, 800
scene.render.resolution_x, scene.render.resolution_y = rx, ry
half_w = cd.sensor_width / 2 / cd.lens
half_h = half_w * ry / rx


def fit(dist):
    cam.location = target - direction * dist
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    q = [inv @ p for p in pts]
    us = [a.x / -a.z for a in q]
    vs = [a.y / -a.z for a in q]
    return min(us), max(us), min(vs), max(vs)


lo_d, hi_d = 0.5, 10.0
for _ in range(40):
    dd = (lo_d + hi_d) / 2
    u0, u1, v0, v1 = fit(dd)
    if (u1 - u0) / (2 * half_w) > 0.80 or (v1 - v0) / (2 * half_h) > 0.80:
        lo_d = dd
    else:
        hi_d = dd
u0, u1, v0, v1 = fit(hi_d)
cd.shift_x = (u0 + u1) / 2 / (2 * half_w)
cd.shift_y = (v0 + v1) / 2 / (2 * half_w)
scene.camera = cam
scene.render.resolution_percentage = 50 if mode == "test" else 100
scene.cycles.samples = 32 if mode == "test" else int(arg("--samples", 128))
say(f"camera {hi_d:.2f} m, light key {k_e} fill {f_e} world {w_s} exposure {expo}")
for tag, show in (("before", (src_seat, src_welt)), ("after", (seat, welt))):
    for o in (seat, welt, src_seat, src_welt):
        o.hide_render = o not in show
    scene.render.filepath = str(dst / f"seat_cushion_{tag}.png")
    bpy.context.view_layer.update()
    bpy.ops.render.render(write_still=True)
    lights = {o.name: tuple(round(x, 3) for x in o.matrix_world.to_euler()) for o in obj if o.type == "LIGHT" and not o.hide_render}
    say("rendered", scene.render.filepath, lights)
say("FORMA_SEAT_V2_OK (render setup not saved)")
