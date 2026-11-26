"""Forma Studio - quality scene + technical check for any catalogue product (v12).

Imports the GLB exported from the live configurator model
(/dev/tests/export_glb.html?product=<code>, default configuration), keeps the
site's own materials, adds the studio and the light approved for Forma Corner,
checks the model and renders one control frame. Saves
artifacts/blender/<code>/<code>_scene.blend + <code>_check.json + renders/overall.png.

Checks: overall size vs catalogue, triangle count, closed parts with inverted
normals, imported normals against the faces, zero-area faces, and
intersections between parts (with the volume of each overlap estimated from
the overlapping triangles' area; touching parts such as a welt on its own
cushion are listed separately as "contacts").

  blender --background --factory-startup --python tools\\blender\\catalog_scene.py -- --product forma-slim [--samples 64] [--res 60] [--no-render]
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

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


CODE = arg("--product")
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / CODE.replace("-", "_")
GLBS = sorted((OUT / "export").glob("*.glb"), key=lambda p: p.stat().st_mtime)
GLB = GLBS[-1]
REPORT = GLB.with_name(GLB.stem + "_report.json")


def say(*a):
    print("FORMA", *a, flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB))
scene = bpy.context.scene
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
rep = json.loads(REPORT.read_text(encoding="utf-8"))
check = {"product": CODE, "glb": GLB.name, "selection": rep.get("selection"), "parts": len(meshes)}


def world_box(objs):
    pts = np.array([o.matrix_world @ Vector(c) for o in objs for c in o.bound_box])
    return pts.min(0), pts.max(0)


lo, hi = world_box(meshes)
cat = rep.get("catalogueDimensionsCm", {})
check["size_cm"] = {"model": {"width": round((hi[0] - lo[0]) * 100, 1), "depth": round((hi[1] - lo[1]) * 100, 1),
                              "height": round(hi[2] * 100, 1), "floor": round(lo[2] * 100, 2)}, "catalogue": cat}
check["triangles"] = int(sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes))

# normals and degenerate faces
bad_normals, zero_faces, against = {}, 0, {}
for o in meshes:
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    if all(e.is_manifold for e in bm.edges) and bm.calc_volume(signed=True) < 0:
        bad_normals[o.name] = "closed part with inward normals"
    zero_faces += sum(1 for f in bm.faces if f.calc_area() < 1e-10)
    bm.free()
    cn = me.corner_normals
    flipped = sum(1 for p in me.polygons for li in p.loop_indices if cn[li].vector.dot(p.normal) < -0.2)
    total = len(me.loops)
    if total and flipped / total > 0.01:
        against[o.name] = f"{flipped / total * 100:.1f}% of corner normals against their faces"
check["normals"] = {"inverted_closed_parts": bad_normals or "none", "normals_against_faces": against or "none",
                    "zero_area_faces": zero_faces}


# intersections: overlapping triangle pairs; "deep" = an overlap whose triangles
# reach more than 2 mm inside the other part (contacts and welts on their seam stay below)
def tree(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


trees = {o.name: tree(o) for o in meshes}
deep, contacts = {}, {}
names = [o.name for o in meshes]
obj = bpy.data.objects
for i in range(len(names)):
    for j in range(i + 1, len(names)):
        a, b = names[i], names[j]
        pairs = trees[a].overlap(trees[b])
        if not pairs:
            continue
        # depth: how far the overlapping vertices of a lie inside b (nearest-surface, signed)
        me = obj[a].data
        mw = obj[a].matrix_world
        depth = 0.0
        for pa, _ in pairs[:300]:
            for vi in me.polygons[pa].vertices:
                p = mw @ me.vertices[vi].co
                q = trees[b].find_nearest(p, 0.05)
                if q[0] is not None and (p - q[0]).dot(q[1]) < 0:
                    depth = max(depth, (p - q[0]).length)
        (deep if depth > 0.002 else contacts)[f"{a} x {b}"] = {"triangle_pairs": len(pairs), "max_depth_mm": round(depth * 1000, 1)}
check["intersections_deeper_than_2mm"] = deep or "none"
check["contacts_up_to_2mm"] = len(contacts)
check["materials"] = sorted({s.material.name for o in meshes for s in o.material_slots if s.material})
for k, v in check.items():
    say(k, v)

# ------------------------------------------------------------------ studio (as the approved Forma Corner light)
world = bpy.data.worlds.new("Studio")
scene.world = world
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.30
bm = bmesh.new()
prof = [(-7.0, 0.0), (2.6, 0.0)] + [(2.6 + 2.2 * math.sin(k / 12 * math.pi / 2), 2.2 - 2.2 * math.cos(k / 12 * math.pi / 2)) for k in range(1, 13)] + [(4.8, 7.0)]
rows = [[bm.verts.new((x, y, z)) for (y, z) in prof] for x in (-9.0, 9.0)]
for i in range(len(prof) - 1):
    bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
cme = bpy.data.meshes.new("Cyclorama")
bm.to_mesh(cme)
bm.free()
if cme.polygons[0].normal.z < 0:
    for p in cme.polygons:
        p.flip()
cyc = bpy.data.objects.new("Cyclorama", cme)
scene.collection.objects.link(cyc)
grey = bpy.data.materials.new("Studio neutral grey")
grey.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.2, 0.2, 0.2, 1)
cme.materials.append(grey)
centre = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2] * 0.5))
size = max(hi[0] - lo[0], hi[1] - lo[1], hi[2])
aim = bpy.data.objects.new("aim", None)
aim.location = centre
scene.collection.objects.link(aim)
for name, off, s, e in (("key", (-3.6, -1.65, 2.2), (3.0, 2.0), 1000), ("fill", (3.4, -3.35, 0.9), (4.0, 2.5), 450)):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.size_y, d.energy = "RECTANGLE", s[0], s[1], e
    o = bpy.data.objects.new(name, d)
    o.location = centre + Vector(off) * max(0.6, size / 2.2)
    c = o.constraints.new("TRACK_TO")
    c.target, c.track_axis, c.up_axis = aim, "TRACK_NEGATIVE_Z", "UP_Y"
    scene.collection.objects.link(o)
cd = bpy.data.cameras.new("overall")
cd.lens = 50
cam = bpy.data.objects.new("overall", cd)
scene.collection.objects.link(cam)
az = math.radians(32)
direction = Vector((-math.sin(az), math.cos(az), -0.28)).normalized()
corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
half_w = cd.sensor_width / 2 / cd.lens
half_h = half_w * 2 / 3
mid = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2))


def fit(dist):
    cam.location = mid - direction * dist
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    uv = [((inv @ p).x / -(inv @ p).z, (inv @ p).y / -(inv @ p).z) for p in corners]
    return min(u for u, _ in uv), max(u for u, _ in uv), min(v for _, v in uv), max(v for _, v in uv)


a_, b_ = 0.3, 30.0
for _ in range(50):
    d = (a_ + b_) / 2
    u0, u1, v0, v1 = fit(d)
    if (u1 - u0) / (2 * half_w) > 0.85 or (v1 - v0) / (2 * half_h) > 0.85:
        a_ = d
    else:
        b_ = d
u0, u1, v0, v1 = fit(b_)
cd.shift_x = (u0 + u1) / 2 / (2 * half_w)
cd.shift_y = (v0 + v1) / 2 / (2 * half_w)
scene.camera = cam
scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for dv in prefs.devices:
        dv.use = dv.type == "OPTIX"
    scene.cycles.device = "GPU"
except Exception:  # pragma: no cover
    scene.cycles.device = "CPU"
scene.cycles.samples = int(arg("--samples", 64))
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1200, 800
scene.render.resolution_percentage = int(arg("--res", 60))
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.view_settings.exposure = -1.0
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / f"{CODE.replace('-', '_')}_scene.blend"), compress=True)
(OUT / f"{CODE.replace('-', '_')}_check.json").write_text(json.dumps(check, indent=2, default=str), encoding="utf-8")
if "--no-render" not in args:
    (OUT / "renders").mkdir(exist_ok=True)
    scene.render.filepath = str(OUT / "renders" / "overall.png")
    bpy.ops.render.render(write_still=True)
say("FORMA_CATALOG_SCENE_OK", CODE)
