"""Forma Studio - Forma Corner: seat cushion v3 installed in the sofa.

Opens forma_corner_seat_v3.blend (never written), and in a copy:
  * shows seat_cushion_2.v3 in its slot, hides seat_cushion_2.v1_1 and its welt;
  * fits the contact areas LOCALLY (the v3 shape itself is kept):
      base         - bottom lifted where it dips into the base (>= 0.3 mm),
      neighbours   - side walls filled out towards seat_cushion_1 / chaise_cushion
                     (and their welts) to a 1.0 mm gap, so the rounded corners
                     leave no openings; fades out towards the front corner and
                     the top seam, never closer than 0.8 mm,
      back cushion - the top under back_cushion_2 (and its welt) brought to a
                     0.6 mm contact gap, as in v1.1 (down where too close, up
                     where a slit would show), never closer than 0.6 mm;
    the correction field is smoothed over the cushion's own grid (no steps);
  * adds a thin welt (1.8 mm radius, 65 % sunk, as v1.1) along the top seam:
    the seam line is found from the mesh and smoothed along its length;
  * UVs in linen tiles (1 tile = 0.271 m, as the site): top by distance along
    the surface from the centre, walls by perimeter x height, bottom planar;
  * material: "Linen v2 (Forma)" on the cushion and the welt.
The other cushions, the body and the site are untouched.
Saves forma_corner_seat_v3_fit.blend and seat_v3_fit_check.json.
Renders (soft light): renders/seat_v3_fit/{overall,closeup}.png

  --samples N  --res PCT  --light KEY,FILL,WORLD,EXPOSURE  --no-render
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SRC = OUT / "forma_corner_seat_v3.blend"
TARGET = OUT / "forma_corner_seat_v3_fit.blend"
TILE = 0.271
M, N = 384, 360            # grid of seat_cushion_v3.py
NI = N - 2
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
v3 = obj["seat_cushion_2.v3"]
old, old_welt = obj["seat_cushion_2.v1_1"], obj["welt_seat_cushion_2_1.v1_1"]
v3.hide_render = v3.hide_viewport = False
old.hide_render = old_welt.hide_render = True
old.hide_viewport = old_welt.hide_viewport = True
report = {"source": SRC.name}


def bvh(objs):
    bm = bmesh.new()
    for o in objs:
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        tmp.transform(o.matrix_world)
        me_ = bpy.data.meshes.new("_tmp")
        tmp.to_mesh(me_)
        tmp.free()
        bm.from_mesh(me_)
        bpy.data.meshes.remove(me_)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


me = v3.data
assert len(me.vertices) == M * NI + 2, len(me.vertices)
co = np.empty(len(me.vertices) * 3)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
G = co[:M * NI].reshape(M, NI, 3).copy()
lo, hi = co.min(0), co.max(0)
cen = (lo + hi) / 2
Z0 = lo[2]
H = hi[2] - Z0
gz = (G[..., 2] - Z0) / H                  # 0 bottom .. 1 top

# seam index per direction: strongest bend of the meridian in the upper part
d1 = np.diff(G, axis=1)
t1 = d1 / (np.linalg.norm(d1, axis=2, keepdims=True) + 1e-12)
bend = np.zeros((M, NI))
bend[:, 1:-1] = np.arccos(np.clip((t1[:, :-1] * t1[:, 1:]).sum(2), -1, 1))
win = np.ones(9) / 9
bend_s = np.apply_along_axis(lambda r: np.convolve(r, win, mode="same"), 1, bend)
upper = (G[..., 2] > Z0 + 0.10) & (G[..., 2] < Z0 + 0.175)
JS = np.argmax(np.where(upper, bend_s, -1), axis=1)          # seam row per ring
j_idx = np.arange(NI)[None, :]
is_top = j_idx > JS[:, None]                                 # top panel (inside the seam)
is_bottom = G[..., 2] < Z0 + 0.012
say("seam rows", int(JS.min()), "..", int(JS.max()))

D = np.zeros_like(G)

# ---- base: lift where the bottom dips into the base (>= 0.3 mm)
base = bvh([obj["base_1"]])
lift = np.zeros((M, NI))
for i in range(M):
    for j in range(0, NI):
        if G[i, j, 2] > Z0 + 0.03:
            continue
        p = Vector(G[i, j]) + Vector((0, 0, 0.004))
        hit = base.ray_cast(p, Vector((0, 0, -1)), 0.03)
        if hit[0] is not None:
            gap = G[i, j, 2] - hit[0].z
            lift[i, j] = max(0.0, 0.0003 - gap)
need = float(lift.max())
# one even lift for the whole bottom plane (the bottom stays a plane), fading up the wall
D[..., 2] += need * (1 - smoothstep(0.0, 0.5, gz))
report["base_lift_mm"] = round(need * 1000, 2)


def smooth_grid(F, n_i=6, n_j=6, passes=20):
    """Box-smooth a (M, NI, k) field along the ring (wrapping) and the meridian."""
    F = F.copy()
    for _ in range(passes):
        F = (np.roll(F, 1, 0) + F + np.roll(F, -1, 0)) / 3
        F[:, 1:-1] = (F[:, :-2] + F[:, 1:-1] + F[:, 2:]) / 3
    return F


# ---- neighbours: fill the side walls out to a 1.0 mm gap
left = bvh([obj["seat_cushion_1.v1_1"], obj["welt_seat_cushion_1_1.v1_1"]])
right = bvh([obj["chaise_cushion.v1_1"], obj["welt_chaise_cushion_1.v1_1"]])
GAP_SIDE, MIN_SIDE = 0.0010, 0.0008
dx = np.zeros((M, NI))
P = G + D
for i in range(M):
    for j in range(NI):
        x, y, z = P[i, j]
        if is_top[i, j] or abs(x - cen[0]) < (hi[0] - lo[0]) / 2 - 0.09 or not (Z0 + 0.004 < z < Z0 + 0.175):
            continue
        s = 1.0 if x > cen[0] else -1.0
        tree = right if s > 0 else left
        hit = tree.ray_cast(Vector((x - s * 0.002, y, z)), Vector((s, 0, 0)), 0.12)
        if hit[0] is None:
            continue
        gap = (hit[0].x - x) * s
        dx[i, j] = s * min(gap - GAP_SIDE, 0.07)
df = P[..., 1] - lo[1]                                       # distance from the front
# the rounded front corners against a square neighbour leave a deep notch:
# fill it almost fully (v1.1 left a ~3 mm joint 3 cm behind the front)
w_front = 0.85 + 0.15 * smoothstep(0.0, 0.03, df)
w_h = smoothstep(0.0, 0.08, gz) * (1 - 0.45 * smoothstep(0.80, 0.95, gz))
dx = dx * w_front * w_h
# carry the seam row's shift a little way into the top panel (no crease at the seam)
for i in range(M):
    js = JS[i]
    k = np.arange(NI - js - 1)
    dx[i, js + 1:] = dx[i, js] * np.exp(-k / 9.0)
dxw = smooth_grid(dx[..., None], passes=8)[..., 0]
D[..., 0] += dxw

# ---- back cushion: 0.6 mm contact under back_cushion_2 (and its welt)
back = bvh([obj["back_cushion_2.v1_1"], obj["welt_back_cushion_2_1.v1_1"]])
GAP_BACK = 0.0006
# The back cushion rests on the rear strip of the seat (y > ~0.485 in v1.1).
# v3's rounded rear edge drops away there and would leave it floating: in the
# hidden band under the back cushion the top is brought up towards the old
# v1.1 surface, but never closer than 0.6 mm to the back cushion.
old_t = bvh([old, old_welt])
dz = np.zeros((M, NI))
P = G + D
for i in range(M):
    for j in range(NI):
        x, y, z = P[i, j]
        # top panel AND the rounded upper rear edge (the seam lies at y ~0.49 there)
        if y < 0.455 or gz[i, j] < 0.55:
            continue
        hb = back.ray_cast(Vector((x, y, z + 0.0001)), Vector((0, 0, 1)), 0.2)
        ho = old_t.ray_cast(Vector((x, y, 0.9)), Vector((0, 0, -1)), 1.0)
        if hb[0] is None:
            continue
        target = hb[0].z - GAP_BACK
        if ho[0] is not None:
            target = min(target, ho[0].z)
        dz[i, j] = (target - z) * smoothstep(0.455, 0.485, y) * smoothstep(0.55, 0.8, gz[i, j])
say("back fit: points", int((dz != 0).sum()), "raise max mm", round(float(dz.max()) * 1000, 2), "lower max mm", round(float(-dz.min()) * 1000, 2))
dzs = smooth_grid(dz[..., None], passes=3)[..., 0]
D[..., 2] += dzs


# ---- enforce the minimum gaps after smoothing (pull back where too close)
def enforce():
    P = G + D
    fixed = 0
    for i in range(M):
        for j in range(NI):
            x, y, z = P[i, j]
            if y > 0.40:
                hit = back.ray_cast(Vector((x, y, z - 0.01)), Vector((0, 0, 1)), 0.05)
                if hit[0] is not None and hit[0].z - z < GAP_BACK:
                    D[i, j, 2] -= GAP_BACK - (hit[0].z - z)
                    fixed += 1
            if abs(x - cen[0]) > (hi[0] - lo[0]) / 2 - 0.09:
                s = 1.0 if x > cen[0] else -1.0
                tree = right if s > 0 else left
                hit = tree.ray_cast(Vector((x - s * 0.01, y, z)), Vector((s, 0, 0)), 0.05)
                if hit[0] is not None and (hit[0].x - x) * s < MIN_SIDE:
                    D[i, j, 0] -= s * (MIN_SIDE - (hit[0].x - x) * s)
                    fixed += 1
    return fixed


report["points_pulled_back_after_smoothing"] = enforce()
report["max_correction_mm"] = {"side_x": round(float(np.abs(D[..., 0]).max()) * 1000, 2),
                               "back_z_down": round(float(-D[..., 2][is_top].min()) * 1000, 2),
                               "back_z_up": round(float(max(0, (D[..., 2] - need * (1 - smoothstep(0.0, 0.5, gz))).max())) * 1000, 2)}
G2 = G + D
poles = co[M * NI:].copy()
poles[:, 2] += need * np.array([1.0, 0.0])                   # bottom pole follows the bottom plane
co2 = np.vstack([G2.reshape(-1, 3), poles])
me.vertices.foreach_set("co", co2.ravel())
me.update()

# ------------------------------------------------------------------ welt
R, SINK = 0.0018, 0.35
vn = np.empty(len(me.vertices) * 3)
me.vertex_normals.foreach_get("vector", vn)
VN = vn.reshape(-1, 3)[:M * NI].reshape(M, NI, 3)
seam = G2[np.arange(M), JS]
sn = VN[np.arange(M), JS]
# smooth the seam line and its normal along the ring (wrapping)
for _ in range(30):
    seam = (np.roll(seam, 1, 0) + 2 * seam + np.roll(seam, -1, 0)) / 4
    sn = (np.roll(sn, 1, 0) + 2 * sn + np.roll(sn, -1, 0)) / 4
sn /= np.linalg.norm(sn, axis=1, keepdims=True)
# re-seat on the surface (smoothing pulls a closed curve inwards slightly)
surf = bvh([v3])
for i in range(M):
    q = surf.find_nearest(Vector(seam[i]), 0.02)
    if q[0] is not None:
        seam[i] = np.array(q[0])
        sn[i] = np.array(q[1])
centre = seam + sn * (SINK * R)
# where the cushion is pressed against a neighbour the cord is pressed in too:
# keep it 0.3 mm clear of the neighbour (and of the back cushion)
press = 0
for i in range(M):
    for tree, d_ in ((left, Vector((-1, 0, 0))), (right, Vector((1, 0, 0))), (back, Vector((0, 0, 1)))):
        hit = tree.ray_cast(Vector(centre[i]) - d_ * 0.01, d_, 0.05)
        if hit[0] is None:
            continue
        gap = (hit[0] - Vector(centre[i])).dot(d_)
        if gap < R + 0.0003:
            centre[i] -= np.array(d_) * (R + 0.0003 - gap)
            press += 1
report["welt_points_pressed_in"] = press
# resample the closed centre line every ~2 mm (Catmull-Rom style via dense linear + smoothing)
closed = np.vstack([centre, centre[:1]])
seglen = np.linalg.norm(np.diff(closed, axis=0), axis=1)
cum = np.concatenate([[0], np.cumsum(seglen)])
L = cum[-1]
K = int(L / 0.002)
ss = np.linspace(0, L, K, endpoint=False)
C = np.stack([np.interp(ss, cum, closed[:, k]) for k in range(3)], 1)
Nn = np.stack([np.interp(ss, cum, np.vstack([sn, sn[:1]])[:, k]) for k in range(3)], 1)
for _ in range(6):
    C = (np.roll(C, 1, 0) + 2 * C + np.roll(C, -1, 0)) / 4
Tg = np.roll(C, -1, 0) - np.roll(C, 1, 0)
Tg /= np.linalg.norm(Tg, axis=1, keepdims=True)
Nn = Nn - (Nn * Tg).sum(1, keepdims=True) * Tg
Nn /= np.linalg.norm(Nn, axis=1, keepdims=True)
Bn = np.cross(Tg, Nn)
S = 8
ang = np.linspace(0, 2 * math.pi, S, endpoint=False)
wv = (C[:, None, :] + R * (np.cos(ang)[None, :, None] * Nn[:, None, :] + np.sin(ang)[None, :, None] * Bn[:, None, :])).reshape(-1, 3)
wf = []
for k in range(K):
    for a in range(S):
        wf.append((k * S + a, k * S + (a + 1) % S, ((k + 1) % K) * S + (a + 1) % S, ((k + 1) % K) * S + a))
wme = bpy.data.meshes.new("welt_seat_cushion_2_1.v3")
wme.from_pydata(wv.tolist(), [], wf)
wme.validate()
wuv = wme.uv_layers.new(name="UVMap")
luv = []
for k in range(K):
    for a in range(S):
        u0, u1 = ss[k] / TILE, (ss[k] + L / K) / TILE
        v0, v1 = a * (2 * math.pi * R / S) / TILE, (a + 1) * (2 * math.pi * R / S) / TILE
        luv += [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]
wuv.data.foreach_set("uv", np.array(luv).ravel())
wme.shade_smooth()
welt = bpy.data.objects.new("welt_seat_cushion_2_1.v3", wme)
v3.users_collection[0].objects.link(welt)
report["welt"] = {"length_m": round(L, 3), "radius_mm": R * 1000, "segments": K,
                  "max_bend_deg_per_2mm": round(float(np.degrees(np.arccos(np.clip((Tg * np.roll(Tg, -1, 0)).sum(1), -1, 1))).max()), 2)}

# ------------------------------------------------------------------ UVs of the cushion
loops_v = np.empty(len(me.loops), dtype=np.int64)
me.loops.foreach_get("vertex_index", loops_v)
poly_start = np.empty(len(me.polygons), dtype=np.int64)
poly_tot = np.empty(len(me.polygons), dtype=np.int64)
me.polygons.foreach_get("loop_start", poly_start)
me.polygons.foreach_get("loop_total", poly_tot)
allco = co2
# per grid vertex: top -> (x, y) scaled by surface distance from the centre / plan radius
uv_top = np.zeros((M, NI, 2))
for i in range(M):
    m_ = G2[i]
    seg = np.linalg.norm(np.diff(m_, axis=0), axis=1)
    s_from_top = np.concatenate([np.cumsum(seg[::-1])[::-1], [0]])        # distance to the last row
    top_c = allco[-1]
    s_from_top = s_from_top + np.linalg.norm(m_[-1] - top_c)               # + to the pole
    r = np.linalg.norm(m_[:, :2] - top_c[:2], axis=1)
    f = np.where(r > 1e-6, s_from_top / np.maximum(r, 1e-6), 1.0)
    uv_top[i] = (m_[:, :2] - top_c[:2]) * f[:, None] / TILE
# walls: perimeter at each row x distance along the meridian from the seam (downwards)
# u is constant along each meridian (no shear of the weave between rows): the
# perimeter position of that meridian at mid wall height
uv_wall = np.zeros((M, NI, 2))
jm = np.argmin(np.abs(G2[..., 2] - (Z0 + 0.08)) + np.where(np.arange(NI)[None, :] < JS[:, None], 0, 9), axis=1)
mid = G2[np.arange(M), jm]
seg = np.linalg.norm(np.roll(mid, -1, 0) - mid, axis=1)
u_mer = np.concatenate([[0], np.cumsum(seg)[:-1]]) / TILE
uv_wall[..., 0] = u_mer[:, None]
ring_len = np.full(NI, seg.sum() / TILE)
for i in range(M):
    m_ = G2[i]
    seg = np.linalg.norm(np.diff(m_, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    uv_wall[i, :, 1] = (s - s[JS[i]]) / TILE
uvl = me.uv_layers.new(name="UVMap")
luv = np.zeros((len(me.loops), 2))
for f in range(len(me.polygons)):
    ls = range(poly_start[f], poly_start[f] + poly_tot[f])
    vids = [loops_v[l] for l in ls]
    grid = [v for v in vids if v < M * NI]
    ii = [v // NI for v in grid]
    jj = [v % NI for v in grid]
    zc = allco[vids, 2].mean()
    top_face = all(is_top[a, b] for a, b in zip(ii, jj)) or (vids and max(vids) == M * NI + 1)
    bottom_face = zc < Z0 + need + 0.004
    wrap = (max(ii) - min(ii)) > M / 2 if ii else False
    for l, v in zip(ls, vids):
        if v == M * NI + 1:                     # top pole
            luv[l] = (0.0, 0.0)
        elif v == M * NI:                       # bottom pole
            luv[l] = allco[v, :2] / TILE
        elif top_face:
            a, b = v // NI, v % NI
            luv[l] = uv_top[a, b]
        elif bottom_face:
            luv[l] = allco[v, :2] / TILE
        else:
            a, b = v // NI, v % NI
            u_, w_ = uv_wall[a, b]
            if wrap and a < M / 2:
                u_ += ring_len[b]
            luv[l] = (u_, w_)
uvl.data.foreach_set("uv", luv.ravel())

# texel check: UV length per metre along edges of the faces (top / walls)
def tiles_per_m(mask_fn):
    r = []
    for f in range(0, len(me.polygons), 7):
        ls = list(range(poly_start[f], poly_start[f] + poly_tot[f]))
        vids = [loops_v[l] for l in ls]
        if not mask_fn(vids):
            continue
        for a, b in zip(ls, ls[1:] + ls[:1]):
            l3 = np.linalg.norm(allco[loops_v[a]] - allco[loops_v[b]])
            if l3 > 1e-4:
                r.append(np.linalg.norm(luv[a] - luv[b]) / l3)
    r = np.array(r)
    return {"median": round(float(np.median(r)), 3), "p5": round(float(np.percentile(r, 5)), 3), "p95": round(float(np.percentile(r, 95)), 3)}


def grid_mask(cond):
    return lambda vids: all(v < M * NI and cond(v // NI, v % NI) for v in vids)


report["uv_tiles_per_metre (expected 3.690)"] = {
    "top": tiles_per_m(grid_mask(lambda a, b: is_top[a, b])),
    "walls": tiles_per_m(grid_mask(lambda a, b: (not is_top[a, b]) and G2[a, b, 2] > Z0 + 0.02)),
    "welt_along": round(float((L / TILE) / L), 3)}

# ------------------------------------------------------------------ material
linen = bpy.data.materials["Linen v2 (Forma)"]
me.materials.clear()
me.materials.append(linen)
wme.materials.append(linen)
for n in ("custom_normal", "sharp_edge", "sharp_face"):
    if n in me.attributes:
        me.attributes.remove(me.attributes[n])
me.shade_smooth()

# ------------------------------------------------------------------ checks
def overlap(a_objs, b_objs):
    return len(bvh(a_objs).overlap(bvh(b_objs)))


checks = {}
for name in ["base_1", "seat_cushion_1.v1_1", "welt_seat_cushion_1_1.v1_1", "chaise_cushion.v1_1",
             "welt_chaise_cushion_1.v1_1", "back_cushion_2.v1_1", "welt_back_cushion_2_1.v1_1", "back_panel",
             "arm_left", "arm_right"]:
    t = bvh([obj[name]])
    dmin = min((t.find_nearest(Vector(p), 0.1)[3] for p in co2[::17] if t.find_nearest(Vector(p), 0.1)[0] is not None), default=None)
    checks[name] = {"overlap_cushion": overlap([v3], [obj[name]]), "overlap_welt": overlap([welt], [obj[name]]),
                    "min_dist_mm": round(dmin * 1000, 2) if dmin is not None else ">100"}
checks["welt x own cushion"] = overlap([welt], [v3])
report["contacts"] = checks


def joint_gap(xs):
    """Gap (mm) to the neighbour at the front face, heights 10..95 %: openings show here."""
    out = []
    tree = left if xs < 0 else right
    s = -1 if xs < 0 else 1
    for y in (lo[1] + 0.003, lo[1] + 0.01, lo[1] + 0.03):
        row = []
        for f in (0.1, 0.3, 0.5, 0.7, 0.85, 0.95):
            z = Z0 + need + f * 0.158
            h_own = surf_after.ray_cast(Vector((cen[0], y, z)), Vector((s, 0, 0)), 1.0)
            h_nb = tree.ray_cast(Vector((cen[0] + s * 0.38, y, z)), Vector((s, 0, 0)), 0.1)
            row.append(round((h_nb[0].x - h_own[0].x) * s * 1000, 1) if h_own[0] is not None and h_nb[0] is not None else None)
        out.append({"y_from_front_mm": round((y - lo[1]) * 1000), "gap_mm_at_10_30_50_70_85_95pct": row})
    return out


surf_after = bvh([v3])
report["joint_gaps"] = {"left (seat 1)": joint_gap(-1), "right (chaise)": joint_gap(1)}
c3 = co2
report["size_cm"] = [round(float(x) * 100, 2) for x in (c3.max(0) - c3.min(0))]
for k, v in report.items():
    say(k, v)

bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / "seat_v3_fit_check.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
say("saved", TARGET.name)
if "--no-render" in args:
    raise SystemExit(0)

# ------------------------------------------------------------------ renders (soft light, not saved)
dst = OUT / "renders" / "seat_v3_fit"
dst.mkdir(parents=True, exist_ok=True)
k_e, f_e, w_s, expo = [float(x) for x in arg("--light", "1000,450,0.30,-1.0").split(",")]
key, fill = obj["Lighting v2 - key"], obj["Lighting v2 - fill"]
key.data.energy, fill.data.energy = k_e, f_e
next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND").inputs[1].default_value = w_s
scene.view_settings.exposure = expo
cd = bpy.data.cameras.new("Seat v3 - close-up")
cd.lens = 45
cam = bpy.data.objects.new("Seat v3 - close-up", cd)
scene.collection.objects.link(cam)
cam.location = (-0.66, -0.80, 0.80)
cam.rotation_euler = (Vector((-0.18, 0.04, 0.38)) - Vector(cam.location)).to_track_quat("-Z", "Y").to_euler()
scene.render.resolution_percentage = int(arg("--res", 100))
scene.cycles.samples = int(arg("--samples", 128))
for tag, camobj in (("overall", obj["Compare - full sofa"]), ("closeup", cam)):
    scene.camera = camobj
    bpy.context.view_layer.update()
    scene.render.filepath = str(dst / f"{tag}.png")
    bpy.ops.render.render(write_still=True)
    say("rendered", scene.render.filepath)
say("FORMA_SEAT_V3_FIT_OK (render setup not saved)")
