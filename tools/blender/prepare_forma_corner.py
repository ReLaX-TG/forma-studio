"""Forma Studio - Forma Corner baseline scene in Blender.

Imports the GLB exported from the live three.js model (tests/browser/export_glb.js),
checks it, organises the parts, adds a neutral studio, lights and cameras,
renders control images and saves artifacts/blender/forma_corner/forma_corner_baseline.blend.
The model itself is not changed (no remeshing, no smoothing, no new materials
on the sofa).

Run from the project folder (FormaStudio):

  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup ^
      --python tools\\blender\\prepare_forma_corner.py -- [--samples 128] [--no-render]

Axes: glTF is +Y up and the sofa faces +Z; Blender's importer turns that into
+Z up with the sofa facing -Y (Blender's "Front" view). The chaise stays on +X:
on the viewer's right when facing the sofa.
"""
import json
import math
import sys
import time
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
EXPORT = OUT / "export"
GLB = EXPORT / "forma_corner_right_linen_ivory_walnut_cone.glb"
EXPORT_REPORT = EXPORT / "forma_corner_right_linen_ivory_walnut_cone_report.json"
RENDERS = OUT / "renders"
BLEND = OUT / "forma_corner_baseline.blend"

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SAMPLES = int(args[args.index("--samples") + 1]) if "--samples" in args else 128
DO_RENDER = "--no-render" not in args

# Catalogue (app/seed.py, chaise right, walnut cone legs 15 cm): 262 x 160 x (64 + 15) cm.
CATALOGUE_CM = {"width": 262, "depth": 160, "height": 79}
EXPECTED = {
    "Seat cushions": ["seat_cushion_1", "seat_cushion_2", "chaise_cushion"],
    "Back cushions": ["back_cushion_1", "back_cushion_2", "back_cushion_3"],
    "Arms": ["arm_left", "arm_right"],
    "Base and back panel": ["base_1", "base_2", "back_panel"],
    "Welts": ["welt_seat_cushion_1_1", "welt_seat_cushion_2_1", "welt_chaise_cushion_1",
              "welt_back_cushion_1_1", "welt_back_cushion_2_1", "welt_back_cushion_3_1"],
    "Frame": ["frame_wood"],
    "Legs": [f"leg_{i}" for i in range(1, 9)],
}

log = []


def say(*a):
    msg = " ".join(str(x) for x in a)
    log.append(msg)
    print("FORMA", msg, flush=True)


def world_bbox(objs):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
    return lo, hi


# ---------------------------------------------------------------- import
bpy.ops.wm.read_factory_settings(use_empty=True)
if not GLB.exists():
    raise SystemExit(f"GLB not found: {GLB} - run tests/browser/export_glb.html first")
t0 = time.time()
bpy.ops.import_scene.gltf(filepath=str(GLB))
say(f"imported {GLB.name} in {time.time() - t0:.1f}s")

meshes = {o.name: o for o in bpy.data.objects if o.type == "MESH"}
check = {"glb": str(GLB.relative_to(ROOT)), "blender": bpy.app.version_string}

# ---------------------------------------------------------------- parts
missing = [n for names in EXPECTED.values() for n in names if n not in meshes]
extra = [n for n in meshes if n not in {x for v in EXPECTED.values() for x in v}]
check["parts"] = {"found": len(meshes), "missing": missing, "unexpected": extra}
say(f"parts: {len(meshes)} meshes, missing={missing}, unexpected={extra}")

# Collections: one per kind of part (objects are moved, not changed).
root_col = bpy.data.collections.new("Forma Corner (baseline)")
bpy.context.scene.collection.children.link(root_col)
for title, names in EXPECTED.items():
    col = bpy.data.collections.new(title)
    root_col.children.link(col)
    for n in names:
        o = meshes.get(n)
        if not o:
            continue
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)
# The importer's empty collection (if any) is left as it is.

# ---------------------------------------------------------------- size and orientation
lo, hi = world_bbox(meshes.values())
dims_cm = {"width": round((hi.x - lo.x) * 100, 2), "depth": round((hi.y - lo.y) * 100, 2),
           "height": round(hi.z * 100, 2), "floor": round(lo.z * 100, 3)}
dev = {k: round(dims_cm[k] - CATALOGUE_CM[k], 2) for k in CATALOGUE_CM}
check["dimensions_cm"] = {"model": dims_cm, "catalogue": CATALOGUE_CM, "difference": dev,
                          "unit_scale": bpy.context.scene.unit_settings.scale_length}
say(f"size cm {dims_cm} vs catalogue {CATALOGUE_CM} (diff {dev})")


def centre(name):
    a, b = world_bbox([meshes[name]])
    return (a + b) / 2, a, b


chaise_c, chaise_lo, _ = centre("chaise_cushion")
seat_c, seat_lo, _ = centre("seat_cushion_1")
back_c, _, _ = centre("back_cushion_2")
orient = {
    "chaise_on_plus_x (viewer's right from the front)": chaise_c.x > 0,
    "chaise_reaches_further_to_the_front (-Y)": chaise_lo.y < seat_lo.y - 0.3,
    "back_cushions_behind_the_seats (+Y)": back_c.y > seat_c.y,
    "standing_on_the_floor (z = 0)": abs(lo.z) < 0.001,
    "z_up": hi.z > 0.5 and hi.z < 1.0,
}
check["orientation"] = orient
say(f"orientation {orient}")

# Shape: every part's box against the export report (three.js x, y, z -> Blender x, -z, y).
report = json.loads(EXPORT_REPORT.read_text(encoding="utf-8"))
worst = 0.0
for p in report["parts"]:
    o = meshes.get(p["name"])
    if not o:
        continue
    a, b = world_bbox([o])
    tmin, tmax = p["bboxCm"]["min"], p["bboxCm"]["max"]
    exp_lo = (tmin[0], -tmax[2], tmin[1])
    exp_hi = (tmax[0], -tmin[2], tmax[1])
    for i in range(3):
        worst = max(worst, abs(a[i] * 100 - exp_lo[i]), abs(b[i] * 100 - exp_hi[i]))
check["shape_vs_export_max_box_difference_cm"] = round(worst, 3)
say(f"shape: largest part-box difference vs export {worst:.3f} cm")

# ---------------------------------------------------------------- normals
normals = {}
for name, o in meshes.items():
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    closed = all(e.is_manifold for e in bm.edges)
    vol = bm.calc_volume(signed=True)
    bm.free()
    # Imported custom (split) normals against the face normals.
    flipped = 0
    total = 0
    cn = me.corner_normals
    for poly in me.polygons:
        fn = poly.normal
        for li in poly.loop_indices:
            total += 1
            if cn[li].vector.dot(fn) < 0:
                flipped += 1
    normals[name] = {"closed": closed, "signed_volume_l": round(vol * 1000, 3), "outward": vol > 0,
                     "custom_normals_against_faces_pct": round(100 * flipped / max(total, 1), 3),
                     "custom_normals": me.has_custom_normals}
bad = {n: v for n, v in normals.items() if (v["closed"] and not v["outward"]) or v["custom_normals_against_faces_pct"] > 1}
check["normals"] = {"per_part": normals, "problems": bad}
say(f"normals: {len(bad)} part(s) with inverted or conflicting normals: {list(bad)}")

# ---------------------------------------------------------------- materials
mats = {}
for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    nodes = m.node_tree.nodes
    imgs = [n.image.name + f" {n.image.size[0]}x{n.image.size[1]}" for n in nodes if n.type == "TEX_IMAGE" and n.image]
    uses_vcol = any(n.type in {"VERTEX_COLOR", "ATTRIBUTE"} for n in nodes)
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    mats[m.name] = {
        "images": imgs,
        "vertex_colour_used": uses_vcol,
        "sheen_weight": round(bsdf.inputs["Sheen Weight"].default_value, 3) if bsdf and "Sheen Weight" in bsdf.inputs else None,
        "coat_weight": round(bsdf.inputs["Coat Weight"].default_value, 3) if bsdf and "Coat Weight" in bsdf.inputs else None,
        "users": m.users,
    }
check["materials"] = mats
vcols = {n: [a.name for a in o.data.color_attributes] for n, o in meshes.items()}
check["vertex_colour_attributes"] = {n: v for n, v in vcols.items() if v}
say(f"materials: {json.dumps(mats)}")

# ---------------------------------------------------------------- studio
scene = bpy.context.scene
world = bpy.data.worlds.new("Studio")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.75, 0.75, 0.75, 1)
bg.inputs["Strength"].default_value = 0.35

# Seamless cyclorama: floor curving up into a back wall (neutral warm grey).
bm = bmesh.new()
prof = [(-7.0, 0.0), (2.6, 0.0)]
R = 2.2
for k in range(1, 13):
    a = (k / 12) * (math.pi / 2)
    prof.append((2.6 + R * math.sin(a), R - R * math.cos(a)))
prof.append((2.6 + R, 7.0))
rows = []
for x in (-9.0, 9.0):
    rows.append([bm.verts.new((x, y, z)) for (y, z) in prof])
for i in range(len(prof) - 1):
    bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
cyc_me = bpy.data.meshes.new("Cyclorama")
bm.to_mesh(cyc_me)
bm.free()
for p in cyc_me.polygons:
    p.use_smooth = True
cyc = bpy.data.objects.new("Cyclorama", cyc_me)
studio = bpy.data.collections.new("Studio")
scene.collection.children.link(studio)
studio.objects.link(cyc)
cyc_mat = bpy.data.materials.new("Studio grey")
cyc_mat.use_nodes = True
p = cyc_mat.node_tree.nodes["Principled BSDF"]
p.inputs["Base Color"].default_value = (0.5, 0.49, 0.475, 1)
p.inputs["Roughness"].default_value = 0.85
cyc.data.materials.append(cyc_mat)
# Make sure the floor faces up.
if cyc.data.polygons[0].normal.z < 0:
    for poly in cyc.data.polygons:
        poly.flip()
# A second, plain backdrop for the side view (the cyclorama curves up behind
# the sofa only), so the side camera does not look past the studio's edge.
bpy.ops.mesh.primitive_plane_add(size=1)
side_wall = bpy.context.active_object
side_wall.name = "Backdrop (side view)"
side_wall.scale = (16.0, 8.0, 1.0)
side_wall.rotation_euler = (math.radians(90), 0.0, math.radians(90))
side_wall.location = (-6.5, 0.0, 4.0)
for c in list(side_wall.users_collection):
    c.objects.unlink(side_wall)
studio.objects.link(side_wall)
side_wall.data.materials.append(cyc_mat)


def area_light(name, loc, target, power, size, color=(1.0, 0.99, 0.97)):
    d = bpy.data.lights.new(name, "AREA")
    d.energy = power
    d.size = size
    d.color = color
    o = bpy.data.objects.new(name, d)
    o.location = loc
    studio.objects.link(o)
    tc = o.constraints.new("TRACK_TO")
    tc.target = target
    tc.track_axis = "TRACK_NEGATIVE_Z"
    tc.up_axis = "UP_Y"
    return o


aim = bpy.data.objects.new("Aim (sofa centre)", None)
aim.location = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, 0.38)
studio.objects.link(aim)
area_light("Key (soft, front left)", (-3.2, -3.6, 3.4), aim, 700, 3.0)
area_light("Fill (front right)", (3.8, -3.0, 1.6), aim, 280, 3.5, (0.95, 0.97, 1.0))
area_light("Top", (0.0, 0.5, 4.2), aim, 260, 4.0)
area_light("Rim (back right)", (3.0, 3.2, 2.4), aim, 220, 2.0)


def camera(name, loc, target_loc, lens=50):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    o.location = loc
    studio.objects.link(o)
    t = bpy.data.objects.new(f"{name} target", None)
    t.location = target_loc
    studio.objects.link(t)
    tc = o.constraints.new("TRACK_TO")
    tc.target = t
    tc.track_axis = "TRACK_NEGATIVE_Z"
    tc.up_axis = "UP_Y"
    return o


cx, cy = (lo.x + hi.x) / 2, (lo.y + hi.y) / 2
az = math.radians(32)  # same angle as the site's default view
d = 5.6
cams = {
    "angle": camera("Camera - angle", (cx + d * math.sin(az), cy - d * math.cos(az), 1.55), (cx, cy, 0.36), 50),
    "front": camera("Camera - front", (cx, cy - 6.4, 0.62), (cx, cy, 0.38), 50),
    "side": camera("Camera - side (chaise side)", (cx + 6.0, cy, 0.62), (cx, cy, 0.38), 50),
}
# Close-up: where the middle seat, the chaise and their back cushions meet.
_, s2_lo, s2_hi = centre("seat_cushion_2")
_, ch_lo, ch_hi = centre("chaise_cushion")
joint = Vector(((s2_hi.x + ch_lo.x) / 2, s2_hi.y - 0.12, s2_hi.z - 0.02))
cams["closeup"] = camera("Camera - close-up joint", (joint.x - 0.42, joint.y - 0.95, joint.z + 0.55), joint, 55)
scene.camera = cams["angle"]

# ---------------------------------------------------------------- render settings
scene.render.engine = "CYCLES"
device = "CPU"
gpu_info = "none"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        devs = [dv for dv in prefs.devices if dv.type == kind]
        if devs:
            for dv in prefs.devices:
                dv.use = dv.type == kind
            device = "GPU"
            gpu_info = f"{kind}: " + ", ".join(dv.name for dv in devs)
            break
except Exception as err:  # pragma: no cover - depends on the machine
    gpu_info = f"detection failed: {err}"
scene.cycles.device = device
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.render.resolution_x = 1200
scene.render.resolution_y = 800
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
# The site renders with three.js NeutralToneMapping (Khronos PBR Neutral):
# the same view transform keeps the colours comparable (AgX washes the walnut
# out to a pale pink and the ivory linen to white).
try:
    scene.view_settings.view_transform = "Khronos PBR Neutral"
except TypeError:
    scene.view_settings.view_transform = "Standard"
scene.view_settings.exposure = -0.9
scene.render.image_settings.file_format = "PNG"
check["render"] = {"engine": "CYCLES", "device": device, "gpu": gpu_info, "samples": SAMPLES, "size": [1200, 800]}
say(f"render device: {device} ({gpu_info}), {SAMPLES} samples")

# ---------------------------------------------------------------- save, then render
OUT.mkdir(parents=True, exist_ok=True)
RENDERS.mkdir(parents=True, exist_ok=True)
bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)
say(f"saved {BLEND}")

times = {}
if DO_RENDER:
    for key, cam in cams.items():
        scene.camera = cam
        scene.render.filepath = str(RENDERS / f"forma_corner_baseline_{key}.png")
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        times[key] = round(time.time() - t0, 1)
        say(f"rendered {key} in {times[key]}s -> {scene.render.filepath}")
    scene.camera = cams["angle"]
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)
check["render"]["seconds"] = times
(OUT / "baseline_check.json").write_text(json.dumps(check, indent=2, ensure_ascii=False), encoding="utf-8")
say("FORMA_CORNER_BASELINE_OK")
