"""Forma Studio - Forma Corner: all seat cushions in the v3 character (v4 set).

Opens forma_corner_seat_v3_fit.blend (never written). Builds NEW meshes for
seat_cushion_1, seat_cushion_2 and the one-piece chaise cushion from the same
shape parameters as v3, so heights, thickness, crown, edge fall-off and welts
match. The v3 cushion and the v1.1 seats are kept in the file, hidden.

What is shared (absolute sizes, nothing is stretched with the cushion):
  wall height to the seam 158 mm, crown 28 mm, top fall-off over 0.31 m from
  the seam (1 - (1 - d/0.31)^4, d = distance to the seam outline), seam edge
  softness 9 mm, bottom roll 12 mm (6 mm where pressed), wall belly 7 mm and
  plan convexity 4 mm on FREE faces only, welt 1.8 mm radius, 65 % sunk.
What is per cushion: the plan outline. Each outline is a polygon with its own
fillet radii: free corners (the chaise front) 70 mm like v3; corners at joints
with a neighbour or an arm 10-25 mm, so neighbours meet without a notch.
Faces pressed against a neighbour, an arm or the back are flat and stand
0.5 mm from the joint plane; free faces (fronts, the chaise sides in front of
the seat / arm) carry the belly and the plan convexity.
The chaise keeps its one-piece "T" outline around the arm end (its own outline,
not a stretched seat).

Contacts (local, after the build): arms - walls filled towards the leaning arm
to 1 mm; back cushions - the hidden rear band brought to a 0.6 mm contact;
base - the bottom follows the base top at 0.3 mm everywhere; joints - at least
0.8 mm between neighbours. Welts are pressed in where a part presses on them.

Saves forma_corner_seats_v4.blend + seats_v4_check.json; renders 3 frames.
  --samples N --res PCT --light K,F,W,E --no-render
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
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SRC = OUT / "forma_corner_seat_v3_fit.blend"
TARGET = OUT / "forma_corner_seats_v4.blend"
TILE = 0.271
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ shared shape (from v3)
SEAM_H, CROWN, TOP_P, FALL = 0.158, 0.028, 4.0, 0.31
SEAM_SOFT, BOTTOM_R_FREE, BOTTOM_R_PRESSED = 0.009, 0.012, 0.006
BELLY, CONV = 0.007, 0.004
WELT_R, WELT_SINK = 0.0018, 0.35
RING_STEP = 0.004          # spacing of meridians along the outline (m)

# ------------------------------------------------------------------ slots
Z0 = 0.2703                # base_1 top 270.0 + 0.3 mm
FRONT, BACK = -0.12, 0.4970   # rear face clear of the back cushions' lower welts (they reach y 0.4985)
J1, J2, G = -0.40565, 0.40565, 0.0005
ARM_L, ARM_R = -1.2175, 1.2175       # arm inner faces at the bottom (1 mm off)
ARM_END = -0.2405                    # front face of the right arm (-0.240) - 0.5 mm
E = BELLY + CONV                     # free faces sit this far in, so the belly ends on the slot line
CH_FRONT, CH_RIGHT = -0.8, 1.287

CUSHIONS = {
    "seat_cushion_1": {
        "corners": [(ARM_L, FRONT + E, 0.025), (J1 - G, FRONT + E, 0.012), (J1 - G, BACK, 0.020), (ARM_L, BACK, 0.020)],
        "conv_edges": [0], "centre": None, "arm": "arm_left", "back": "back_cushion_1.v1_1",
        "back_welt": "welt_back_cushion_1_1.v1_1"},
    "seat_cushion_2": {
        "corners": [(J1 + G, FRONT + E, 0.012), (J2 - G, FRONT + E, 0.012), (J2 - G, BACK, 0.020), (J1 + G, BACK, 0.020)],
        "conv_edges": [0], "centre": None, "arm": None, "back": "back_cushion_2.v1_1",
        "back_welt": "welt_back_cushion_2_1.v1_1"},
    "chaise_cushion": {
        "corners": [(J2 + G, CH_FRONT + E, 0.070), (CH_RIGHT - E, CH_FRONT + E, 0.070), (CH_RIGHT - E, ARM_END, 0.010),
                    (ARM_R, ARM_END, 0.008), (ARM_R, BACK, 0.020), (J2 + G, BACK, 0.020)],
        "conv_edges": [0, 1], "centre": (0.85, -0.32), "arm": "arm_right", "back": "back_cushion_3.v1_1",
        "back_welt": "welt_back_cushion_3_1.v1_1"},
}


def free_weight(name, x, y, nx, ny):
    """1 on free faces, 0 on faces pressed against a neighbour / arm / back."""
    front = smoothstep(0.3, 0.9, -ny)
    if name != "chaise_cushion":
        return front
    left_free = smoothstep(0.3, 0.9, -nx) * smoothstep(-0.10, -0.16, y)      # in front of seat 2
    right_free = smoothstep(0.3, 0.9, nx) * smoothstep(-0.25, -0.27, y)      # in front of the arm end
    return np.maximum.reduce([front, left_free, right_free])


# ------------------------------------------------------------------ outline
def outline(spec):
    P = [np.array(c[:2], float) for c in spec["corners"]]
    R = [c[2] for c in spec["corners"]]
    n = len(P)
    pts = []          # dense (x, y) at ~1 mm
    for i in range(n):
        a = P[i] - P[i - 1]
        a /= np.linalg.norm(a)
        b = P[(i + 1) % n] - P[i]
        b /= np.linalg.norm(b)
        phi = math.atan2(a[0] * b[1] - a[1] * b[0], a @ b)        # + left turn (convex, CCW)
        t = R[i] * math.tan(abs(phi) / 2)
        T1, T2 = P[i] - a * t, P[i] + b * t
        left = np.array([-a[1], a[0]])
        cc = T1 + left * R[i] * np.sign(phi)
        a1 = math.atan2(*(T1 - cc)[::-1])
        k = max(2, int(abs(phi) * R[i] / 0.001))
        arc = [cc + R[i] * np.array([math.cos(a1 + phi * s / k), math.sin(a1 + phi * s / k)]) for s in range(k + 1)]
        spec.setdefault("_arcs", []).append(arc)
        spec.setdefault("_tan", []).append((T1, T2))
    for i in range(n):
        arc = spec["_arcs"][i]
        pts += arc
        T2 = spec["_tan"][i][1]
        T1n = spec["_tan"][(i + 1) % n][0]
        L = np.linalg.norm(T1n - T2)
        k = max(2, int(L / 0.001))
        d = (T1n - T2) / L
        out = np.array([d[1], -d[0]])
        for s in range(1, k):
            tt = s / k
            bulge = CONV * (1 - (2 * tt - 1) ** 2) if i in spec["conv_edges"] else 0.0
            pts.append(T2 + d * L * tt + out * bulge)
    pts = np.array(pts)
    seg = np.linalg.norm(np.diff(pts, axis=0, append=pts[:1]), axis=1)
    keep = seg > 1e-6
    pts, seg = pts[keep], seg[keep]
    cum = np.concatenate([[0], np.cumsum(seg)])
    per = cum[-1]
    M = int(per / RING_STEP)
    s = np.linspace(0, per, M, endpoint=False)
    closed = np.vstack([pts, pts[:1]])
    O = np.stack([np.interp(s, cum, closed[:, 0]), np.interp(s, cum, closed[:, 1])], 1)
    T = np.roll(O, -1, 0) - np.roll(O, 1, 0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    Nrm = np.stack([T[:, 1], -T[:, 0]], 1)                       # outward (CCW)
    return O, Nrm, pts, per


# ------------------------------------------------------------------ open
bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
linen = bpy.data.materials["Linen v2 (Forma)"]
HIDE = ["seat_cushion_1.v1_1", "welt_seat_cushion_1_1.v1_1", "seat_cushion_2.v1_1", "welt_seat_cushion_2_1.v1_1",
        "seat_cushion_2.v3", "welt_seat_cushion_2_1.v3", "chaise_cushion.v1_1", "welt_chaise_cushion_1.v1_1"]
for n in HIDE:
    obj[n].hide_render = obj[n].hide_viewport = True
col = bpy.data.collections.new("Seat cushions v4 (v3 character)")
next(c for c in bpy.data.collections if c.name.startswith("Forma Corner")).children.link(col)
report = {"source": SRC.name, "shared": {"wall_to_seam_mm": SEAM_H * 1000, "crown_mm": CROWN * 1000, "fall_m": FALL,
                                          "top_p": TOP_P, "belly_free_mm": BELLY * 1000, "plan_convexity_free_mm": CONV * 1000,
                                          "welt_radius_mm": WELT_R * 1000}}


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


# ------------------------------------------------------------------ build one cushion
built = {}


def build(name, spec):
    O, Nrm, dense, per = outline(spec)
    M = len(O)
    C = np.array(spec["centre"]) if spec["centre"] else O.mean(0)
    ang = np.unwrap(np.arctan2(O[:, 1] - C[1], O[:, 0] - C[0]))
    assert np.all(np.diff(ang) > 0), f"{name}: outline not star-shaped from its centre"
    free = free_weight(name, O[:, 0], O[:, 1], Nrm[:, 0], Nrm[:, 1])
    k = np.exp(-0.5 * (np.arange(-30, 31) * RING_STEP / 0.025) ** 2)
    k /= k.sum()
    free = np.convolve(np.concatenate([free[-30:], free, free[:30]]), k, mode="valid")
    kd = KDTree(len(dense))
    for i, p in enumerate(dense):
        kd.insert((p[0], p[1], 0.0), i)
    kd.balance()

    def top_z(x, y):
        d = kd.find((x, y, 0.0))[2]
        return SEAM_H + CROWN * (1 - (1 - min(d / FALL, 1.0)) ** TOP_P)

    N = int(np.clip(np.linalg.norm(O - C, axis=1).max() / 0.0028 + 120, 260, 420))
    G = np.zeros((M, N, 3))
    seam_s = np.zeros(M)
    jb = np.zeros(M, dtype=int)
    for i in range(M):
        o, nn, f = O[i], Nrm[i], free[i]
        Rm = np.linalg.norm(o - C)
        u = (o - C) / Rm
        pts = []
        for r in np.linspace(0, Rm, 200):                                   # bottom
            pts.append((*(C + u * r), 0.0))
        for z in np.linspace(0, SEAM_H, 150)[1:]:                            # wall
            tau = z / SEAM_H
            b = BELLY * f * np.sin(math.pi * np.clip((tau - 0.02) / 0.93, 0, 1)) ** 1.4
            pts.append((*(o + nn * b), z))
        for r in np.linspace(Rm, 0, 240)[1:]:                                # top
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
                   (np.argmin(np.linalg.norm(q - np.array([*o, SEAM_H]), axis=1)), SEAM_SOFT * 0.55)]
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
        seam_s[i] = d2[corners[1][0]] / d2[-1] * (N - 1)
        jb[i] = int(round(d2[corners[0][0]] / d2[-1] * (N - 1)))
    G[..., 2] += Z0
    JS = np.round(seam_s).astype(int)
    return {"M": M, "N": N, "G": G, "JS": JS, "JB": jb, "C": C, "free": free, "O": O, "Nrm": Nrm, "per": per}


for name, spec in CUSHIONS.items():
    built[name] = build(name, spec)
    b = built[name]
    say(f"{name}: {b['M']} x {b['N']} grid, perimeter {b['per']:.3f} m")


def make_object(name, b):
    M, N, G = b["M"], b["N"], b["G"]
    NI = N - 2
    verts = np.vstack([G[:, 1:-1].reshape(-1, 3), G[0, 0], G[0, -1]])
    idx = lambda i, j: (i % M) * NI + j  # noqa: E731
    faces = [(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)) for i in range(M) for j in range(NI - 1)]
    bp, tp = M * NI, M * NI + 1
    faces += [(bp, idx(i + 1, 0), idx(i, 0)) for i in range(M)]
    faces += [(tp, idx(i, NI - 1), idx(i + 1, NI - 1)) for i in range(M)]
    me = bpy.data.meshes.new(name + ".v4")
    me.from_pydata(verts.tolist(), [], faces)
    me.validate()
    bm_ = bmesh.new()
    bm_.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm_, faces=bm_.faces[:])
    bm_.to_mesh(me)
    bm_.free()
    me.shade_smooth()
    o = bpy.data.objects.new(name + ".v4", me)
    col.objects.link(o)
    return o


def set_grid(o, b):
    G = b["G"]
    verts = np.vstack([G[:, 1:-1].reshape(-1, 3), G[0, 0], G[0, -1]])
    o.data.vertices.foreach_set("co", verts.ravel())
    o.data.update()


for name, b in built.items():
    b["obj"] = make_object(name, b)

# ------------------------------------------------------------------ contacts
NEIGH = {"seat_cushion_1": ["seat_cushion_2"], "seat_cushion_2": ["seat_cushion_1", "chaise_cushion"],
         "chaise_cushion": ["seat_cushion_2"]}
OLD = {"seat_cushion_1": ["seat_cushion_1.v1_1", "welt_seat_cushion_1_1.v1_1"],
       "seat_cushion_2": ["seat_cushion_2.v1_1", "welt_seat_cushion_2_1.v1_1"],
       "chaise_cushion": ["chaise_cushion.v1_1", "welt_chaise_cushion_1.v1_1"]}
fit = {}
for name, spec in CUSHIONS.items():
    b = built[name]
    G, M, N, JS, JB = b["G"], b["M"], b["N"], b["JS"], b["JB"]
    jidx = np.arange(N)[None, :]
    is_top = jidx > JS[:, None]
    gz = (G[..., 2] - Z0) / SEAM_H
    D = np.zeros_like(G)
    # base: the bottom follows the base top at 0.3 mm (fading out up the wall)
    base = bvh([obj["base_1"], obj["base_2"]])
    dzb = np.zeros((M, N))
    for i in range(M):
        last = 0.0
        for j in range(0, JB[i] + 1):
            p = G[i, j]
            h = base.ray_cast(Vector((p[0], p[1], p[2] + 0.01)), Vector((0, 0, -1)), 0.05)
            # only the FLAT base top counts: over its rounded front edge (and past
            # it) the bottom stays a plane, it does not follow the edge down
            if h[0] is not None and h[1].z > 0.995 and Z0 - 0.0035 < h[0].z < Z0 + 0.001:
                last = (h[0].z + 0.0003) - p[2]
            dzb[i, j] = last
    # spread each meridian's bottom correction up its wall
    for i in range(M):
        c0 = dzb[i, :JB[i] + 1]
        last = c0[-1] if len(c0) else 0.0
        dzb[i, JB[i] + 1:] = last * (1 - smoothstep(0.0, 0.5, gz[i, JB[i] + 1:]))
    D[..., 2] += dzb
    # arm: fill the pressed wall towards the leaning arm (1 mm), carried a little into the top
    if spec["arm"]:
        arm = bvh([obj[spec["arm"]]])
        s = -1.0 if spec["arm"] == "arm_left" else 1.0
        dx = np.zeros((M, N))
        for i in range(M):
            if s * b["Nrm"][i, 0] < 0.7 or (spec["arm"] == "arm_right" and b["O"][i, 1] < ARM_END + 0.004):
                continue
            for j in range(JB[i], JS[i] + 1):
                p = G[i, j] + D[i, j]
                h = arm.ray_cast(Vector((p[0] - s * 0.002, p[1], p[2])), Vector((s, 0, 0)), 0.05)
                if h[0] is not None:
                    gap = (h[0].x - p[0]) * s
                    dx[i, j] = s * min(max(gap - 0.001, 0.0), 0.02)
            wh = smoothstep(0.0, 0.1, gz[i]) * (1 - 0.4 * smoothstep(0.85, 1.0, gz[i]))
            dx[i] *= wh
            dx[i, JS[i] + 1:] = dx[i, JS[i]] * np.exp(-np.arange(N - JS[i] - 1) / 9.0)
        D[..., 0] += smooth_grid(dx[..., None], 6)[..., 0]
    # back cushion: in the hidden rear band the top is brought to a 0.6 mm
    # contact, but never above the old v1.1 seat surface there (the back
    # cushions were settled onto that surface)
    back = bvh([obj[spec["back"]], obj[spec["back_welt"]]])
    old_top = bvh([obj[n] for n in OLD[name]])
    yb = min(c[1] for c in [obj[spec["back"]].matrix_world @ Vector(v) for v in obj[spec["back"]].bound_box])
    dz = np.zeros((M, N))
    for i in range(M):
        for j in range(N):
            p = G[i, j] + D[i, j]
            if p[1] < yb or gz[i, j] < 0.6:
                continue
            h = back.ray_cast(Vector((p[0], p[1], p[2] + 0.0001)), Vector((0, 0, 1)), 0.06)
            ho = old_top.ray_cast(Vector((p[0], p[1], 1.0)), Vector((0, 0, -1)), 1.0)
            if h[0] is None or ho[0] is None:
                continue
            target = min(h[0].z - 0.0006, ho[0].z)
            dz[i, j] = (target - p[2]) * smoothstep(yb, yb + 0.03, p[1]) * smoothstep(0.6, 0.85, gz[i, j])
    D[..., 2] += smooth_grid(dz[..., None], 3)[..., 0]
    b["G"] = G + D
    b["is_top"] = is_top
    fit[name] = {"base_max_adjust_mm": round(float(np.abs(dzb).max()) * 1000, 2),
                 "arm_fill_max_mm": round(float(np.abs(D[..., 0]).max()) * 1000, 2),
                 "back_band_raise_max_mm": round(float(dz.max()) * 1000, 2)}
    set_grid(b["obj"], b)

# Minimum clearances, by the nearest surface (signed by its normal), so a
# point already inside another part is moved out too:
#   base 0.3 mm, arm 0.8 mm, back cushion + its welt 0.6 mm,
#   neighbour cushion 0.8 mm in total (each side moves half).
def aabb(o, pad):
    c = np.array([o.matrix_world @ Vector(v) for v in o.bound_box])
    return c.min(0) - pad, c.max(0) + pad


def push_out(b, tree, box, min_gap, share, only_up=False):
    G = b["G"]
    lo_, hi_ = box
    P = G.reshape(-1, 3)
    sel = np.nonzero(np.all((P > lo_) & (P < hi_), axis=1))[0]
    moved = 0
    for k in sel:
        p = Vector(P[k])
        q = tree.find_nearest(p, 0.02)
        if q[0] is None:
            continue
        nrm = q[1]
        if only_up and nrm.z < 0.7:
            continue
        signed = (p - q[0]).dot(nrm)
        if signed < min_gap:
            if only_up:                  # base: lift straight up (never sideways or down)
                P[k][2] += (min_gap - signed) / max(nrm.z, 0.7)
            else:
                P[k] += np.array(nrm) * (min_gap - signed) * share
            moved += 1
    b["G"] = P.reshape(G.shape)
    return moved


enforce = {}
for it in range(3):
    trees_now = {n: bvh([built[n]["obj"]]) for n in built}
    for name, spec in CUSHIONS.items():
        b = built[name]
        cnt = 0
        for bo_ in ("base_1", "base_2"):   # separately: where the two overlap, the lower one must not hide the higher
            cnt += push_out(b, bvh([obj[bo_]]), (np.array([-2, -2, Z0 - 0.02]), np.array([2, 2, Z0 + 0.004])), 0.0003, 1.0, only_up=True)
        if spec["arm"]:
            cnt += push_out(b, bvh([obj[spec["arm"]]]), aabb(obj[spec["arm"]], 0.004), 0.0008, 1.0)
        bo = [obj[spec["back"]], obj[spec["back_welt"]]]
        lo_b, hi_b = aabb(obj[spec["back"]], 0.004)
        lo_b[2] = max(lo_b[2], Z0 + 0.5 * SEAM_H)        # only where the back cushion rests (upper half)
        cnt += push_out(b, bvh(bo), (lo_b, hi_b), 0.0006, 1.0)
        for nb in NEIGH[name]:
            cnt += push_out(b, trees_now[nb], aabb(built[nb]["obj"], 0.004), 0.0008, 0.5)
        set_grid(b["obj"], b)
        enforce.setdefault(name, []).append(cnt)
say("clearance passes (points moved per pass)", enforce)
report["fit"] = fit
report["clearance_points_moved_per_pass"] = enforce

# ------------------------------------------------------------------ welts
def build_welt(name, b, press_objs):
    o = b["obj"]
    me = o.data
    M, N, G, JS = b["M"], b["N"], b["G"], b["JS"]
    NI = N - 2
    vn = np.empty(len(me.vertices) * 3)
    me.vertex_normals.foreach_get("vector", vn)
    VN = vn.reshape(-1, 3)[:M * NI].reshape(M, NI, 3)
    seam = G[np.arange(M), JS].copy()
    sn = VN[np.arange(M), np.clip(JS - 1, 0, NI - 1)].copy()
    for _ in range(25):
        seam = (np.roll(seam, 1, 0) + 2 * seam + np.roll(seam, -1, 0)) / 4
        sn = (np.roll(sn, 1, 0) + 2 * sn + np.roll(sn, -1, 0)) / 4
    sn /= np.linalg.norm(sn, axis=1, keepdims=True)
    surf = bvh([o])
    for i in range(M):
        q = surf.find_nearest(Vector(seam[i]), 0.02)
        if q[0] is not None:
            seam[i], sn[i] = np.array(q[0]), np.array(q[1])
    centre0 = seam + sn * (WELT_SINK * WELT_R)
    centre = centre0.copy()
    press = bvh(press_objs)
    pressed = set()
    # pressed in where another part presses on it: by the nearest surface,
    # at most 2.5 mm, and the push is smoothed along the cord (no kinks)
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
        nrm_d = np.linalg.norm(disp, axis=1, keepdims=True)
        centre = centre0 + disp * np.minimum(1.0, 0.0025 / np.maximum(nrm_d, 1e-9))
    disp = centre - centre0
    for _ in range(12):
        disp = (np.roll(disp, 1, 0) + 2 * disp + np.roll(disp, -1, 0)) / 4
    # keep the larger of the smoothed and the needed push, per point
    need = centre - centre0
    take = np.linalg.norm(need, axis=1) > np.linalg.norm(disp, axis=1)
    centre = centre0 + np.where(take[:, None], need, disp)
    pressed = len(pressed)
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
    wme = bpy.data.meshes.new("welt_" + name + ".v4")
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
    w = bpy.data.objects.new("welt_" + name + ".v4", wme)
    col.objects.link(w)
    bend = np.degrees(np.arccos(np.clip((Tg * np.roll(Tg, -1, 0)).sum(1), -1, 1))).max()
    return w, {"length_m": round(float(L), 3), "pressed_points": pressed, "max_bend_deg_per_2mm": round(float(bend), 2)}


welts = {}
for name in ("seat_cushion_1", "seat_cushion_2", "chaise_cushion"):
    spec = CUSHIONS[name]
    press = [built[nb]["obj"] for nb in NEIGH[name]] + [welts[nb] for nb in NEIGH[name] if nb in welts]
    press += [obj[spec["back"]], obj[spec["back_welt"]]]
    if spec["arm"]:
        press.append(obj[spec["arm"]])
    welts[name], info = build_welt(name, built[name], press)
    report.setdefault("welts", {})[name] = info

# ------------------------------------------------------------------ UVs (linen tiles, as the site)
def uv_cushion(b):
    o = b["obj"]
    me = o.data
    M, N, G, JS = b["M"], b["N"], b["G"], b["JS"]
    NI = N - 2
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
    per = seg.sum() / TILE
    v_wall = np.zeros((M, N))
    for i in range(M):
        seg_i = np.linalg.norm(np.diff(G[i], axis=0), axis=1)
        s = np.concatenate([[0], np.cumsum(seg_i)])
        v_wall[i] = (s - s[JS[i]]) / TILE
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
        bottom_face = (M * NI) in vids or all(j <= b["JB"][i] for i, j in grid)
        wrap = grid and (max(i for i, _ in grid) - min(i for i, _ in grid)) > M / 2
        for l, v in zip(ls, vids):
            if v == M * NI + 1:
                luv[l] = (0, 0)
            elif v == M * NI or bottom_face:
                luv[l] = co[v, :2] / TILE
            else:
                i, j = v // NI, v % NI + 1
                if top_face:
                    luv[l] = uv_top[i, j]
                else:
                    u = u_mer[i] + (per if wrap and i < M / 2 else 0.0)
                    luv[l] = (u, v_wall[i, j])
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", luv.ravel())
    # scale check on visible parts: top and walls above the bottom roll
    r_top, r_wall = [], []
    for f in range(0, len(me.polygons), 5):
        ls = list(range(ps[f], ps[f] + pt[f]))
        vids = [lv[l] for l in ls]
        if any(v >= M * NI for v in vids):
            continue
        grid = [(v // NI, v % NI + 1) for v in vids]
        kind = "top" if all(j > JS[i] for i, j in grid) else ("wall" if all(b["JB"][i] + 3 < j <= JS[i] for i, j in grid) else None)
        if kind is None:
            continue
        for a_, b_ in zip(ls, ls[1:] + ls[:1]):
            l3 = np.linalg.norm(co[lv[a_]] - co[lv[b_]])
            if l3 > 1e-4:
                (r_top if kind == "top" else r_wall).append(np.linalg.norm(luv[a_] - luv[b_]) / l3)
    q = lambda r: {"median": round(float(np.median(r)), 3), "p2": round(float(np.percentile(r, 2)), 3), "p98": round(float(np.percentile(r, 98)), 3)}  # noqa: E731
    return {"top": q(np.array(r_top)), "walls": q(np.array(r_wall))}


for name, b in built.items():
    report.setdefault("uv_tiles_per_metre (expected 3.690)", {})[name] = uv_cushion(b)
    b["obj"].data.materials.append(linen)

# ------------------------------------------------------------------ checks
new_objs = {n: built[n]["obj"] for n in built}
new_welts = {"welt_" + n: welts[n] for n in welts}
others = ["base_1", "base_2", "arm_left", "arm_right", "back_panel", "back_cushion_1.v1_1", "back_cushion_2.v1_1",
          "back_cushion_3.v1_1", "welt_back_cushion_1_1.v1_1", "welt_back_cushion_2_1.v1_1", "welt_back_cushion_3_1.v1_1"]
parts = {**new_objs, **new_welts, **{n: obj[n] for n in others}}
trees = {k: bvh([v]) for k, v in parts.items()}
inter = {}
keys = list(parts)
for a_ in range(len(keys)):
    for b_ in range(a_ + 1, len(keys)):
        ka, kb = keys[a_], keys[b_]
        if ka in others and kb in others:
            continue
        if kb == "welt_" + ka or ka == "welt_" + kb:
            continue                     # a welt is sunk 65 % into its own cushion by design
        n_ = len(trees[ka].overlap(trees[kb]))
        if n_:
            inter[f"{ka} x {kb}"] = n_
report["intersections (excluding welt in its own cushion)"] = inter or "none"


def heights(b):
    G, JS = b["G"], b["JS"]
    i_front = int(np.argmin(np.where(b["Nrm"][:, 1] < -0.99, np.abs(b["O"][:, 0] - b["C"][0]), 9)))
    seam_front = G[i_front, JS[i_front], 2]
    mer = G[i_front]
    y5 = mer[:, 1].min() + 0.05
    top5 = mer[(np.abs(mer[:, 1] - y5) < 0.004) & (np.arange(len(mer)) > JS[i_front])]
    return {"front_seam_mm": round(float(seam_front) * 1000, 1),
            "top_5cm_behind_front_mm": round(float(top5[:, 2].mean()) * 1000, 1) if len(top5) else None,
            "peak_mm": round(float(G[..., 2].max()) * 1000, 1), "bottom_mm": round(float(G[..., 2].min()) * 1000, 2),
            "size_cm": [round(float(x) * 100, 2) for x in (G.reshape(-1, 3).max(0) - G.reshape(-1, 3).min(0))]}


report["heights"] = {n: heights(b) for n, b in built.items()}
# base support: share of the bottom plane within 0.5 mm of the base
base = bvh([obj["base_1"], obj["base_2"]])
sup = {}
for n, b in built.items():
    gaps = []
    for i in range(0, b["M"], 3):
        for j in range(0, b["JB"][i] - 4, 4):
            p = b["G"][i, j]
            h = base.ray_cast(Vector((p[0], p[1], p[2] + 0.01)), Vector((0, 0, -1)), 0.05)
            if h[0] is not None:
                gaps.append((p[2] - h[0].z) * 1000)
    g = np.array(gaps)
    sup[n] = {"samples": len(g), "gap_mm_min": round(float(g.min()), 2), "gap_mm_max": round(float(g.max()), 2),
              "share_within_0.5mm": f"{np.mean(g <= 0.5) * 100:.1f}%"}
report["base_support"] = sup


def joint_profile(a, b_, xj):
    """Gap (mm) across a joint at the front: from the front face back 3..60 mm, heights 2..95 %."""
    ta, tb = trees[a], trees[b_]
    out = []
    for dy in (0.003, 0.008, 0.015, 0.03, 0.06):
        row = []
        for f in (0.02, 0.08, 0.3, 0.6, 0.85, 0.95):
            z, y = Z0 + f * SEAM_H, FRONT + dy
            ha = ta.ray_cast(Vector((xj - 0.1, y, z)), Vector((1, 0, 0)), 0.2)
            hb = tb.ray_cast(Vector((xj + 0.1, y, z)), Vector((-1, 0, 0)), 0.2)
            row.append(round((hb[0].x - ha[0].x) * 1000, 1) if ha[0] is not None and hb[0] is not None else None)
        out.append({"mm_behind_front": round(dy * 1000), "gap_mm_at_2_8_30_60_85_95pct": row})
    return out


report["joints_front"] = {"seat1|seat2": joint_profile("seat_cushion_1", "seat_cushion_2", J1),
                          "seat2|chaise": joint_profile("seat_cushion_2", "chaise_cushion", J2)}
for k, v in report.items():
    say(k, v)

bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / "seats_v4_check.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
say("saved", TARGET.name)
if "--no-render" in args:
    raise SystemExit(0)

# ------------------------------------------------------------------ renders (same soft light as the v3 frames; not saved)
dst = OUT / "renders" / "seats_v4"
dst.mkdir(parents=True, exist_ok=True)
k_e, f_e, w_s, expo = [float(x) for x in arg("--light", "1000,450,0.30,-1.0").split(",")]
obj["Lighting v2 - key"].data.energy, obj["Lighting v2 - fill"].data.energy = k_e, f_e
next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND").inputs[1].default_value = w_s
scene.view_settings.exposure = expo


def cam(name, loc, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


shots = [("overall", obj["Compare - full sofa"]),
         ("joint_seat1_seat2", cam("v4 - joint seats", (-0.12, -0.98, 0.74), (-0.41, -0.06, 0.37), 50)),
         ("joint_seat2_chaise", cam("v4 - joint chaise", (-0.02, -1.02, 0.76), (0.42, -0.05, 0.37), 50))]
scene.render.resolution_percentage = int(arg("--res", 100))
scene.cycles.samples = int(arg("--samples", 128))
for tag, c in shots:
    scene.camera = c
    bpy.context.view_layer.update()
    scene.render.filepath = str(dst / f"{tag}.png")
    bpy.ops.render.render(write_still=True)
    say("rendered", scene.render.filepath)
say("FORMA_SEATS_V4_OK (render setup not saved)")
