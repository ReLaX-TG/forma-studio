"""Forma Studio - Forma Corner: comparison renders (read-only).

Opens a saved cushion scene WITHOUT saving it, and renders the same cameras,
materials, lights and exposure for the baseline cushions (hidden originals in
that file) and for the new version (the copies):

  --file v1 | v1_1        which scene (forma_corner_cushions_<file>.blend)
  --baseline              also render the baseline set from that file
  --cams a,b,...          cameras (default: all below)
  --clay a,b,...          cameras that also get a geometry-only grey render
  --diag                  the two contacts kept from the original model, with
                          the covering part hidden and the touching faces red
  --samples N             (default 96)
  --compose               no rendering: build side-by-side PNGs from the renders

Grey "clay" check: one neutral material (albedo 0.18, roughness 0.8, weak
specular) applied as a view-layer override, with the SAME exposure (-0.9) and
view transform as the final renders. The final materials are not touched.

Output: artifacts/blender/forma_corner/renders/compare/
"""
import sys
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_corner"
DST = OUT / "renders" / "compare"

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def say(*a):
    print("FORMA", *a, flush=True)


CAMERAS = {
    # name: (location, target, lens) - Blender axes: front = -Y, up = +Z
    "seat": None,     # "Compare - seat close-up" (already in the scene)
    "angle": None,    # "Camera - angle" (control camera)
    "corners": ((-0.18, 0.05, 0.66), (-0.40, 0.47, 0.50), 50),
    "contact": ((-1.05, 0.12, 0.55), (-0.25, 0.48, 0.47), 50),
    "welt": ((-0.30, -0.42, 0.60), (-0.42, -0.06, 0.44), 60),
    "arm": ((0.85, -0.45, 0.78), (1.22, 0.00, 0.46), 45),
    "panel": ((0.00, 0.15, 1.35), (0.00, 0.68, 0.60), 40),
}
EXISTING = {"seat": "Compare - seat close-up", "angle": "Camera - angle"}


# ------------------------------------------------------------------ compose only
def load_px(path):
    img = bpy.data.images.load(str(path), check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)


def compose(left, right, out):
    a, b = load_px(left), load_px(right)
    h = max(a.shape[0], b.shape[0])
    gap = np.ones((h, 10, 4), dtype=np.float32)
    both = np.concatenate([a, gap, b], axis=1)
    img = bpy.data.images.new(out.stem, both.shape[1], both.shape[0], alpha=True)
    img.pixels.foreach_set(both.ravel())
    img.filepath_raw = str(out)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    say("composed", out.name)


if "--compose" in args:
    side = DST / "side_by_side"
    side.mkdir(parents=True, exist_ok=True)
    jobs = []
    for cam in ("angle", "seat", "corners", "contact", "welt", "arm", "panel"):
        jobs.append((f"{cam}_baseline.png", f"{cam}_v1.png", f"{cam}__baseline_vs_v1.png"))
    for cam in ("seat", "corners", "contact", "welt"):
        jobs.append((f"{cam}_baseline_clay.png", f"{cam}_v1_clay.png", f"{cam}__baseline_vs_v1__clay.png"))
    for cam in ("welt", "seat", "corners"):
        jobs.append((f"{cam}_v1.png", f"{cam}_v1_1.png", f"{cam}__v1_vs_v1_1.png"))
        jobs.append((f"{cam}_v1_clay.png", f"{cam}_v1_1_clay.png", f"{cam}__v1_vs_v1_1__clay.png"))
    jobs.append(("arm_baseline_diag.png", "arm_v1_diag.png", "arm__baseline_vs_v1__diag.png"))
    jobs.append(("panel_baseline_diag.png", "panel_v1_diag.png", "panel__baseline_vs_v1__diag.png"))
    for l, r, o in jobs:
        if (DST / l).exists() and (DST / r).exists():
            compose(DST / l, DST / r, side / o)
        else:
            say("skip (missing)", o)
    raise SystemExit(0)

# ------------------------------------------------------------------ open (read-only)
file_tag = arg("--file", "v1")
blend = OUT / f"forma_corner_cushions_{file_tag}.blend"
bpy.ops.wm.open_mainfile(filepath=str(blend))
scene = bpy.context.scene
obj = bpy.data.objects
suffix = "." + file_tag
originals = [o for o in bpy.data.collections["Baseline cushions and welts (hidden)"].objects]
copies = [o for o in obj if o.name.endswith(suffix)]
say(f"opened {blend.name}: {len(originals)} baseline parts, {len(copies)} {file_tag} parts")

cams_col = bpy.data.collections.new("Comparison cameras (temporary)")
scene.collection.children.link(cams_col)


def camera(name, loc, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    o = bpy.data.objects.new(name, cd)
    o.location = loc
    cams_col.objects.link(o)
    t = bpy.data.objects.new(f"{name} target", None)
    t.location = target
    cams_col.objects.link(t)
    tc = o.constraints.new("TRACK_TO")
    tc.target = t
    tc.track_axis = "TRACK_NEGATIVE_Z"
    tc.up_axis = "UP_Y"
    return o


cams = {}
for key, spec in CAMERAS.items():
    cams[key] = obj[EXISTING[key]] if spec is None else camera(f"Compare - {key}", *spec)

clay = bpy.data.materials.new("Clay grey (geometry check)")
pb = clay.node_tree.nodes["Principled BSDF"]
pb.inputs["Base Color"].default_value = (0.18, 0.18, 0.18, 1)
pb.inputs["Roughness"].default_value = 0.8
pb.inputs["Specular IOR Level"].default_value = 0.3

red = bpy.data.materials.new("Contact marker")
rp = red.node_tree.nodes["Principled BSDF"]
rp.inputs["Base Color"].default_value = (0.8, 0.05, 0.03, 1)
rp.inputs["Emission Color"].default_value = (0.8, 0.05, 0.03, 1)
rp.inputs["Emission Strength"].default_value = 1.5


def show(version):
    for o in originals:
        o.hide_render = version != "baseline"
    for o in copies:
        o.hide_render = version == "baseline"


def bvh(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def markers(a, b, name):
    """Red copies (lifted 0.6 mm) of the faces of `a` that intersect `b`."""
    pairs = bvh(a).overlap(bvh(b))
    faces = sorted({i for i, _ in pairs})
    bm = bmesh.new()
    bm.from_mesh(a.data)
    bm.transform(a.matrix_world)
    bm.faces.ensure_lookup_table()
    keep = set(faces)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep], context="FACES")
    for v in bm.verts:
        v.co += v.normal * 0.0006
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    o.data.materials.append(red)
    cams_col.objects.link(o)
    return o, len(pairs), len(faces)


samples = int(arg("--samples", 96))
scene.cycles.samples = samples
DST.mkdir(parents=True, exist_ok=True)
cam_list = arg("--cams", ",".join(CAMERAS)).split(",")
clay_list = [c for c in arg("--clay", "").split(",") if c]
versions = (["baseline"] if "--baseline" in args else []) + [file_tag]


def render(cam_key, version, kind=""):
    scene.camera = cams[cam_key]
    scene.view_layers[0].material_override = clay if kind == "clay" else None
    path = DST / f"{cam_key}_{version}{'_' + kind if kind else ''}.png"
    scene.render.filepath = str(path)
    t = time.time()
    bpy.ops.render.render(write_still=True)
    say(f"rendered {path.name} {time.time() - t:.1f}s")


for version in versions:
    show(version)
    for c in cam_list:
        render(c, version)
    for c in clay_list:
        render(c, version, "clay")
    if "--diag" in args:
        sfx = "" if version == "baseline" else suffix
        # 1) Chaise against the right arm: arm hidden, touching chaise faces red.
        m, npairs, nfaces = markers(obj["chaise_cushion" + sfx], obj["arm_right"], "marker chaise-arm")
        obj["arm_right"].hide_render = True
        say(f"{version}: chaise x right arm: {npairs} triangle pairs, {nfaces} chaise faces")
        render("arm", version, "diag")
        obj["arm_right"].hide_render = False
        m.hide_render = True
        # 2) Middle back cushion against the back panel: cushion hidden, touching panel faces red.
        m2, npairs, nfaces = markers(obj["back_panel"], obj["back_cushion_2" + sfx], "marker panel-back")
        obj["back_cushion_2" + sfx].hide_render = True
        say(f"{version}: back cushion 2 x back panel: {npairs} triangle pairs, {nfaces} panel faces")
        render("panel", version, "diag")
        obj["back_cushion_2" + sfx].hide_render = False
        m2.hide_render = True
        show(version)

say("FORMA_COMPARE_OK (scene not saved)")
