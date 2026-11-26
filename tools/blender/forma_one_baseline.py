"""Forma Studio - Forma One baseline scene in Blender (the model as the site builds it).

Imports the GLB exported from the live three.js model
(/dev/tests/export_glb.html?product=forma-one&fabric=linen&color=ivory&legs=light-oak),
checks it, names the parts and sets up the SAME studio that was approved for
Forma Corner, so later before/after frames are comparable:
  * material: "Linen v2 (Forma)" - the approved maps from
    artifacts/blender/forma_corner/materials/linen_v2/ (read only, not changed),
    ivory, tile 0.271 m, on every upholstered part;
  * light: lighting v2 (soft key 3 x 2 m on the left, large fill on the right),
    key 1000 W, fill 450 W, world 0.30, exposure -1.0, Khronos PBR Neutral,
    neutral grey backdrop (albedo 0.20);
  * cameras: "One - overall" (the site's 32 deg view, sofa fills 88 % of the
    frame), "One - seat close-up" (left seat cushion, 3/4 from above),
    "One - seat edge" (low view of the front edge and welt by the arm).
The geometry is not changed. Saves artifacts/blender/forma_one/forma_one_baseline.blend
and renders the control frames to artifacts/blender/forma_one/renders/baseline/.

  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup ^
      --python tools\\blender\\forma_one_baseline.py -- [--samples 128] [--res 100] [--no-render]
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

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


SIZE = arg("--size", "two-seat")            # two-seat | three-seat
SEATS = {"two-seat": 2, "three-seat": 3}[SIZE]
SUFFIX = "" if SIZE == "two-seat" else "_three_seat"
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_one"
GLB = OUT / "export" / f"forma_one_{SIZE.replace('-', '_')}_linen_ivory_light_oak.glb"
LINEN = ROOT / "artifacts" / "blender" / "forma_corner" / "materials" / "linen_v2"
BLEND = OUT / f"forma_one_baseline{SUFFIX}.blend"
RENDERS = OUT / "renders" / f"baseline{SUFFIX}"
IVORY = "#E6DDCD"
# light oak legs 12 cm
CATALOGUE_CM = {"width": 172 if SEATS == 2 else 222, "depth": 92, "height": 76}


def say(*a):
    print("FORMA", *a, flush=True)


def world_bbox(objs):
    pts = np.array([o.matrix_world @ Vector(c) for o in objs for c in o.bound_box])
    return Vector(pts.min(0)), Vector(pts.max(0))


# ------------------------------------------------------------------ import
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB))
scene = bpy.context.scene
# (export_glb.js calls a third seat "chaise_cushion": renamed here)
RENAME = {"part_1": "deck", "part_2": "back_frame", "welt_part_1": "welt_arm_left", "welt_part_2": "welt_arm_right",
          "chaise_cushion": "seat_cushion_3", "welt_chaise_cushion_1": "welt_seat_cushion_3_1"}
for o in list(bpy.data.objects):
    if o.type == "MESH" and o.name in RENAME:
        o.name = o.data.name = RENAME[o.name]
meshes = {o.name: o for o in bpy.data.objects if o.type == "MESH"}
check = {"glb": str(GLB.relative_to(ROOT)), "blender": bpy.app.version_string, "parts": sorted(meshes)}

GROUPS = {
    "Seat cushions": [n for i in range(1, SEATS + 1) for n in (f"seat_cushion_{i}", f"welt_seat_cushion_{i}_1")],
    "Back cushions": [n for i in range(1, SEATS + 1) for n in (f"back_cushion_{i}", f"welt_back_cushion_{i}_1")],
    "Arms": ["arm_left", "welt_arm_left", "arm_right", "welt_arm_right"],
    "Deck and back frame": ["deck", "back_frame"],
    "Legs": ["leg_1", "leg_2", "leg_3", "leg_4"],
}
root_col = bpy.data.collections.new("Forma One (baseline)")
scene.collection.children.link(root_col)
for title, names in GROUPS.items():
    c = bpy.data.collections.new(title)
    root_col.children.link(c)
    for n in names:
        o = meshes[n]
        for u in list(o.users_collection):
            u.objects.unlink(o)
        c.objects.link(o)
check["missing"] = [n for v in GROUPS.values() for n in v if n not in meshes]

lo, hi = world_bbox(meshes.values())
dims = {"width": round((hi.x - lo.x) * 100, 2), "depth": round((hi.y - lo.y) * 100, 2), "height": round(hi.z * 100, 2),
        "floor": round(lo.z * 100, 3)}
check["dimensions_cm"] = {"model": dims, "catalogue": CATALOGUE_CM}
say("size", dims, "catalogue", CATALOGUE_CM)

# per-part box and mesh facts (normals, closed, density)
parts = {}
for n, o in meshes.items():
    a, b = world_bbox([o])
    bm = bmesh.new()
    bm.from_mesh(o.data)
    closed = all(e.is_manifold for e in bm.edges)
    vol = bm.calc_volume(signed=True) if closed else None
    bm.free()
    parts[n] = {"box_cm": [[round(x * 100, 2) for x in a], [round(x * 100, 2) for x in b]],
                "verts": len(o.data.vertices), "tris": sum(len(p.vertices) - 2 for p in o.data.polygons),
                "closed": closed, "outward": None if vol is None else vol > 0,
                "material": o.material_slots[0].material.name if o.material_slots else None}
check["parts_detail"] = parts

# ------------------------------------------------------------------ material: Linen v2 (approved maps, read only)
def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


mat = bpy.data.materials.new("Linen v2 (Forma)")
nt = mat.node_tree
nt.nodes.clear()
N, Lk = nt.nodes, nt.links.new
out = N.new("ShaderNodeOutputMaterial")
bsdf = N.new("ShaderNodeBsdfPrincipled")
uvn = N.new("ShaderNodeUVMap")


def tex(name):
    n = N.new("ShaderNodeTexImage")
    n.image = bpy.data.images.load(str(LINEN / name), check_existing=True)
    n.image.colorspace_settings.name = "Non-Color"
    Lk(uvn.outputs["UV"], n.inputs["Vector"])
    return n


t_d, t_r, t_n = tex("linen_v2_detail.png"), tex("linen_v2_roughness.png"), tex("linen_v2_normal.png")
colour = N.new("ShaderNodeRGB")
colour.name = colour.label = "Upholstery colour"
colour.outputs[0].default_value = (*[srgb_to_lin(int(IVORY[i:i + 2], 16) / 255) for i in (1, 3, 5)], 1.0)
x2 = N.new("ShaderNodeMath")
x2.operation, x2.inputs[1].default_value = "MULTIPLY", 2.0
Lk(t_d.outputs["Color"], x2.inputs[0])
mix = N.new("ShaderNodeMix")
mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
mix.inputs["Factor"].default_value = 1.0
Lk(colour.outputs[0], mix.inputs["A"])
Lk(x2.outputs[0], mix.inputs["B"])
Lk(mix.outputs["Result"], bsdf.inputs["Base Color"])
Lk(t_r.outputs["Color"], bsdf.inputs["Roughness"])
nm = N.new("ShaderNodeNormalMap")
Lk(t_n.outputs["Color"], nm.inputs["Color"])
Lk(nm.outputs["Normal"], bsdf.inputs["Normal"])
bsdf.inputs["Specular IOR Level"].default_value = 0.3
bsdf.inputs["Sheen Weight"].default_value = 0.2
bsdf.inputs["Sheen Roughness"].default_value = 0.6
Lk(bsdf.outputs["BSDF"], out.inputs["Surface"])
fabric_parts = []
for o in meshes.values():
    for s in o.material_slots:
        if s.material and s.material.name.startswith("fabric-"):
            s.material = mat
            fabric_parts.append(o.name)
check["linen_v2_on"] = sorted(set(fabric_parts))

# UV scale on the upholstery (Linen v2 expects UV units = tiles of 0.271 m -> 3.69 per metre)
def uv_scale(o):
    me = o.data
    uv = me.uv_layers.active.data
    r = []
    for p in list(me.polygons)[::7]:
        ls = list(p.loop_indices)
        for a_, b_ in zip(ls, ls[1:] + ls[:1]):
            l3 = (me.vertices[me.loops[a_].vertex_index].co - me.vertices[me.loops[b_].vertex_index].co).length
            if l3 > 1e-4:
                r.append((uv[a_].uv - uv[b_].uv).length / l3)
    return round(float(np.median(r)), 3)


check["uv_tiles_per_metre (expected 3.690)"] = {n: uv_scale(meshes[n]) for n in ("seat_cushion_1", "back_cushion_1", "arm_left", "deck")}
say("uv", check["uv_tiles_per_metre (expected 3.690)"])

# ------------------------------------------------------------------ studio (as Forma Corner lighting v2)
world = bpy.data.worlds.new("Studio")
scene.world = world
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.75, 0.75, 0.75, 1)
bg.inputs["Strength"].default_value = 0.30
studio = bpy.data.collections.new("Studio")
scene.collection.children.link(studio)
bm = bmesh.new()
prof = [(-7.0, 0.0), (2.6, 0.0)]
R = 2.2
for k in range(1, 13):
    a = (k / 12) * (math.pi / 2)
    prof.append((2.6 + R * math.sin(a), R - R * math.cos(a)))
prof.append((2.6 + R, 7.0))
rows = [[bm.verts.new((x, y, z)) for (y, z) in prof] for x in (-9.0, 9.0)]
for i in range(len(prof) - 1):
    bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
cme = bpy.data.meshes.new("Cyclorama")
bm.to_mesh(cme)
bm.free()
for p in cme.polygons:
    p.use_smooth = True
if cme.polygons[0].normal.z < 0:
    for p in cme.polygons:
        p.flip()
cyc = bpy.data.objects.new("Cyclorama", cme)
studio.objects.link(cyc)
grey = bpy.data.materials.new("Studio neutral grey (lighting v2)")
gp = grey.node_tree.nodes["Principled BSDF"]
gp.inputs["Base Color"].default_value = (0.20, 0.20, 0.20, 1)
gp.inputs["Roughness"].default_value = 0.9
gp.inputs["Specular IOR Level"].default_value = 0.2
cme.materials.append(grey)

centre = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, 0.40))
aim = bpy.data.objects.new("Lighting v2 - aim", None)
aim.location = centre
studio.objects.link(aim)


def area(name, loc, size, size_y, energy):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.size_y, d.energy = "RECTANGLE", size, size_y, energy
    o = bpy.data.objects.new(name, d)
    o.location = centre + Vector(loc)
    c = o.constraints.new("TRACK_TO")
    c.target, c.track_axis, c.up_axis = aim, "TRACK_NEGATIVE_Z", "UP_Y"
    studio.objects.link(o)
    return o


# Same placement relative to the sofa centre as Forma Corner (aim there: 0, 0.15, 0.40).
area("Lighting v2 - key", (-3.6, -1.65, 2.2), 3.0, 2.0, 1000)
area("Lighting v2 - fill", (3.4, -3.35, 0.9), 4.0, 2.5, 450)


def camera(name, loc, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    studio.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


scene.render.resolution_x, scene.render.resolution_y = 1200, 800
# overall: the site's default direction (32 deg azimuth, from above), fitted to 88 %
az = math.radians(32)
src = Vector((centre.x + 5.6 * math.sin(az), centre.y - 5.6 * math.cos(az), 1.55))
direction = (Vector((centre.x, centre.y, 0.36)) - src).normalized()
overall = camera("One - overall", src, (centre.x, centre.y, 0.36), 50)
cd = overall.data
corners = [o.matrix_world @ Vector(c) for o in meshes.values() for c in o.bound_box]
mid = (lo + hi) / 2
half_w = cd.sensor_width / 2 / cd.lens
half_h = half_w * 800 / 1200


def fit(dist):
    overall.location = mid - direction * dist
    overall.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    inv = overall.matrix_world.inverted()
    uv = [((inv @ p).x / -(inv @ p).z, (inv @ p).y / -(inv @ p).z) for p in corners]
    return min(u for u, _ in uv), max(u for u, _ in uv), min(v for _, v in uv), max(v for _, v in uv)


a_, b_ = 1.0, 20.0
for _ in range(50):
    d = (a_ + b_) / 2
    u0, u1, v0, v1 = fit(d)
    if (u1 - u0) / (2 * half_w) > 0.88 or (v1 - v0) / (2 * half_h) > 0.88:
        a_ = d
    else:
        b_ = d
u0, u1, v0, v1 = fit(b_)
cd.shift_x = (u0 + u1) / 2 / (2 * half_w)
cd.shift_y = (v0 + v1) / 2 / (2 * half_w)
# close-ups of the left seat cushion (the one rebuilt first)
s_lo, s_hi = world_bbox([meshes["seat_cushion_1"]])
sc = (s_lo + s_hi) / 2
closeup = camera("One - seat close-up", (sc.x + 0.30, s_lo.y - 0.95, s_hi.z + 0.62), (sc.x - 0.02, sc.y - 0.06, s_hi.z - 0.05), 45)
edge = camera("One - seat edge", (sc.x + 0.20, s_lo.y - 0.62, s_hi.z + 0.08), (sc.x - 0.12, s_lo.y + 0.05, s_hi.z - 0.06), 55)
scene.camera = overall

# ------------------------------------------------------------------ render settings (as Forma Corner)
scene.render.engine = "CYCLES"
device, gpu = "CPU", "none"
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
            device, gpu = "GPU", f"{kind}: " + ", ".join(dv.name for dv in devs)
            break
except Exception as err:  # pragma: no cover
    gpu = f"detection failed: {err}"
scene.cycles.device = device
scene.cycles.samples = int(arg("--samples", 128))
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.view_settings.exposure = -1.0
scene.render.image_settings.file_format = "PNG"
check["render"] = {"device": device, "gpu": gpu, "samples": scene.cycles.samples,
                   "light": {"key_W": 1000, "fill_W": 450, "world": 0.30, "exposure": -1.0}}
say("render", check["render"])

OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)
say("saved", BLEND.name)
if "--no-render" not in args:
    RENDERS.mkdir(parents=True, exist_ok=True)
    scene.render.resolution_percentage = int(arg("--res", 100))
    times = {}
    for tag, c in (("overall", overall), ("seat_closeup", closeup), ("seat_edge", edge)):
        scene.camera = c
        scene.render.filepath = str(RENDERS / f"{tag}.png")
        t = time.time()
        bpy.ops.render.render(write_still=True)
        times[tag] = round(time.time() - t, 1)
        say("rendered", tag, times[tag], "s")
    check["render"]["seconds"] = times
(OUT / f"baseline{SUFFIX}_check.json").write_text(json.dumps(check, indent=2, ensure_ascii=False), encoding="utf-8")
say("FORMA_ONE_BASELINE_OK")
