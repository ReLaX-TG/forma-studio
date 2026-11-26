"""Forma Studio - Forma One: ONE new seat cushion (left seat, by the arm), test copy.

Opens forma_one_baseline.blend (never written) and saves forma_one_seat_v1.blend.
Builds a new mesh for seat_cushion_1 with the method approved on Forma Corner
(seats v4): a plan outline with its own fillets, walls up to a seam, a soft
crown that falls off towards the seam, rolled seam and bottom edges, belly
only on the free (front) face, a thin welt sunk into the seam, contacts
fitted to the deck, the arm, the neighbour and the back cushion.
The old seat_cushion_1 and its welt stay in the file, hidden. Nothing else
in the scene changes (same cameras, light, Linen v2 material, exposure).

Adapted to Forma One (not copied from the Corner):
  * the Forma One slot and footprint: x -0.709 .. -0.0005, back 0.158, the
    front of the belly at the current front (-0.452): width, depth and
    height stay as the current cushion;
  * a taller, plumper cushion (19 cm boxing, the Corner has 15.8 cm): seam at
    190 mm in front, 178 mm at the back (the Forma One seat pitch, the back
    is lower), crown 27 mm, so the peak stays at the current height;
  * fuller front: belly 12 mm + plan convexity 6 mm (Corner 7 + 4), softer
    seam roll 12 mm (Corner 9 mm), bottom roll 13 mm / 6 mm where pressed;
  * the Forma One plan corners: 50 mm at the arm, 22 mm at the centre seam,
    18 mm at the back;
  * welt radius 1.9 mm (current Forma One 2.6 mm), 65 % sunk, as the Corner.

  --samples N --res PCT --no-render
"""
import json
import math
import sys
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_one"
SRC = OUT / "forma_one_baseline.blend"
TARGET = OUT / "forma_one_seat_v1.blend"
RENDERS = OUT / "renders" / "seat_v1"
TILE = 0.271
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ shape (Forma One)
SEAM_FRONT, SEAM_BACK = 0.193, 0.181
CROWN, TOP_P, FALL = 0.028, 3.5, 0.29
SEAM_SOFT, BOTTOM_R_FREE, BOTTOM_R_PRESSED = 0.012, 0.013, 0.006
BELLY, CONV = 0.012, 0.006
WELT_R, WELT_SINK = 0.0019, 0.35
RING_STEP = 0.004

Z0 = 0.2603                       # deck top 260.0 + 0.3 mm
ARM_L = -0.709                    # arm inner face -0.710 + 1 mm
J = -0.0005                       # centre joint (the old right seat starts at +0.001)
FRONT_LINE = -0.452               # front of the current cushion's belly
E = BELLY + CONV
BACK = 0.158
CORNERS = [(ARM_L, FRONT_LINE + E, 0.050), (J, FRONT_LINE + E, 0.022), (J, BACK, 0.018), (ARM_L, BACK, 0.018)]
Y_FRONT, Y_BACK = FRONT_LINE + E, BACK


def seam_h(y):
    t = np.clip((y - Y_FRONT) / (Y_BACK - Y_FRONT), 0, 1)
    return SEAM_FRONT + (SEAM_BACK - SEAM_FRONT) * t


def free_weight(nx, ny):
    return smoothstep(0.3, 0.9, -ny)          # only the front is free


# ------------------------------------------------------------------ outline
def outline():
    P = [np.array(c[:2], float) for c in CORNERS]
    R = [c[2] for c in CORNERS]
    n = len(P)
    arcs, tans = [], []
    for i in range(n):
        a = P[i] - P[i - 1]
        a /= np.linalg.norm(a)
        b = P[(i + 1) % n] - P[i]
        b /= np.linalg.norm(b)
        phi = math.atan2(a[0] * b[1] - a[1] * b[0], a @ b)
        t = R[i] * math.tan(abs(phi) / 2)
        T1, T2 = P[i] - a * t, P[i] + b * t
        left = np.array([-a[1], a[0]])
        cc = T1 + left * R[i] * np.sign(phi)
        a1 = math.atan2(*(T1 - cc)[::-1])
        k = max(2, int(abs(phi) * R[i] / 0.001))
        arcs.append([cc + R[i] * np.array([math.cos(a1 + phi * s / k), math.sin(a1 + phi * s / k)]) for s in range(k + 1)])
        tans.append((T1, T2))
    pts = []
    for i in range(n):
        pts += arcs[i]
        T2, T1n = tans[i][1], tans[(i + 1) % n][0]
        L = np.linalg.norm(T1n - T2)
        k = max(2, int(L / 0.001))
        d = (T1n - T2) / L
        out = np.array([d[1], -d[0]])
        for s in range(1, k):
            tt = s / k
            bulge = CONV * (1 - (2 * tt - 1) ** 2) if i == 0 else 0.0     # edge 0: the front
            pts.append(T2 + d * L * tt + out * bulge)
    pts = np.array(pts)
    seg = np.linalg.norm(np.diff(pts, axis=0, append=pts[:1]), axis=1)
    pts, seg = pts[seg > 1e-6], seg[seg > 1e-6]
    cum = np.concatenate([[0], np.cumsum(seg)])
    M = int(cum[-1] / RING_STEP)
    s = np.linspace(0, cum[-1], M, endpoint=False)
    closed = np.vstack([pts, pts[:1]])
    O = np.stack([np.interp(s, cum, closed[:, 0]), np.interp(s, cum, closed[:, 1])], 1)
    T = np.roll(O, -1, 0) - np.roll(O, 1, 0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    return O, np.stack([T[:, 1], -T[:, 0]], 1), pts, cum[-1]


# ------------------------------------------------------------------ open
bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
linen = bpy.data.materials["Linen v2 (Forma)"]
OLD = ["seat_cushion_1", "welt_seat_cushion_1_1"]
for n in OLD:
    obj[n].hide_render = obj[n].hide_viewport = True
col = bpy.data.collections.new("Seat cushion v1 (test, left seat)")
next(c for c in bpy.data.collections if c.name.startswith("Forma One")).children.link(col)
report = {"source": SRC.name, "shape": {"seam_front_mm": SEAM_FRONT * 1000, "seam_back_mm": SEAM_BACK * 1000,
                                        "crown_mm": CROWN * 1000, "fall_m_across_and_front_back": [0.26, 0.27], "top_p": TOP_P,
                                        "seam_roll_mm": SEAM_SOFT * 1000, "belly_front_mm": BELLY * 1000,
                                        "plan_convexity_front_mm": CONV * 1000, "welt_radius_mm": WELT_R * 1000,
                                        "plan_corners_mm": {"front_arm": 50, "front_centre": 22, "back": 18}}}


def bvh(objs):
    bm = bmesh.new()
    for o in objs:
        t = bmesh.new()
        t.from_mesh(o.data)
        t.transform(o.matrix_world)
        m = bpy.data.meshes.new("_t")
        t.to_mesh(m)
        t.free()
        bm.from_mesh(m)
        bpy.data.meshes.remove(m)
    tr = BVHTree.FromBMesh(bm)
    bm.free()
    return tr


def smooth_grid(F, passes):
    F = F.copy()
    for _ in range(passes):
        F = (np.roll(F, 1, 0) + F + np.roll(F, -1, 0)) / 3
        F[:, 1:-1] = (F[:, :-2] + F[:, 1:-1] + F[:, 2:]) / 3
    return F


# ------------------------------------------------------------------ build
O, Nrm, dense, per = outline()
M = len(O)
C = O.mean(0)
ang = np.unwrap(np.arctan2(O[:, 1] - C[1], O[:, 0] - C[0]))
assert np.all(np.diff(ang) > 0), "outline not star-shaped from its centre"
# no belly on the side-facing part of the front corners (they stay inside the
# slot); cut BEFORE the smoothing along the outline, so the corner wall stays calm
free = free_weight(Nrm[:, 0], Nrm[:, 1]) * (1 - smoothstep(0.35, 0.75, np.abs(Nrm[:, 0])))
k_ = np.exp(-0.5 * (np.arange(-30, 31) * RING_STEP / 0.025) ** 2)
free = np.convolve(np.concatenate([free[-30:], free, free[:30]]), k_ / k_.sum(), mode="valid")
kd = KDTree(len(dense))
for i, p in enumerate(dense):
    kd.insert((p[0], p[1], 0.0), i)
kd.balance()


FALL_X, FALL_Y = 0.26, 0.27


def top_z(x, y):
    # Separable fall-off (distance to the side lines x distance to the front /
    # back lines): no ridge along the diagonals, unlike a distance-to-outline
    # field, whose medial axis showed as creases from the corners on this
    # deeper, plumper cushion.
    dx = min(x - ARM_L, J - x)
    dy = min(y - Y_FRONT, Y_BACK - y)
    fx = 1 - (1 - min(max(dx, 0) / FALL_X, 1.0)) ** TOP_P
    fy = 1 - (1 - min(max(dy, 0) / FALL_Y, 1.0)) ** TOP_P
    return seam_h(y) + CROWN * fx * fy


N = int(np.clip(np.linalg.norm(O - C, axis=1).max() / 0.0028 + 120, 260, 420))
G = np.zeros((M, N, 3))
JS = np.zeros(M)
JB = np.zeros(M, dtype=int)
for i in range(M):
    o, nn, f = O[i], Nrm[i], free[i]
    H = float(seam_h(o[1]))
    Rm = np.linalg.norm(o - C)
    u = (o - C) / Rm
    pts = [(*(C + u * r), 0.0) for r in np.linspace(0, Rm, 200)]
    for z in np.linspace(0, H, 160)[1:]:
        tau = z / H
        b = BELLY * f * np.sin(math.pi * np.clip((tau - 0.02) / 0.93, 0, 1)) ** 1.4
        pts.append((*(o + nn * b), z))
    for r in np.linspace(Rm, 0, 240)[1:]:
        p = C + u * r
        pts.append((p[0], p[1], top_z(*p)))
    p = np.array(pts)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    uu = np.linspace(0, d[-1], 2400)
    q = np.stack([np.interp(uu, d, p[:, c]) for c in range(3)], 1)
    du = uu[1] - uu[0]
    out = q.copy()
    rb = BOTTOM_R_PRESSED + (BOTTOM_R_FREE - BOTTOM_R_PRESSED) * f
    corners = [(np.argmin(np.linalg.norm(q - np.array([*o, 0.0]), axis=1)), rb * 0.55),
               (np.argmin(np.linalg.norm(q - np.array([*o, H]), axis=1)), SEAM_SOFT * 0.55)]
    for ci, sig in corners:
        kk = int(4 * sig / du)
        ker = np.exp(-0.5 * (np.arange(-kk, kk + 1) * du / sig) ** 2)
        ker /= ker.sum()
        sm = np.stack([np.convolve(np.pad(q[:, c], kk, mode="edge"), ker, mode="valid") for c in range(3)], 1)
        w = np.exp(-0.5 * ((uu - uu[ci]) / (3 * sig)) ** 2)[:, None]
        out = out * (1 - w) + sm * w
    out[:, 2] = np.maximum(out[:, 2], 0.0)
    d2 = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
    s_res = np.linspace(0, d2[-1], N)
    G[i] = np.stack([np.interp(s_res, d2, out[:, c]) for c in range(3)], 1)
    JS[i] = d2[corners[1][0]] / d2[-1] * (N - 1)
    JB[i] = int(round(d2[corners[0][0]] / d2[-1] * (N - 1)))
G[..., 2] += Z0
JS = np.round(JS).astype(int)
say(f"grid {M} x {N}, perimeter {per:.3f} m")

NI = N - 2
verts = np.vstack([G[:, 1:-1].reshape(-1, 3), G[0, 0], G[0, -1]])
idx = lambda i, j: (i % M) * NI + j  # noqa: E731
faces = [(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)) for i in range(M) for j in range(NI - 1)]
bp, tp = M * NI, M * NI + 1
faces += [(bp, idx(i + 1, 0), idx(i, 0)) for i in range(M)]
faces += [(tp, idx(i, NI - 1), idx(i + 1, NI - 1)) for i in range(M)]
me = bpy.data.meshes.new("seat_cushion_1.v1")
me.from_pydata(verts.tolist(), [], faces)
me.validate()
bm_ = bmesh.new()
bm_.from_mesh(me)
bmesh.ops.recalc_face_normals(bm_, faces=bm_.faces[:])
bm_.to_mesh(me)
bm_.free()
me.shade_smooth()
seat = bpy.data.objects.new("seat_cushion_1.v1", me)
col.objects.link(seat)


def set_grid():
    v = np.vstack([G[:, 1:-1].reshape(-1, 3), G[0, 0], G[0, -1]])
    seat.data.vertices.foreach_set("co", v.ravel())
    seat.data.update()


# ------------------------------------------------------------------ contacts
gz = (G[..., 2] - Z0) / SEAM_FRONT
D = np.zeros_like(G)
deck = bvh([obj["deck"]])
dzb = np.zeros((M, N))
for i in range(M):
    last = 0.0
    for j in range(0, JB[i] + 1):
        p = G[i, j]
        h = deck.ray_cast(Vector((p[0], p[1], p[2] + 0.01)), Vector((0, 0, -1)), 0.05)
        if h[0] is not None and h[1].z > 0.995 and Z0 - 0.0035 < h[0].z < Z0 + 0.001:
            last = (h[0].z + 0.0003) - p[2]
        dzb[i, j] = last
    dzb[i, JB[i] + 1:] = last * (1 - smoothstep(0.0, 0.5, gz[i, JB[i] + 1:]))
D[..., 2] += dzb
# back cushion: in the hidden rear band, the top stays clear of the back
# cushion's belly (0.6 mm) and never above the current seat surface there
back = bvh([obj["back_cushion_1"], obj["welt_back_cushion_1_1"]])
old_top = bvh([obj[n] for n in OLD])
yb = min((obj["back_cushion_1"].matrix_world @ Vector(c))[1] for c in obj["back_cushion_1"].bound_box)
dz = np.zeros((M, N))
for i in range(M):
    for j in range(N):
        p = G[i, j] + D[i, j]
        if p[1] < yb - 0.01 or gz[i, j] < 0.6:
            continue
        h = back.ray_cast(Vector((p[0], p[1], p[2] - 0.02)), Vector((0, 0, 1)), 0.08)
        ho = old_top.ray_cast(Vector((p[0], p[1], 1.0)), Vector((0, 0, -1)), 1.0)
        # only the current seat's TOP counts (a ray past its rear roll would hit its bottom)
        if ho[0] is None or ho[1].z < 0.5:
            continue
        target = ho[0].z if h[0] is None else min(h[0].z - 0.0006, ho[0].z)
        target = float(np.clip(target, p[2] - 0.015, p[2] + 0.008))
        # under the back cushion: brought to a 0.6 mm contact (up or down);
        # in front of it: only lowered where the current top is lower
        if h[0] is not None or target < p[2]:
            dz[i, j] = (target - p[2]) * smoothstep(yb - 0.01, yb + 0.02, p[1]) * smoothstep(0.6, 0.85, gz[i, j])
D[..., 2] += smooth_grid(dz[..., None], 3)[..., 0]
G = G + D
set_grid()
report["fit"] = {"deck_max_adjust_mm": round(float(np.abs(dzb).max()) * 1000, 2),
                 "rear_band_lowered_max_mm": round(float(-dz.min()) * 1000, 2), "back_cushion_front_y": round(yb, 4)}


def aabb(o, pad):
    c = np.array([o.matrix_world @ Vector(v) for v in o.bound_box])
    return c.min(0) - pad, c.max(0) + pad


def push_out(tree, box, min_gap, only_up=False):
    global G
    lo_, hi_ = box
    P = G.reshape(-1, 3)
    moved = 0
    for k in np.nonzero(np.all((P > lo_) & (P < hi_), axis=1))[0]:
        q = tree.find_nearest(Vector(P[k]), 0.02)
        if q[0] is None:
            continue
        nrm = q[1]
        if only_up and nrm.z < 0.7:
            continue
        signed = (Vector(P[k]) - q[0]).dot(nrm)
        if signed < min_gap:
            if only_up:
                P[k][2] += (min_gap - signed) / max(nrm.z, 0.7)
            else:
                P[k] += np.array(nrm) * (min_gap - signed)
            moved += 1
    G = P.reshape(G.shape)
    return moved


enforce = []
for _ in range(3):
    cnt = push_out(bvh([obj["deck"]]), (np.array([-2, -2, Z0 - 0.02]), np.array([2, 2, Z0 + 0.004])), 0.0003, only_up=True)
    cnt += push_out(bvh([obj["arm_left"]]), aabb(obj["arm_left"], 0.004), 0.0008)
    lo_b, hi_b = aabb(obj["back_cushion_1"], 0.004)
    lo_b[2] = max(lo_b[2], Z0 + 0.5 * SEAM_FRONT)
    cnt += push_out(bvh([obj["back_cushion_1"], obj["welt_back_cushion_1_1"]]), (lo_b, hi_b), 0.0006)
    cnt += push_out(bvh([obj["seat_cushion_2"], obj["welt_seat_cushion_2_1"]]), aabb(obj["seat_cushion_2"], 0.004), 0.0008)
    set_grid()
    enforce.append(cnt)
report["clearance_points_moved_per_pass"] = enforce
say("clearance passes", enforce)

# ------------------------------------------------------------------ welt (Corner method)
vn = np.empty(len(me.vertices) * 3)
me.vertex_normals.foreach_get("vector", vn)
VN = vn.reshape(-1, 3)[:M * NI].reshape(M, NI, 3)
seam = G[np.arange(M), JS].copy()
sn = VN[np.arange(M), np.clip(JS - 1, 0, NI - 1)].copy()
for _ in range(25):
    seam = (np.roll(seam, 1, 0) + 2 * seam + np.roll(seam, -1, 0)) / 4
    sn = (np.roll(sn, 1, 0) + 2 * sn + np.roll(sn, -1, 0)) / 4
sn /= np.linalg.norm(sn, axis=1, keepdims=True)
surf = bvh([seat])
for i in range(M):
    q = surf.find_nearest(Vector(seam[i]), 0.02)
    if q[0] is not None:
        seam[i], sn[i] = np.array(q[0]), np.array(q[1])
centre0 = seam + sn * (WELT_SINK * WELT_R)
centre = centre0.copy()
press = bvh([obj["seat_cushion_2"], obj["welt_seat_cushion_2_1"], obj["back_cushion_1"], obj["welt_back_cushion_1_1"], obj["arm_left"]])
pressed = set()
for _ in range(4):
    push = np.zeros_like(centre)
    for i in range(M):
        q = press.find_nearest(Vector(centre[i]), 0.01)
        if q[0] is None:
            continue
        signed = (Vector(centre[i]) - q[0]).dot(q[1])
        if signed < WELT_R + 0.0003:
            push[i] = np.array(q[1]) * (WELT_R + 0.0003 - signed)
            pressed.add(i)
    ps_ = push.copy()
    for _ in range(4):
        ps_ = (np.roll(ps_, 1, 0) + 2 * ps_ + np.roll(ps_, -1, 0)) / 4
    big = np.linalg.norm(push, axis=1) > np.linalg.norm(ps_, axis=1)
    centre += np.where(big[:, None], push, ps_)
    disp = centre - centre0
    nd = np.linalg.norm(disp, axis=1, keepdims=True)
    centre = centre0 + disp * np.minimum(1.0, 0.0025 / np.maximum(nd, 1e-9))
disp = centre - centre0
for _ in range(12):
    disp = (np.roll(disp, 1, 0) + 2 * disp + np.roll(disp, -1, 0)) / 4
need = centre - centre0
take = np.linalg.norm(need, axis=1) > np.linalg.norm(disp, axis=1)
centre = centre0 + np.where(take[:, None], need, disp)
closed = np.vstack([centre, centre[:1]])
cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(closed, axis=0), axis=1))])
L = cum[-1]
K = int(L / 0.002)
ss = np.linspace(0, L, K, endpoint=False)
Cc = np.stack([np.interp(ss, cum, closed[:, k]) for k in range(3)], 1)
Nn = np.stack([np.interp(ss, cum, np.vstack([sn, sn[:1]])[:, k]) for k in range(3)], 1)
for _ in range(6):
    Cc = (np.roll(Cc, 1, 0) + 2 * Cc + np.roll(Cc, -1, 0)) / 4
Tg = np.roll(Cc, -1, 0) - np.roll(Cc, 1, 0)
Tg /= np.linalg.norm(Tg, axis=1, keepdims=True)
Nn = Nn - (Nn * Tg).sum(1, keepdims=True) * Tg
Nn /= np.linalg.norm(Nn, axis=1, keepdims=True)
Bn = np.cross(Tg, Nn)
S = 8
a = np.linspace(0, 2 * math.pi, S, endpoint=False)
wv = (Cc[:, None, :] + WELT_R * (np.cos(a)[None, :, None] * Nn[:, None, :] + np.sin(a)[None, :, None] * Bn[:, None, :])).reshape(-1, 3)
wf = [(k * S + s, k * S + (s + 1) % S, ((k + 1) % K) * S + (s + 1) % S, ((k + 1) % K) * S + s) for k in range(K) for s in range(S)]
wme = bpy.data.meshes.new("welt_seat_cushion_1.v1")
wme.from_pydata(wv.tolist(), [], wf)
wme.validate()
luv = []
for k in range(K):
    for s in range(S):
        u0, u1 = ss[k] / TILE, (ss[k] + L / K) / TILE
        v0, v1 = s * (2 * math.pi * WELT_R / S) / TILE, (s + 1) * (2 * math.pi * WELT_R / S) / TILE
        luv += [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]
wme.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(luv).ravel())
wme.shade_smooth()
wme.materials.append(linen)
welt = bpy.data.objects.new("welt_seat_cushion_1.v1", wme)
col.objects.link(welt)
report["welt"] = {"length_m": round(float(L), 3), "pressed_points": len(pressed)}

# ------------------------------------------------------------------ UVs (linen tiles, as the Corner)
top_c = G[0, -1]
uv_top = np.zeros((M, N, 2))
for i in range(M):
    m_ = G[i]
    seg = np.linalg.norm(np.diff(m_, axis=0), axis=1)
    s_top = np.concatenate([np.cumsum(seg[::-1])[::-1], [0]])
    r = np.linalg.norm(m_[:, :2] - top_c[:2], axis=1)
    f = np.where(r > 1e-6, s_top / np.maximum(r, 1e-6), 1.0)
    uv_top[i] = (m_[:, :2] - top_c[:2]) * f[:, None] / TILE
jm = np.argmin(np.abs(G[..., 2] - (Z0 + 0.08)) + np.where(np.arange(N)[None, :] < JS[:, None], 0, 9), axis=1)
mid = G[np.arange(M), jm]
seg = np.linalg.norm(np.roll(mid, -1, 0) - mid, axis=1)
u_mer = np.concatenate([[0], np.cumsum(seg)[:-1]]) / TILE
per_t = seg.sum() / TILE
v_wall = np.zeros((M, N))
for i in range(M):
    s_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(G[i], axis=0), axis=1))])
    v_wall[i] = (s_ - s_[JS[i]]) / TILE
lv = np.empty(len(me.loops), dtype=np.int64)
me.loops.foreach_get("vertex_index", lv)
ps = np.empty(len(me.polygons), dtype=np.int64)
pt = np.empty(len(me.polygons), dtype=np.int64)
me.polygons.foreach_get("loop_start", ps)
me.polygons.foreach_get("loop_total", pt)
co = np.empty(len(me.vertices) * 3)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
luv = np.zeros((len(me.loops), 2))
for f in range(len(me.polygons)):
    ls = range(ps[f], ps[f] + pt[f])
    vids = [lv[l] for l in ls]
    grid = [(v // NI, v % NI + 1) for v in vids if v < M * NI]
    top_face = all(j > JS[i] for i, j in grid) or (M * NI + 1) in vids
    bottom_face = (M * NI) in vids or all(j <= JB[i] for i, j in grid)
    wrap = grid and (max(i for i, _ in grid) - min(i for i, _ in grid)) > M / 2
    for l, v in zip(ls, vids):
        if v == M * NI + 1:
            luv[l] = (0, 0)
        elif v == M * NI or bottom_face:
            luv[l] = co[v, :2] / TILE
        else:
            i, j = v // NI, v % NI + 1
            luv[l] = uv_top[i, j] if top_face else (u_mer[i] + (per_t if wrap and i < M / 2 else 0.0), v_wall[i, j])
me.uv_layers.new(name="UVMap").data.foreach_set("uv", luv.ravel())
me.materials.append(linen)

# ------------------------------------------------------------------ checks
def box(objs):
    c = np.array([o.matrix_world @ Vector(v) for o in objs for v in o.bound_box])
    return c.min(0), c.max(0)


ob_lo, ob_hi = box([obj["seat_cushion_1"], obj["welt_seat_cushion_1_1"]])
nb_lo, nb_hi = box([seat, welt])
report["size_vs_current_cm"] = {"current": [[round(x * 100, 2) for x in ob_lo], [round(x * 100, 2) for x in ob_hi]],
                                "new": [[round(x * 100, 2) for x in nb_lo], [round(x * 100, 2) for x in nb_hi]],
                                "difference_mm": [round(float(x) * 1000, 1) for x in np.concatenate([nb_lo - ob_lo, nb_hi - ob_hi])]}
Pf = G.reshape(-1, 3)
kx = int(np.argmax(Pf[:, 0]))
report["rightmost_point_m"] = [round(float(x), 4) for x in Pf[kx]]
report["welt_rightmost_point_m"] = [round(float(x), 4) for x in wv[int(np.argmax(wv[:, 0]))]]
others = ["deck", "back_frame", "arm_left", "welt_arm_left", "seat_cushion_2", "welt_seat_cushion_2_1",
          "back_cushion_1", "welt_back_cushion_1_1", "back_cushion_2", "welt_back_cushion_2_1"]
ts, tw = bvh([seat]), bvh([welt])
inter = {}
for n in others:
    t = bvh([obj[n]])
    for tag, tr in (("seat", ts), ("welt", tw)):
        c = len(tr.overlap(t))
        if c:
            inter[f"{tag} x {n}"] = c
report["intersections"] = inter or "none"


def profile_mm(x):
    """Top height (mm above the deck) along y at one x: front .. back."""
    out = {}
    for y in (-0.44, -0.40, -0.30, -0.15, 0.0, 0.10):
        h = ts.ray_cast(Vector((x, y, 1.0)), Vector((0, 0, -1)), 1.0)
        ho = old_top.ray_cast(Vector((x, y, 1.0)), Vector((0, 0, -1)), 1.0)
        out[f"y={y}"] = [round((h[0].z - 0.26) * 1000, 1) if h[0] else None, round((ho[0].z - 0.26) * 1000, 1) if ho[0] else None]
    return out


report["top_profile_new_vs_current_mm_above_deck (x = cushion middle)"] = profile_mm(-0.355)
gaps = []
for i in range(0, M, 3):
    for j in range(0, JB[i] - 4, 4):
        p = G[i, j]
        h = deck.ray_cast(Vector((p[0], p[1], p[2] + 0.01)), Vector((0, 0, -1)), 0.05)
        if h[0] is not None:
            gaps.append((p[2] - h[0].z) * 1000)
g = np.array(gaps)
report["deck_support"] = {"samples": len(g), "gap_mm_min": round(float(g.min()), 2), "gap_mm_max": round(float(g.max()), 2),
                          "share_within_0.5mm": f"{np.mean(g <= 0.5) * 100:.1f}%"}


def side_gap(tree_a, tree_b, x0, y, z):
    ha = tree_a.ray_cast(Vector((x0 - 0.1, y, z)), Vector((1, 0, 0)), 0.2)
    hb = tree_b.ray_cast(Vector((x0 + 0.1, y, z)), Vector((-1, 0, 0)), 0.2)
    return round((hb[0].x - ha[0].x) * 1000, 1) if ha[0] and hb[0] else None


t2 = bvh([obj["seat_cushion_2"]])
report["joint_to_right_seat_gap_mm (y, z above deck)"] = {
    f"{y},{z}": side_gap(ts, t2, 0.0, y, 0.26 + z) for y in (-0.42, -0.30, -0.10) for z in (0.03, 0.10, 0.17)}
tarm = bvh([obj["arm_left"]])
report["arm_gap_mm (y, z above deck)"] = {
    f"{y},{z}": side_gap(tarm, ts, -0.71, y, 0.26 + z) for y in (-0.40, -0.20, 0.05) for z in (0.03, 0.10, 0.17)}
report["mesh"] = {"seat_tris": sum(len(p.vertices) - 2 for p in me.polygons), "welt_tris": len(wf) * 2}
for k, v in report.items():
    say(k, v)

bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / "seat_v1_check.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
say("saved", TARGET.name)
if "--no-render" in args:
    raise SystemExit(0)

# ------------------------------------------------------------------ renders: same cameras, light, material
RENDERS.mkdir(parents=True, exist_ok=True)
scene.render.resolution_percentage = int(arg("--res", 100))
scene.cycles.samples = int(arg("--samples", 128))
for tag, cam in (("overall", "One - overall"), ("seat_closeup", "One - seat close-up"), ("seat_edge", "One - seat edge")):
    scene.camera = obj[cam]
    scene.render.filepath = str(RENDERS / f"{tag}.png")
    t = time.time()
    bpy.ops.render.render(write_still=True)
    say("rendered", tag, round(time.time() - t, 1), "s")

# before | after side by side (the before frames: renders/baseline, same settings)
def load(p):
    im = bpy.data.images.load(str(p), check_existing=False)
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)


sbs = RENDERS / "side_by_side"
sbs.mkdir(exist_ok=True)
for tag in ("overall", "seat_closeup", "seat_edge"):
    b_ = OUT / "renders" / "baseline" / f"{tag}.png"
    a_ = RENDERS / f"{tag}.png"
    if not b_.exists():
        continue
    A, B = load(b_), load(a_)
    if A.shape != B.shape:
        continue
    gap = np.ones((A.shape[0], 12, 4), dtype=np.float32)
    img = np.concatenate([A, gap, B], 1)
    h, w = img.shape[:2]
    im = bpy.data.images.new(f"{tag}_sbs", w, h, alpha=False)
    im.pixels.foreach_set(img.ravel())
    im.filepath_raw = str(sbs / f"{tag}__before_vs_after.png")
    im.file_format = "PNG"
    im.save()
    say("side by side", im.filepath_raw)
say("FORMA_ONE_SEAT_V1_OK")
