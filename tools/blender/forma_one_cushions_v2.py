"""Forma Studio - Forma One: all seat cushions + back cushions (v2 master scene).

Opens forma_one_baseline[_three_seat].blend (never written) and saves
forma_one_master[_three_seat].blend. Everything that is not a cushion or a
cushion welt (arms and their welts, deck, back frame, legs) stays exactly as
the site builds it; the old cushions stay in the file, hidden.

Seats (every seat, same method as the accepted left seat v1, see
forma_one_seat_v1.py): Forma One slot and footprint, seam 193 mm in front /
181 mm at the back, crown 28 mm (separable fall-off, no diagonal creases),
seam roll 12 mm, bottom roll 13 / 6 mm, front belly 12 + 6 mm, plan corners
50 mm at an arm, 22 mm at a neighbour, 18 mm at the back, welt 1.9 mm sunk
65 %. Contacts: deck 0.3 mm, arm 0.8-1 mm, under the back cushion's belly a
0.6 mm contact, neighbours at least 1 mm apart (each 0.5 mm off the joint).

Back cushions (the site's approved shape kept - reclined boxed cushion,
rounded top corners, even front fill): the thick 2.6 mm welt is replaced by
a 1.9 mm cord sunk 65 % into the seam (as the seats), the imported split
normals are replaced by smooth ones from the shape, and the lower front
settles onto the NEW seat top (0.6 mm contact, nothing passes through).

  --size two-seat|three-seat  --samples N  --res PCT  --no-render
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

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


SIZE = arg("--size", "two-seat")
SEATS = {"two-seat": 2, "three-seat": 3}[SIZE]
SUFFIX = "" if SIZE == "two-seat" else "_three_seat"
W = 1.72 if SEATS == 2 else 2.22
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_one"
SRC = OUT / f"forma_one_baseline{SUFFIX}.blend"
TARGET = OUT / f"forma_one_master{SUFFIX}.blend"
RENDERS = OUT / "renders" / f"cushions_v2{SUFFIX}"
TILE = 0.271


def say(*a):
    print("FORMA", *a, flush=True)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ shape
SEAM_FRONT, SEAM_BACK = 0.193, 0.181
CROWN, TOP_P, FALL_X, FALL_Y = 0.028, 3.5, 0.26, 0.27
SEAM_SOFT, BOTTOM_R_FREE, BOTTOM_R_PRESSED = 0.012, 0.013, 0.006
BELLY, CONV = 0.012, 0.006
WELT_R, WELT_SINK = 0.0019, 0.35
BACK_WELT_R0 = 0.0026          # site welt (forma-one.js PIPING_R)
RING_STEP = 0.004
Z0 = 0.2603
FRONT_LINE, BACK = -0.452, 0.158
E = BELLY + CONV
Y_FRONT, Y_BACK = FRONT_LINE + E, BACK
# site layout (forma-one.js layoutFormaOne)
ARM_W = 0.15
INNER = W - 2 * ARM_W
SLOT = (INNER - 0.002 * (SEATS - 1) - 2 * 0.002) / SEATS
ARM_FACE = INNER / 2


def slot(i):
    x0 = -INNER / 2 + 0.002 + i * (SLOT + 0.002)
    left = -ARM_FACE + 0.001 if i == 0 else x0 - 0.001 + 0.0005
    right = ARM_FACE - 0.001 if i == SEATS - 1 else x0 + SLOT + 0.001 - 0.0005
    return left, right, i == 0, i == SEATS - 1


def seam_h(y):
    t = np.clip((y - Y_FRONT) / (Y_BACK - Y_FRONT), 0, 1)
    return SEAM_FRONT + (SEAM_BACK - SEAM_FRONT) * t


# ------------------------------------------------------------------ open
bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
linen = bpy.data.materials["Linen v2 (Forma)"]
root = next(c for c in bpy.data.collections if c.name.startswith("Forma One"))
col = bpy.data.collections.new("Cushions v2")
root.children.link(col)
OLD_SEATS = [f"seat_cushion_{i}" for i in range(1, SEATS + 1)]
OLD_BACKS = [f"back_cushion_{i}" for i in range(1, SEATS + 1)]
OLD = OLD_SEATS + OLD_BACKS + [f"welt_{n}_1" for n in OLD_SEATS + OLD_BACKS]
report = {"source": SRC.name, "size": SIZE, "slot_m": round(SLOT, 4),
          "seat_shape": {"seam_front_mm": 193, "seam_back_mm": 181, "crown_mm": 28, "fall_m": [FALL_X, FALL_Y],
                         "seam_roll_mm": 12, "belly_front_mm": 12, "plan_convexity_mm": 6, "welt_radius_mm": 1.9,
                         "plan_corners_mm": {"front_at_arm": 50, "front_at_neighbour": 22, "back": 18}}}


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


def aabb(o, pad):
    c = np.array([o.matrix_world @ Vector(v) for v in o.bound_box])
    return c.min(0) - pad, c.max(0) + pad


# ------------------------------------------------------------------ seat outline
def outline(corners, conv_edge=0):
    P = [np.array(c[:2], float) for c in corners]
    R = [c[2] for c in corners]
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
            bulge = CONV * (1 - (2 * tt - 1) ** 2) if i == conv_edge else 0.0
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
    return O, np.stack([T[:, 1], -T[:, 0]], 1), cum[-1]


# ------------------------------------------------------------------ build one seat
def build_seat(i):
    xl, xr, arm_l, arm_r = slot(i)
    corners = [(xl, Y_FRONT, 0.050 if arm_l else 0.022), (xr, Y_FRONT, 0.050 if arm_r else 0.022),
               (xr, Y_BACK, 0.018), (xl, Y_BACK, 0.018)]
    O, Nrm, per = outline(corners)
    M = len(O)
    C = O.mean(0)
    ang = np.unwrap(np.arctan2(O[:, 1] - C[1], O[:, 0] - C[0]))
    assert np.all(np.diff(ang) > 0)
    free = smoothstep(0.3, 0.9, -Nrm[:, 1]) * (1 - smoothstep(0.35, 0.75, np.abs(Nrm[:, 0])))
    k_ = np.exp(-0.5 * (np.arange(-30, 31) * RING_STEP / 0.025) ** 2)
    free = np.convolve(np.concatenate([free[-30:], free, free[:30]]), k_ / k_.sum(), mode="valid")
    crown = CROWN * (1 + 0.03 * math.sin(i * 2.3 + 0.5))      # cushions are not identical clones

    def top_z(x, y):
        dx = min(x - xl, xr - x)
        dy = min(y - Y_FRONT, Y_BACK - y)
        fx = 1 - (1 - min(max(dx, 0) / FALL_X, 1.0)) ** TOP_P
        fy = 1 - (1 - min(max(dy, 0) / FALL_Y, 1.0)) ** TOP_P
        return seam_h(y) + crown * fx * fy

    N = int(np.clip(np.linalg.norm(O - C, axis=1).max() / 0.0028 + 120, 260, 420))
    G = np.zeros((M, N, 3))
    JS = np.zeros(M)
    JB = np.zeros(M, dtype=int)
    for m in range(M):
        o, nn, f = O[m], Nrm[m], free[m]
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
        cs = [(np.argmin(np.linalg.norm(q - np.array([*o, 0.0]), axis=1)), rb * 0.55),
              (np.argmin(np.linalg.norm(q - np.array([*o, H]), axis=1)), SEAM_SOFT * 0.55)]
        for ci, sig in cs:
            kk = int(4 * sig / du)
            ker = np.exp(-0.5 * (np.arange(-kk, kk + 1) * du / sig) ** 2)
            ker /= ker.sum()
            sm = np.stack([np.convolve(np.pad(q[:, c], kk, mode="edge"), ker, mode="valid") for c in range(3)], 1)
            w = np.exp(-0.5 * ((uu - uu[ci]) / (3 * sig)) ** 2)[:, None]
            out = out * (1 - w) + sm * w
        out[:, 2] = np.maximum(out[:, 2], 0.0)
        d2 = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
        s_res = np.linspace(0, d2[-1], N)
        G[m] = np.stack([np.interp(s_res, d2, out[:, c]) for c in range(3)], 1)
        JS[m] = d2[cs[1][0]] / d2[-1] * (N - 1)
        JB[m] = int(round(d2[cs[0][0]] / d2[-1] * (N - 1)))
    G[..., 2] += Z0
    return {"i": i, "M": M, "N": N, "G": G, "JS": np.round(JS).astype(int), "JB": JB, "arm": "arm_left" if arm_l else ("arm_right" if arm_r else None),
            "slot": (xl, xr), "per": per}


def grid_verts(b):
    G = b["G"]
    return np.vstack([G[:, 1:-1].reshape(-1, 3), G[0, 0], G[0, -1]])


def make_mesh(name, b):
    M, N = b["M"], b["N"]
    NI = N - 2
    idx = lambda i, j: (i % M) * NI + j  # noqa: E731
    faces = [(idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)) for i in range(M) for j in range(NI - 1)]
    bp, tp = M * NI, M * NI + 1
    faces += [(bp, idx(i + 1, 0), idx(i, 0)) for i in range(M)]
    faces += [(tp, idx(i, NI - 1), idx(i + 1, NI - 1)) for i in range(M)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(grid_verts(b).tolist(), [], faces)
    me.validate()
    bm_ = bmesh.new()
    bm_.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm_, faces=bm_.faces[:])
    bm_.to_mesh(me)
    bm_.free()
    me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    col.objects.link(o)
    return o


def set_grid(b):
    b["obj"].data.vertices.foreach_set("co", grid_verts(b).ravel())
    b["obj"].data.update()


def push_out(b, tree, box, min_gap, only_up=False):
    G = b["G"]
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
    b["G"] = P.reshape(G.shape)
    return moved


deck = bvh([obj["deck"]])
seats = {}
t0 = time.time()
for i in range(SEATS):
    name = f"seat_cushion_{i + 1}"
    b = build_seat(i)
    b["obj"] = make_mesh(name + ".v2", b)
    G, M, N, JS, JB = b["G"], b["M"], b["N"], b["JS"], b["JB"]
    gz = (G[..., 2] - Z0) / SEAM_FRONT
    D = np.zeros_like(G)
    dzb = np.zeros((M, N))
    for m in range(M):
        last = 0.0
        for j in range(0, JB[m] + 1):
            p = G[m, j]
            h = deck.ray_cast(Vector((p[0], p[1], p[2] + 0.01)), Vector((0, 0, -1)), 0.05)
            if h[0] is not None and h[1].z > 0.995 and Z0 - 0.0035 < h[0].z < Z0 + 0.001:
                last = (h[0].z + 0.0003) - p[2]
            dzb[m, j] = last
        dzb[m, JB[m] + 1:] = last * (1 - smoothstep(0.0, 0.5, gz[m, JB[m] + 1:]))
    D[..., 2] += dzb
    backn = f"back_cushion_{i + 1}"
    back = bvh([obj[backn], obj[f"welt_{backn}_1"]])
    old_top = bvh([obj[name], obj[f"welt_{name}_1"]])
    yb = min((obj[backn].matrix_world @ Vector(c))[1] for c in obj[backn].bound_box)
    dz = np.zeros((M, N))
    for m in range(M):
        for j in range(N):
            p = G[m, j] + D[m, j]
            if p[1] < yb - 0.01 or gz[m, j] < 0.6:
                continue
            h = back.ray_cast(Vector((p[0], p[1], p[2] - 0.02)), Vector((0, 0, 1)), 0.08)
            ho = old_top.ray_cast(Vector((p[0], p[1], 1.0)), Vector((0, 0, -1)), 1.0)
            if ho[0] is None or ho[1].z < 0.5:
                continue
            target = ho[0].z if h[0] is None else min(h[0].z - 0.0006, ho[0].z)
            target = float(np.clip(target, p[2] - 0.015, p[2] + 0.008))
            if h[0] is not None or target < p[2]:
                dz[m, j] = (target - p[2]) * smoothstep(yb - 0.01, yb + 0.02, p[1]) * smoothstep(0.6, 0.85, gz[m, j])
    D[..., 2] += smooth_grid(dz[..., None], 3)[..., 0]
    b["G"] = G + D
    b["fit"] = {"deck_max_adjust_mm": round(float(np.abs(dzb).max()) * 1000, 2),
                "rear_band_change_mm": [round(float(dz.min()) * 1000, 2), round(float(dz.max()) * 1000, 2)]}
    # sides at a neighbour: pressed flat against the joint plane (smooth clamp,
    # 3 mm), so the full front corners meet the neighbour instead of crossing it
    def smin(a, c, k=0.003):
        h = np.clip(0.5 + 0.5 * (c - a) / k, 0, 1)
        return c + (a - c) * h - k * h * (1 - h)
    xl_, xr_ = b["slot"]
    if b["arm"] != "arm_right" and i < SEATS - 1:
        b["G"][..., 0] = smin(b["G"][..., 0], xr_)
    if i > 0:
        b["G"][..., 0] = -smin(-b["G"][..., 0], -xl_)
    passes = []
    for _ in range(3):
        cnt = push_out(b, deck, (np.array([-2, -2, Z0 - 0.02]), np.array([2, 2, Z0 + 0.004])), 0.0003, only_up=True)
        if b["arm"]:
            cnt += push_out(b, bvh([obj[b["arm"]]]), aabb(obj[b["arm"]], 0.004), 0.0008)
        lo_b, hi_b = aabb(obj[backn], 0.004)
        lo_b[2] = max(lo_b[2], Z0 + 0.5 * SEAM_FRONT)
        cnt += push_out(b, back, (lo_b, hi_b), 0.0006)
        passes.append(cnt)
    b["clearance_passes"] = passes
    set_grid(b)
    seats[name] = b
    say(name, "built", b["fit"], passes, f"{time.time() - t0:.0f}s")


# ------------------------------------------------------------------ seat welts (Corner method)
def seat_welt(name, b, press_objs):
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
    for m in range(M):
        q = surf.find_nearest(Vector(seam[m]), 0.02)
        if q[0] is not None:
            seam[m], sn[m] = np.array(q[0]), np.array(q[1])
    centre0 = seam + sn * (WELT_SINK * WELT_R)
    centre = centre0.copy()
    press = bvh(press_objs)
    pressed = set()
    for _ in range(4):
        push = np.zeros_like(centre)
        for m in range(M):
            q = press.find_nearest(Vector(centre[m]), 0.01)
            if q[0] is None:
                continue
            signed = (Vector(centre[m]) - q[0]).dot(q[1])
            if signed < WELT_R + 0.0003:
                push[m] = np.array(q[1]) * (WELT_R + 0.0003 - signed)
                pressed.add(m)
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
    wme = bpy.data.meshes.new(f"welt_{name}_1.v2")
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
    w = bpy.data.objects.new(f"welt_{name}_1.v2", wme)
    col.objects.link(w)
    return w, {"length_m": round(float(L), 3), "pressed_points": len(pressed)}


# ------------------------------------------------------------------ seat UVs (linen tiles)
def uv_seat(b):
    o = b["obj"]
    me = o.data
    M, N, G, JS, JB = b["M"], b["N"], b["G"], b["JS"], b["JB"]
    NI = N - 2
    top_c = G[0, -1]
    uv_top = np.zeros((M, N, 2))
    for m in range(M):
        m_ = G[m]
        seg = np.linalg.norm(np.diff(m_, axis=0), axis=1)
        s_top = np.concatenate([np.cumsum(seg[::-1])[::-1], [0]])
        r = np.linalg.norm(m_[:, :2] - top_c[:2], axis=1)
        f = np.where(r > 1e-6, s_top / np.maximum(r, 1e-6), 1.0)
        uv_top[m] = (m_[:, :2] - top_c[:2]) * f[:, None] / TILE
    jm = np.argmin(np.abs(G[..., 2] - (Z0 + 0.08)) + np.where(np.arange(N)[None, :] < JS[:, None], 0, 9), axis=1)
    mid = G[np.arange(M), jm]
    seg = np.linalg.norm(np.roll(mid, -1, 0) - mid, axis=1)
    u_mer = np.concatenate([[0], np.cumsum(seg)[:-1]]) / TILE
    per_t = seg.sum() / TILE
    v_wall = np.zeros((M, N))
    for m in range(M):
        s_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(G[m], axis=0), axis=1))])
        v_wall[m] = (s_ - s_[JS[m]]) / TILE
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
        top_face = all(j > JS[m] for m, j in grid) or (M * NI + 1) in vids
        bottom_face = (M * NI) in vids or all(j <= JB[m] for m, j in grid)
        wrap = grid and (max(m for m, _ in grid) - min(m for m, _ in grid)) > M / 2
        for l, v in zip(ls, vids):
            if v == M * NI + 1:
                luv[l] = (0, 0)
            elif v == M * NI or bottom_face:
                luv[l] = co[v, :2] / TILE
            else:
                m, j = v // NI, v % NI + 1
                luv[l] = uv_top[m, j] if top_face else (u_mer[m] + (per_t if wrap and m < M / 2 else 0.0), v_wall[m, j])
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", luv.ravel())
    me.materials.append(linen)
    # scale check (tiles per metre) on the top and the walls
    r_ = []
    for f in range(0, len(me.polygons), 9):
        ls = list(range(ps[f], ps[f] + pt[f]))
        for a_, b_ in zip(ls, ls[1:] + ls[:1]):
            l3 = np.linalg.norm(co[lv[a_]] - co[lv[b_]])
            if l3 > 1e-4:
                r_.append(np.linalg.norm(luv[a_] - luv[b_]) / l3)
    return round(float(np.median(r_)), 3)


# ------------------------------------------------------------------ back cushions
def back_cushion(n):
    """Copy of the site back cushion with smooth normals; its lower front settles onto the new seat."""
    src = obj[n]
    me = src.data.copy()
    me.name = n + ".v2"
    o = bpy.data.objects.new(n + ".v2", me)
    o.matrix_world = src.matrix_world.copy()
    col.objects.link(o)
    if "--back-normals-from-shape" in args:      # experiment; default keeps the site's normals
        for a in ("custom_normal", "sharp_edge", "sharp_face"):
            if a in me.attributes:
                me.attributes.remove(me.attributes[a])
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
        bm.to_mesh(me)
        bm.free()
        me.shade_smooth()
    return o


def back_welt(wname, cushion, seat_tree):
    """1.9 mm cord on the seam of the front panel, sunk 65 % (the site cord is 2.6 mm, standing proud)."""
    src = obj[wname]
    sme = src.data
    co0 = np.empty(len(sme.vertices) * 3)
    sme.vertices.foreach_get("co", co0)
    co0 = co0.reshape(-1, 3)
    co0 = np.array([src.matrix_world @ Vector(p) for p in co0])
    cn = np.empty(len(sme.loops) * 3)
    sme.corner_normals.foreach_get("vector", cn)
    cn = cn.reshape(-1, 3)
    lv = np.empty(len(sme.loops), dtype=np.int64)
    sme.loops.foreach_get("vertex_index", lv)
    nv = np.zeros_like(co0)
    np.add.at(nv, lv, cn)
    # normals to world space as well (the imported objects may carry a rotation)
    nm3 = np.array(src.matrix_world.to_3x3().inverted().transposed())
    nv = nv @ nm3.T
    nv /= np.linalg.norm(nv, axis=1, keepdims=True) + 1e-12
    centre = co0 - nv * BACK_WELT_R0
    ev = np.empty(len(sme.edges) * 2, dtype=np.int64)
    sme.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    deg = np.bincount(ev.ravel(), minlength=len(co0)).astype(float)[:, None]
    for _ in range(14):
        acc = np.zeros_like(centre)
        np.add.at(acc, ev[:, 0], centre[ev[:, 1]])
        np.add.at(acc, ev[:, 1], centre[ev[:, 0]])
        centre = centre + 0.5 * (acc / np.maximum(deg, 1) - centre)
    tree = bvh([cushion])
    new_c = centre.copy()
    far = 0
    for k in range(len(centre)):
        # no distance limit: at the rounded top corners the site cord stands
        # further off the panel, and a missed projection left the cord sunk
        # inside the cushion there (a visible break in the welt)
        # The site cord's path is kept (it runs continuously round the rounded
        # corners); the thinner cord is lowered by the difference of the radii
        # towards the panel, so it sits as deep as before, only finer.
        q, ns, _, d = tree.find_nearest(Vector(centre[k]))
        far += d > 0.01
        new_c[k] = centre[k] - np.array(ns) * (BACK_WELT_R0 - WELT_R)
    mv = np.linalg.norm(new_c - centre, axis=1) * 1000
    kmax = int(np.argmax(mv))
    report.setdefault("back_welts", {})[wname] = {"vertices": len(centre), "centre_more_than_10mm_off": int(far),
                                                  "cord_moved_mm": {"median": round(float(np.median(mv)), 2), "p95": round(float(np.percentile(mv, 95)), 2),
                                                                    "max": round(float(mv[kmax]), 2), "max_at": centre[kmax].round(4).tolist()}}
    # where the lower front presses on the seat's back face, the cord is pressed
    # in (away from the seat surface, at least its radius + 0.3 mm)
    for k in range(len(new_c)):
        q = seat_tree.find_nearest(Vector(new_c[k]), 0.01)
        if q[0] is None:
            continue
        signed = (Vector(new_c[k]) - q[0]).dot(q[1])
        if signed < WELT_R + 0.0003:
            new_c[k] += np.array(q[1]) * (WELT_R + 0.0003 - signed)
    co1 = new_c + nv * WELT_R
    me = sme.copy()
    me.name = wname + ".v2"
    o = bpy.data.objects.new(wname + ".v2", me)
    col.objects.link(o)
    me.vertices.foreach_set("co", co1.ravel())
    for a in ("custom_normal", "sharp_edge", "sharp_face"):
        if a in me.attributes:
            me.attributes.remove(me.attributes[a])
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-5)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.update()
    return o


# ------------------------------------------------------------------ assemble
welts, backs, bwelts = {}, {}, {}
for name, b in seats.items():
    report.setdefault("uv_tiles_per_metre (expected 3.690)", {})[name] = uv_seat(b)
for name, b in seats.items():
    i = b["i"]
    press = [obj[f"back_cushion_{i + 1}"], obj[f"welt_back_cushion_{i + 1}_1"]]
    press += [seats[f"seat_cushion_{k + 1}"]["obj"] for k in (i - 1, i + 1) if 0 <= k < SEATS]
    if b["arm"]:
        press.append(obj[b["arm"]])
    welts[name], info = seat_welt(name, b, press)
    report.setdefault("seat_welts", {})[name] = info
for i in range(SEATS):
    n = f"back_cushion_{i + 1}"
    backs[n] = back_cushion(n)
    bwelts[n] = back_welt(f"welt_{n}_1", backs[n], bvh([seats[f"seat_cushion_{i + 1}"]["obj"], welts[f"seat_cushion_{i + 1}"]]))
for n in OLD:
    obj[n].hide_render = obj[n].hide_viewport = True

# ------------------------------------------------------------------ checks
new_parts = {**{n: b["obj"] for n, b in seats.items()}, **{f"welt_{n}": w for n, w in welts.items()},
             **backs, **{f"welt_{n}": w for n, w in bwelts.items()}}
fixed = ["deck", "back_frame", "arm_left", "arm_right", "welt_arm_left", "welt_arm_right"]
trees = {k: bvh([v]) for k, v in new_parts.items()}
trees.update({k: bvh([obj[k]]) for k in fixed})
inter = {}
keys = list(trees)
for a_ in range(len(keys)):
    for b_ in range(a_ + 1, len(keys)):
        ka, kb = keys[a_], keys[b_]
        if ka in fixed and kb in fixed:
            continue
        if kb == "welt_" + ka or ka == "welt_" + kb:
            continue
        c = len(trees[ka].overlap(trees[kb]))
        if c:
            inter[f"{ka} x {kb}"] = c
report["intersections (welt in its own cushion excluded)"] = inter or "none"


def where(ka, kb):
    """Centre of the overlapping triangles of part ka (world, m)."""
    o = new_parts.get(ka) or obj[ka]
    pairs = trees[ka].overlap(trees[kb])
    me = o.data
    pts = [o.matrix_world @ me.polygons[p].center for p, _ in pairs[:400]]
    a = np.array(pts)
    return {"min": a.min(0).round(4).tolist(), "max": a.max(0).round(4).tolist()}


report["intersections_where"] = {k: where(*k.split(" x ")) for k in inter}
# the same pairs in the site model, for reference
old_trees = {k: bvh([obj[k]]) for k in OLD + fixed}
old_inter = {}
for a_ in range(len(OLD + fixed)):
    for b_ in range(a_ + 1, len(OLD + fixed)):
        ka, kb = (OLD + fixed)[a_], (OLD + fixed)[b_]
        if (ka in fixed and kb in fixed) or kb == f"welt_{ka}_1" or ka == f"welt_{kb}_1":
            continue
        c = len(old_trees[ka].overlap(old_trees[kb]))
        if c:
            old_inter[f"{ka} x {kb}"] = c
report["intersections_in_the_site_model (reference)"] = old_inter or "none"


def box(objs):
    c = np.array([o.matrix_world @ Vector(v) for o in objs for v in o.bound_box])
    return c.min(0), c.max(0)


report["seats"] = {}
for name, b in seats.items():
    o_lo, o_hi = box([obj[name], obj[f"welt_{name}_1"]])
    n_lo, n_hi = box([b["obj"], welts[name]])
    report["seats"][name] = {"fit": b["fit"], "clearance_passes": b["clearance_passes"], "slot_x": [round(x, 4) for x in b["slot"]],
                             "box_difference_mm (min xyz, max xyz)": [round(float(x) * 1000, 1) for x in np.concatenate([n_lo - o_lo, n_hi - o_hi])],
                             "tris": sum(len(p.vertices) - 2 for p in b["obj"].data.polygons)}
# joints between new neighbours (mm), mid height, 10 / 30 cm behind the front
jt = {}
for i in range(SEATS - 1):
    a, c = trees[f"seat_cushion_{i + 1}"], trees[f"seat_cushion_{i + 2}"]
    xj = (seats[f"seat_cushion_{i + 1}"]["slot"][1] + seats[f"seat_cushion_{i + 2}"]["slot"][0]) / 2
    row = {}
    for y in (-0.42, -0.30, -0.10):
        for z in (0.03, 0.10, 0.17):
            ha = a.ray_cast(Vector((xj - 0.1, y, 0.26 + z)), Vector((1, 0, 0)), 0.2)
            hc = c.ray_cast(Vector((xj + 0.1, y, 0.26 + z)), Vector((-1, 0, 0)), 0.2)
            row[f"{y},{z}"] = round((hc[0].x - ha[0].x) * 1000, 1) if ha[0] and hc[0] else None
    jt[f"{i + 1}|{i + 2}"] = row
report["seat_joint_gaps_mm (y, z above deck)"] = jt
# back cushion over the new seat: gap between the seat top and the back cushion's underside
bc = {}
for i, (s_t, b_t, tag) in enumerate(
        [(trees[f"seat_cushion_{k + 1}"], trees[f"back_cushion_{k + 1}"], f"new {k + 1}") for k in range(SEATS)]
        + [(old_trees[f"seat_cushion_{k + 1}"], old_trees[f"back_cushion_{k + 1}"], f"site {k + 1}") for k in range(SEATS)]):
    xl, xr = seats[f"seat_cushion_{i % SEATS + 1}"]["slot"]
    gaps = []
    for x in np.linspace(xl + 0.06, xr - 0.06, 25):
        for y in np.linspace(0.136, 0.156, 6):
            hs = s_t.ray_cast(Vector((x, y, 1.0)), Vector((0, 0, -1)), 1.0)
            hb = b_t.ray_cast(Vector((x, y, hs[0].z + 0.0001)), Vector((0, 0, 1)), 0.1) if hs[0] else (None,)
            if hs[0] and hb[0]:
                gaps.append((hb[0].z - hs[0].z) * 1000)
    g = np.array(gaps)
    bc[tag] = {"samples": len(g), "min": round(float(g.min()), 2), "median": round(float(np.median(g)), 2),
                                   "p95": round(float(np.percentile(g, 95)), 2)} if len(g) else "no samples"
report["back_cushion_on_seat_gap_mm"] = bc
lo_all, hi_all = box([o for o in obj if o.type == "MESH" and not o.hide_render and o.name not in ("Cyclorama",)])
report["overall_cm"] = {"width": round((hi_all[0] - lo_all[0]) * 100, 2), "depth": round((hi_all[1] - lo_all[1]) * 100, 2),
                        "height": round(hi_all[2] * 100, 2)}
for k, v in report.items():
    say(k, v)

scene.camera = obj["One - overall"]
bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / f"cushions_v2{SUFFIX}_check.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
say("saved", TARGET.name)
if "--no-render" in args:
    raise SystemExit(0)

# ------------------------------------------------------------------ before / after renders (same cameras, light, material)
cams = {"overall": obj["One - overall"], "seat_closeup": obj["One - seat close-up"], "seat_edge": obj["One - seat edge"]}
b_lo, b_hi = box([obj["back_cushion_1"]])
bcen = (b_lo + b_hi) / 2


def camera(name, loc, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


cams["back_closeup"] = camera("One - back close-up", (bcen[0] + 0.45, -0.95, 0.95), (bcen[0] + 0.05, 0.12, 0.52), 45)
RENDERS.mkdir(parents=True, exist_ok=True)
scene.render.resolution_percentage = int(arg("--res", 100))
scene.cycles.samples = int(arg("--samples", 128))


def show(new):
    for n in OLD:
        obj[n].hide_render = new
    for o in new_parts.values():
        o.hide_render = not new


def load(p):
    im = bpy.data.images.load(str(p), check_existing=False)
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)


(RENDERS / "side_by_side").mkdir(exist_ok=True)
only = arg("--only")
for tag, cam in cams.items():
    if only and tag not in only.split(","):
        continue
    scene.camera = cam
    for state in ("before", "after"):
        show(state == "after")
        scene.render.filepath = str(RENDERS / f"{tag}_{state}.png")
        t = time.time()
        bpy.ops.render.render(write_still=True)
        say("rendered", tag, state, round(time.time() - t, 1), "s")
    A, B = load(RENDERS / f"{tag}_before.png"), load(RENDERS / f"{tag}_after.png")
    img = np.concatenate([A, np.ones((A.shape[0], 12, 4), dtype=np.float32), B], 1)
    im = bpy.data.images.new(tag, img.shape[1], img.shape[0], alpha=False)
    im.pixels.foreach_set(img.ravel())
    im.filepath_raw = str(RENDERS / "side_by_side" / f"{tag}__before_vs_after.png")
    im.file_format = "PNG"
    im.save()
show(True)
say("FORMA_ONE_CUSHIONS_V2_OK (renders; the saved master has the new cushions visible)")
