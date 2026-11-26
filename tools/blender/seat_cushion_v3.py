"""Forma Studio - Forma Corner: seat cushion v3 PROTOTYPE (new mesh, clay only).

The v1.1 / v2 seat cushion is the site's rounded block (28 flat segments, a
24 mm edge roll of a few segments) subdivided twice and then deformed in three
layers (site reshape, v1.1, v2). Its rows follow the old box, not the shape we
want, so v3 is NOT another deformation: it is a NEW mesh built from a few
shape parameters. Same width, depth and bottom plane as seat_cushion_2.v1_1.

Construction (a lofted surface of revolution around the cushion centre):
  * plan outline: superellipse (exponent PLAN_N) = naturally rounded corners,
    plus a slight plan convexity of every face;
  * meridian for every direction: flat bottom -> bottom roll -> side wall with
    a gentle outward belly that is drawn in again at the seam -> soft edge at
    the seam -> top that rises with a filled centre (1 - s^TOP_P), not a dome;
  * corners of the meridian are rounded by smoothing along its length;
  * finally x/y are rescaled so the width and depth match v1.1 exactly and the
    bottom is put back exactly on the v1.1 bottom plane.
No fabric, folds, welt or texture: one matte grey material.

Source: forma_corner_lighting_v2.blend (never written). Saves
forma_corner_seat_v3.blend: v3 is placed in the cushion's slot but HIDDEN, so
the sofa itself is unchanged. Comparison render: v1.1 vs v3, same camera,
soft light and grey material (render setup is not saved).

  --out DIR --res PCT --samples N
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SRC = OUT / "forma_corner_lighting_v2.blend"
TARGET = OUT / "forma_corner_seat_v3.blend"
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


# ------------------------------------------------------------------ shape parameters
PLAN_N = 10.0         # superellipse exponent: 2 = ellipse, large = box; 10 = natural soft corners
PLAN_BULGE = 0.004    # plan convexity of each face at its middle (m)
SEAM_H = 0.158        # side wall height, bottom plane -> seam (m)
TOP_CROWN = 0.028     # top centre above the seam (m); top ends at the v1.1 height
TOP_P = 4.0           # top profile 1 - s^P: higher = fuller centre, softer fall only near the seam
WALL_BELLY = 0.007    # outward belly of the walls at ~55 % height (m)
BOTTOM_R = 0.012      # bottom roll (m)
SEAM_SOFT = 0.009     # rounding of the seam edge (m)
M, N = 384, 360       # directions around, samples along each meridian

bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
ref = obj["seat_cushion_2.v1_1"]
ref_welt = obj["welt_seat_cushion_2_1.v1_1"]


def world_co(o):
    me = o.data
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    a = a.reshape(-1, 3)
    mw = np.array(o.matrix_world)
    return a @ mw[:3, :3].T + mw[:3, 3]


rc = world_co(ref)
lo, hi = rc.min(0), rc.max(0)
cen = (lo + hi) / 2
A, B = (hi - lo)[0] / 2, (hi - lo)[1] / 2
Z0 = lo[2]
report = {"source": SRC.name, "reference": ref.name,
          "reference_size_cm": [round(float(x) * 100, 2) for x in (hi - lo)]}

# ------------------------------------------------------------------ 1) can the old mesh steer the shape?
me = ref.data
ev = np.empty(len(me.edges) * 2, dtype=np.int64)
me.edges.foreach_get("vertices", ev)
ev = ev.reshape(-1, 2)
vn = np.empty(len(me.vertices) * 3)
me.vertex_normals.foreach_get("vector", vn)
vn = vn.reshape(-1, 3)
L = np.linalg.norm(rc[ev[:, 0]] - rc[ev[:, 1]], axis=1)
nz = (vn[ev[:, 0], 2] + vn[ev[:, 1], 2]) / 2
groups = {"top (n.z>0.95)": nz > 0.95, "edge roll (0.2<n.z<0.95)": (nz > 0.2) & (nz < 0.95),
          "walls (|n.z|<0.2)": np.abs(nz) < 0.2}
report["v1_1_mesh"] = {"vertices": len(me.vertices), "faces": len(me.polygons)}
for k, m in groups.items():
    report["v1_1_mesh"][k] = {"edges": int(m.sum()), "median_edge_mm": round(float(np.median(L[m])) * 1000, 2),
                              "max_edge_mm": round(float(L[m].max()) * 1000, 2)}
# The edge roll: how many distinct rows of vertices across it (front, mid x)?
sel = (np.abs(rc[:, 0] - cen[0]) < 0.002) & (rc[:, 1] < cen[1]) & (vn[:, 2] > 0.2) & (vn[:, 2] < 0.95)
report["v1_1_mesh"]["rows_across_front_edge_roll"] = int(len(np.unique(np.round(rc[sel, 2], 4))))

# ------------------------------------------------------------------ 2) new mesh
def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# plan outline (unit superellipse resampled by arclength, then face convexity)
# polar form r(phi) is smooth everywhere (the cos^(2/n) form has gaps at the axes)
def polar(phi):
    r = (np.abs(np.cos(phi) / A) ** PLAN_N + np.abs(np.sin(phi) / B) ** PLAN_N) ** (-1 / PLAN_N)
    return r * np.cos(phi), r * np.sin(phi)


t = np.linspace(0, 2 * math.pi, 200000, endpoint=False)
ox, oy = polar(t)
seg = np.hypot(np.diff(ox, append=ox[0]), np.diff(oy, append=oy[0]))
s_cum = np.concatenate([[0], np.cumsum(seg)[:-1]])
ts = np.interp(np.linspace(0, s_cum[-1] + seg[-1], M, endpoint=False), s_cum, t)
ox, oy = polar(ts)
# outward normal of the outline: gradient of |x/A|^n + |y/B|^n
nx = np.sign(ox) * np.abs(ox / A) ** (PLAN_N - 1) / A
ny = np.sign(oy) * np.abs(oy / B) ** (PLAN_N - 1) / B
nl = np.hypot(nx, ny)
nx, ny = nx / nl, ny / nl
conv = PLAN_BULGE * (np.abs(ny) * np.clip(1 - (ox / A) ** 2, 0, 1) + np.abs(nx) * np.clip(1 - (oy / B) ** 2, 0, 1))
ox, oy = ox + nx * conv, oy + ny * conv
R_out = np.hypot(ox, oy)          # distance centre -> outline per direction (m)


def meridian(Rm):
    """2D meridian (radial distance in m, z above the bottom) for an outline at Rm."""
    pts = []
    # bottom, centre -> outline
    for r in np.linspace(0, Rm, 220):
        pts.append((r, 0.0))
    # wall, bottom -> seam, with a belly that is drawn in again at the seam
    for z in np.linspace(0, SEAM_H, 160)[1:]:
        tau = z / SEAM_H
        belly = np.sin(math.pi * np.clip((tau - 0.02) / 0.93, 0, 1)) ** 1.4
        pts.append((Rm + WALL_BELLY * belly, z))
    # top, seam -> centre: filled centre, soft fall towards the seam
    for r in np.linspace(Rm, 0, 260)[1:]:
        s = r / Rm
        pts.append((r, SEAM_H + TOP_CROWN * (1 - s ** TOP_P)))
    p = np.array(pts)
    # round the two corners: Gaussian smoothing along arclength (ends fixed)
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    u = np.linspace(0, d[-1], 1600)
    q = np.stack([np.interp(u, d, p[:, 0]), np.interp(u, d, p[:, 1])], 1)
    du = u[1] - u[0]
    out = q.copy()
    for (zc, sig) in ((0.0, BOTTOM_R * 0.55), (SEAM_H, SEAM_SOFT * 0.55)):
        k = int(4 * sig / du)
        ker = np.exp(-0.5 * (np.arange(-k, k + 1) * du / sig) ** 2)
        ker /= ker.sum()
        sm = np.stack([np.convolve(np.pad(q[:, i], k, mode="edge"), ker, mode="valid") for i in range(2)], 1)
        # apply only around that corner
        corner_u = u[np.argmin(np.hypot(q[:, 0] - Rm, q[:, 1] - zc))]
        w = np.exp(-0.5 * ((u - corner_u) / (3 * sig)) ** 2)[:, None]
        out = out * (1 - w) + sm * w
    out[:, 1] = np.maximum(out[:, 1], 0.0)        # bottom stays a plane
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
    uu = np.linspace(0, d[-1], N)
    return np.stack([np.interp(uu, d, out[:, 0]), np.interp(uu, d, out[:, 1])], 1)


verts = np.zeros((M, N, 3))
for i in range(M):
    mer = meridian(R_out[i])
    dirx, diry = ox[i] / R_out[i], oy[i] / R_out[i]
    verts[i, :, 0] = mer[:, 0] * dirx
    verts[i, :, 1] = mer[:, 0] * diry
    verts[i, :, 2] = mer[:, 1]
inner = verts[:, 1:-1, :]                          # drop the two poles (centre points)
vlist = inner.reshape(-1, 3)
bot_pole = np.array([[0, 0, 0.0]])
top_pole = np.array([[0, 0, verts[0, -1, 2]]])
allv = np.vstack([vlist, bot_pole, top_pole])
# exact width / depth and bottom plane of v1.1
ext = allv.max(0) - allv.min(0)
allv[:, 0] *= (2 * A) / ext[0]
allv[:, 1] *= (2 * B) / ext[1]
allv[:, 0] += cen[0] - (allv[:, 0].max() + allv[:, 0].min()) / 2
allv[:, 1] += cen[1] - (allv[:, 1].max() + allv[:, 1].min()) / 2
allv[:, 2] += Z0
n_in = N - 2
faces = []
idx = lambda i, j: (i % M) * n_in + j  # noqa: E731
for i in range(M):
    for j in range(n_in - 1):
        faces.append((idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)))
bp, tp = M * n_in, M * n_in + 1
for i in range(M):
    faces.append((bp, idx(i + 1, 0), idx(i, 0)))
    faces.append((tp, idx(i, n_in - 1), idx(i + 1, n_in - 1)))
mesh = bpy.data.meshes.new("seat_cushion_2.v3")
mesh.from_pydata(allv.tolist(), [], faces)
mesh.validate()
bm = bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
bm.to_mesh(mesh)
bm.free()
mesh.shade_smooth()
v3 = bpy.data.objects.new("seat_cushion_2.v3", mesh)
col = bpy.data.collections.new("Seat cushion v3 (prototype, hidden)")
next(c for c in bpy.data.collections if c.name.startswith("Forma Corner")).children.link(col)
col.objects.link(v3)
clay = bpy.data.materials.new("Clay grey (shape check)")
pb = clay.node_tree.nodes["Principled BSDF"]
pb.inputs["Base Color"].default_value = (0.32, 0.32, 0.32, 1)
pb.inputs["Roughness"].default_value = 0.85
pb.inputs["Specular IOR Level"].default_value = 0.25
v3.data.materials.append(clay)

nc = np.array(allv)
report["v3_mesh"] = {"vertices": len(mesh.vertices), "faces": len(mesh.polygons),
                     "size_cm": [round(float(x) * 100, 2) for x in (nc.max(0) - nc.min(0))],
                     "bottom_z_mm": round(float(nc[:, 2].min()) * 1000, 2), "ref_bottom_z_mm": round(float(Z0) * 1000, 2),
                     "top_z_mm": round(float(nc[:, 2].max()) * 1000, 1), "ref_top_z_mm": round(float(hi[2]) * 1000, 1),
                     "params": {"plan_n": PLAN_N, "plan_bulge_mm": PLAN_BULGE * 1000, "wall_mm": SEAM_H * 1000,
                                "crown_mm": TOP_CROWN * 1000, "top_p": TOP_P, "belly_mm": WALL_BELLY * 1000,
                                "bottom_r_mm": BOTTOM_R * 1000, "seam_soft_mm": SEAM_SOFT * 1000}}
# top profile across and front-to-back (max z in bins)


from mathutils.bvhtree import BVHTree  # noqa: E402


def tree(o):
    bmx = bmesh.new()
    bmx.from_mesh(o.data)
    bmx.transform(o.matrix_world)
    tr = BVHTree.FromBMesh(bmx)
    bmx.free()
    return tr


trees = {"v1_1": tree(ref), "v3": tree(v3)}


def prof(tr, axis, n=13):
    """Top height (mm) by rays from above along the centre line; None = off the cushion."""
    out = []
    for f in np.linspace(-0.98, 0.98, n):
        p = cen.copy()
        p[axis] += f * (A if axis == 0 else B)
        hit = tr.ray_cast(Vector((p[0], p[1], 1.0)), Vector((0, 0, -1)), 2.0)
        out.append(round(hit[0].z * 1000, 1) if hit[0] is not None else None)
    return out


report["top_profile_across_mm"] = {k: prof(t_, 0) for k, t_ in trees.items()}
report["top_profile_front_to_back_mm"] = {k: prof(t_, 1) for k, t_ in trees.items()}


def wall(tr, axis, sign, n=9):
    """How far the wall stands out (mm) at heights 10..90 %, measured at the face middle."""
    out = []
    for f in np.linspace(0.1, 0.9, n):
        z = Z0 + f * 0.158
        o_ = Vector((cen[0], cen[1], z))
        d_ = Vector((sign if axis == 0 else 0, sign if axis == 1 else 0, 0))
        far = o_ + d_ * 2.0
        hit = tr.ray_cast(far, -d_, 3.0)
        out.append(round(((hit[0] - o_).length - (A if axis == 0 else B)) * 1000, 1) if hit[0] is not None else None)
    return out


report["front_wall_vs_box_mm_10_to_90pct"] = {k: wall(t_, 1, -1) for k, t_ in trees.items()}
report["side_wall_vs_box_mm_10_to_90pct"] = {k: wall(t_, 0, -1) for k, t_ in trees.items()}
for k, v in report.items():
    say(k, v)

v3.hide_render = True
v3.hide_viewport = True
bpy.ops.wm.save_as_mainfile(filepath=str(TARGET), compress=True)
(OUT / "seat_v3_check.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
say("saved", TARGET.name, "(v3 hidden; sofa unchanged)")

# ------------------------------------------------------------------ comparison (not saved)
dst = Path(arg("--out", str(OUT / "renders" / "seat_v3")))
dst.mkdir(parents=True, exist_ok=True)
STUDIO = {"Cyclorama", "Backdrop (side view)"}
for o in obj:
    if o.type in ("MESH", "LIGHT") and o.name not in STUDIO:
        o.hide_render = True
lift = -float(Z0)
for o in (ref, ref_welt, v3):
    o.location.z += lift
v3.hide_viewport = False
scene.view_layers[0].material_override = clay
k_e, f_e, w_s, expo = [float(x) for x in arg("--light", "260,80,0.3,-0.6").split(",")]
aim = Vector((cen[0], cen[1] - 0.02, (hi[2] - lo[2]) * 0.55))


def area(name, loc, size, size_y, energy):
    dl = bpy.data.lights.new(name, "AREA")
    dl.shape, dl.size, dl.size_y, dl.energy = "RECTANGLE", size, size_y, energy
    o = bpy.data.objects.new(name, dl)
    o.location = loc
    o.rotation_euler = (aim - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(o)


area("v3 - key", (-1.80, 0.35, 1.25), 1.6, 1.2, k_e)
area("v3 - fill", (1.5, -1.8, 0.55), 2.0, 1.4, f_e)
bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs[1].default_value = w_s
scene.view_settings.exposure = expo
backdrop = bpy.data.materials.new("Backdrop light grey (shape check)")
bb = backdrop.node_tree.nodes["Principled BSDF"]
bb.inputs["Base Color"].default_value = (0.13, 0.13, 0.13, 1)
bb.inputs["Roughness"].default_value = 0.95
# the override would make the backdrop the same grey as the cushion: keep it lighter
scene.view_layers[0].material_override = None
for o in (ref, ref_welt, v3):
    for s in o.material_slots:
        s.material = clay
for nme in STUDIO:
    for s in obj[nme].material_slots:
        s.material = backdrop
cd = bpy.data.cameras.new("v3 - camera")
cd.lens = 65
cam = bpy.data.objects.new("v3 - camera", cd)
scene.collection.objects.link(cam)
direction = (aim - Vector((cen[0] - 1.05, cen[1] - 1.55, 0.95))).normalized()
pts = [Vector(p) + Vector((0, 0, lift)) for p in rc[::40]]
rx, ry = 1200, 800
scene.render.resolution_x, scene.render.resolution_y = rx, ry
half_w = cd.sensor_width / 2 / cd.lens
half_h = half_w * ry / rx


def fit(dd):
    cam.location = aim - direction * dd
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
scene.render.resolution_percentage = int(arg("--res", 100))
scene.cycles.samples = int(arg("--samples", 48))
for tag, show in (("v1_1", (ref, ref_welt)), ("v3", (v3,))):
    for o in (ref, ref_welt, v3):
        o.hide_render = o not in show
    bpy.context.view_layer.update()
    scene.render.filepath = str(dst / f"seat_cushion_{tag}_clay.png")
    bpy.ops.render.render(write_still=True)
    say("rendered", scene.render.filepath)
say("FORMA_SEAT_V3_OK (render setup not saved)")
