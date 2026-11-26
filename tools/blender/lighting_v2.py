"""Forma Studio - Forma Corner: alternative studio lighting (presentation only).

Opens forma_corner_material_v2.blend (v1.1 geometry + linen v2 material) and
NEVER saves over it. Geometry, textures and the upholstery colour are untouched.

Adds, next to the current studio (which is kept as it is):
  * "Lighting v2 - key": one large soft area light (3 x 2 m) on the left side,
    slightly in front and above the sofa;
  * "Lighting v2 - fill": a weaker, larger fill from the opposite (camera) side;
  * a lower neutral world (ambient) so the key actually models the form;
  * "Studio neutral grey (lighting v2)": a neutral, darker backdrop material
    (albedo 0.20) so the light fabric separates from the background;
  * "Compare - full sofa": one camera in the direction of "Camera - angle",
    fitted so the whole sofa (legs and chaise included) fills ~88 % of the frame.

  --test KEY,FILL,WORLD,EXPOSURE[;...]   small renders + numbers (scratch folder)
  --final KEY,FILL,WORLD,EXPOSURE        two 1200x800 frames (current / new light)
                                         + forma_corner_lighting_v2.blend
  --samples N                            final samples (default 128)
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
SRC = OUT / "forma_corner_material_v2.blend"
DST = OUT / "renders" / "lighting_v2"
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
STUDIO = {"Cyclorama", "Backdrop (side view)"}
old_lights = [o for o in obj if o.type == "LIGHT"]
studio_grey = bpy.data.materials["Studio grey"]
world_bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
CURRENT = {"world": world_bg.inputs[1].default_value, "exposure": scene.view_settings.exposure}
sofa = [o for o in obj if o.type == "MESH" and o.name not in STUDIO and not o.hide_render]
say(f"source {SRC.name}: {len(sofa)} visible sofa parts, {len(old_lights)} current lights")

# ------------------------------------------------------------------ new studio items
col = bpy.data.collections.new("Studio - lighting v2")
scene.collection.children.link(col)
centre = Vector((0.0, 0.15, 0.40))
aim = bpy.data.objects.new("Lighting v2 - aim", None)
aim.location = centre
col.objects.link(aim)


def area(name, loc, size, size_y):
    d = bpy.data.lights.new(name, "AREA")
    d.shape = "RECTANGLE"
    d.size, d.size_y = size, size_y
    d.color = (1.0, 1.0, 1.0)
    o = bpy.data.objects.new(name, d)
    o.location = loc
    c = o.constraints.new("TRACK_TO")
    c.target, c.track_axis, c.up_axis = aim, "TRACK_NEGATIVE_Z", "UP_Y"
    col.objects.link(o)
    return o


# Key: left side, a little in front, ~40 deg above the seat. Fill: opposite side, low.
key = area("Lighting v2 - key", (-3.6, -1.5, 2.6), 3.0, 2.0)
fill = area("Lighting v2 - fill", (3.4, -3.2, 1.3), 4.0, 2.5)

grey = bpy.data.materials.new("Studio neutral grey (lighting v2)")
gp = grey.node_tree.nodes["Principled BSDF"]
gp.inputs["Base Color"].default_value = (0.20, 0.20, 0.20, 1)
gp.inputs["Roughness"].default_value = 0.9
gp.inputs["Specular IOR Level"].default_value = 0.2


def set_backdrop(mat):
    for n in STUDIO:
        for s in obj[n].material_slots:
            s.material = mat


# ------------------------------------------------------------------ camera fit
corners = [o.matrix_world @ Vector(c) for o in sofa for c in o.bound_box]
src_cam = obj["Camera - angle"]
tgt = src_cam.constraints[0].target.matrix_world.translation
direction = (tgt - src_cam.matrix_world.translation).normalized()
cd = bpy.data.cameras.new("Compare - full sofa")
cd.lens = 50
cam = bpy.data.objects.new("Compare - full sofa", cd)
col.objects.link(cam)
bb_min = Vector([min(c[i] for c in corners) for i in range(3)])
bb_max = Vector([max(c[i] for c in corners) for i in range(3)])
mid = (bb_min + bb_max) / 2
rx, ry = scene.render.resolution_x, scene.render.resolution_y
half_w = cd.sensor_width / 2 / cd.lens
half_h = half_w * ry / rx
FILL = 0.88


def fit(dist):
    cam.location = mid - direction * dist
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    uv = [((inv @ p).x / -(inv @ p).z, (inv @ p).y / -(inv @ p).z) for p in corners]
    us, vs = [u for u, _ in uv], [v for _, v in uv]
    return min(us), max(us), min(vs), max(vs)


lo, hi = 1.0, 20.0
for _ in range(50):
    d = (lo + hi) / 2
    u0, u1, v0, v1 = fit(d)
    if (u1 - u0) / (2 * half_w) > FILL or (v1 - v0) / (2 * half_h) > FILL:
        lo = d
    else:
        hi = d
u0, u1, v0, v1 = fit(hi)
cd.shift_x = (u0 + u1) / 2 / (2 * half_w)
cd.shift_y = (v0 + v1) / 2 / (2 * half_w)
say(f"camera: {hi:.2f} m from the sofa centre, fills {(u1 - u0) / (2 * half_w):.2f} of width, "
    f"{(v1 - v0) / (2 * half_h):.2f} of height, shift {cd.shift_x:.3f}/{cd.shift_y:.3f}")
scene.camera = cam


# ------------------------------------------------------------------ switching
def lighting(which, k=0, f=0, w=0, e=0):
    new = which == "new"
    for o in old_lights:
        o.hide_render = new
    key.hide_render = fill.hide_render = not new
    if new:
        key.data.energy, fill.data.energy = k, f
        world_bg.inputs[1].default_value = w
        scene.view_settings.exposure = e
        set_backdrop(grey)
    else:
        world_bg.inputs[1].default_value = CURRENT["world"]
        scene.view_settings.exposure = CURRENT["exposure"]
        set_backdrop(studio_grey)


def render(path, res=100, samples=128):
    scene.render.resolution_percentage = res
    scene.cycles.samples = samples
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def load(path):
    im = bpy.data.images.load(str(path), check_existing=False)
    w, h = im.size
    a = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)


def sofa_mask(path, res):
    """Alpha of the sofa alone (studio hidden, transparent film)."""
    for n in STUDIO:
        obj[n].hide_render = True
    scene.render.film_transparent = True
    render(path, res, 4)
    scene.render.film_transparent = False
    for n in STUDIO:
        obj[n].hide_render = False
    return load(path)[..., 3] > 0.99


def stats(png, mask, label):
    a = load(png)[..., :3]
    lum = a @ np.array([0.2126, 0.7152, 0.0722])
    s, b = lum[mask], lum[~mask]
    p = np.percentile(s, [2, 10, 50, 90, 99])
    say(f"{label}: sofa p2 {p[0]:.3f} p10 {p[1]:.3f} median {p[2]:.3f} p90 {p[3]:.3f} p99 {p[4]:.3f} "
        f"| >0.97 {np.mean(s > 0.97) * 100:.2f}% | max channel {a[mask].max():.3f} "
        f"| background median {np.median(b):.3f} | sofa-bg {p[2] - np.median(b):+.3f} | light/shadow p90/p10 {p[3] / max(p[1], 1e-3):.2f}")


def parse(s):
    return [float(x) for x in s.split(",")]


if "--test" in args:
    scratch = Path(arg("--out"))
    scratch.mkdir(parents=True, exist_ok=True)
    mask = sofa_mask(scratch / "mask.png", 34)
    lighting("current")
    render(scratch / "test_current.png", 34, 32)
    stats(scratch / "test_current.png", mask, "current")
    for i, spec in enumerate(arg("--test").split(";")):
        k, f, w, e = parse(spec)
        lighting("new", k, f, w, e)
        p = scratch / f"test_new_{i}.png"
        render(p, 34, 32)
        stats(p, mask, f"new {spec}")
    say("FORMA_LIGHT_TEST_OK (nothing saved)")
    raise SystemExit(0)

if "--final" in args:
    k, f, w, e = parse(arg("--final"))
    samples = int(arg("--samples", 128))
    DST.mkdir(parents=True, exist_ok=True)
    mask = sofa_mask(DST / "_mask.png", 100)
    lighting("current")
    render(DST / "full_current_light.png", 100, samples)
    stats(DST / "full_current_light.png", mask, "current light")
    lighting("new", k, f, w, e)
    render(DST / "full_new_light.png", 100, samples)
    stats(DST / "full_new_light.png", mask, "new light")
    (DST / "_mask.png").unlink()
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 128
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "forma_corner_lighting_v2.blend"), compress=True)
    say("saved forma_corner_lighting_v2.blend (new light active; current lights kept, hidden from render)")
    say("FORMA_LIGHT_FINAL_OK")
