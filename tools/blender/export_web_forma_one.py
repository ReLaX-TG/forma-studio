"""Forma Studio - Forma One: light GLB (upholstery only) for the configurator.

Same method as tools/blender/export_web.py (Forma Corner, approved); this
copy only changes the source, the budgets and the output:
  --size two-seat|three-seat
  source  artifacts/blender/forma_one/forma_one_master[_three_seat].blend (read only)
  output  artifacts/blender/forma_one/web/forma_one_<size>_web.glb + report
The legs are not exported (the configurator keeps its procedural legs, so
every leg option works); the GLB has one node, "upholstery".

  * Heavy smooth parts (the v2 seat cushions, the back cushions, deck, back
    frame, arms) are decimated (edge collapse, ratio per part to a triangle
    budget); seat welts are re-sampled ring by ring, back / arm welts are kept.
  * The deviation of every decimated part is measured (high-poly points to the
    low-poly surface) and reported.
  * Soft occlusion where parts meet is baked into vertex colours of the
    upholstery (the site's fabric material multiplies by them).
  * One node, "upholstery" (fabric slot: any fabric / colour of the site).
  * UVs stay in texture-tile space as in Blender (one tile = 0.271 m of the
    linen); the configurator converts them back with the site fabric's own
    tile size, so every fabric keeps its real-world scale.
  * Written as a compact glTF 2.0 binary (KHR_mesh_quantization): positions
    int16 (de-quantised by the node's translation / scale), normals int8,
    colours uint8, UVs float32, uint32 indices.
"""
import json
import struct
import sys
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SIZE = args[args.index("--size") + 1] if "--size" in args else "two-seat"
SUFFIX = "" if SIZE == "two-seat" else "_three_seat"
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "blender" / "forma_one"
SRC = OUT / f"forma_one_master{SUFFIX}.blend"
DST = OUT / "web"
DST.mkdir(parents=True, exist_ok=True)
NAME = f"forma_one_{SIZE.replace('-', '_')}_web"


def say(*a):
    print("FORMA", *a, flush=True)


bpy.ops.wm.open_mainfile(filepath=str(SRC))
scene = bpy.context.scene
obj = bpy.data.objects
STUDIO = {"Cyclorama", "Backdrop (side view)"}
visible = [o for o in obj if o.type == "MESH" and not o.hide_render and o.name not in STUDIO and not o.name.startswith("leg_")]


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def group_of(o):
    if o.name.startswith("leg_"):
        return "legs"
    if o.name == "frame_wood":
        return "frame_wood"
    return "upholstery"


# Triangle budgets for the heavy parts (everything else is kept as is)
BUDGET = {**{f"seat_cushion_{i}.v2": 11000 for i in (1, 2, 3)},
          **{f"back_cushion_{i}.v2": 11000 for i in (1, 2, 3)},
          "deck": 4000, "back_frame": 4000, "arm_left": 6000, "arm_right": 6000}
WELT_BUDGET = 2000

report = {"source": SRC.name, "parts": {}}
for o in visible:
    report["parts"][o.name] = {"group": group_of(o), "tris_high": tris(o)}
say("visible parts", {o.name: tris(o) for o in visible})

col = bpy.data.collections.new("web export (temporary)")
scene.collection.children.link(col)


def bvh(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    return t


def transfer_uv(high, lowo):
    """Edge-collapse decimation interpolates UVs while it moves vertices, so
    every large low-poly triangle gets its own small shear / stretch of the
    weave (seat tops: 79-103 deg between threads instead of 90). Give every
    low-poly corner the master UV at the same point of the master surface:
    nearest point on the high-poly triangle, UV interpolated barycentrically.
    The query point is nudged 0.2 mm towards the low face centre, so corners
    on a UV seam take the UV from the matching side of the seam."""
    hm = high.data
    hm.calc_loop_triangles()
    hco = np.empty(len(hm.vertices) * 3)
    hm.vertices.foreach_get("co", hco)
    hco = hco.reshape(-1, 3)
    hlt = np.empty(len(hm.loop_triangles) * 3, dtype=np.int64)
    hm.loop_triangles.foreach_get("loops", hlt)
    hlt = hlt.reshape(-1, 3)
    hlv = np.empty(len(hm.loops), dtype=np.int64)
    hm.loops.foreach_get("vertex_index", hlv)
    huv = np.empty(len(hm.loops) * 2)
    hm.uv_layers.active.data.foreach_get("uv", huv)
    huv = huv.reshape(-1, 2)
    tri_v = hlv[hlt]
    tree = BVHTree.FromPolygons(hco.tolist(), tri_v.tolist(), all_triangles=True)
    lm = lowo.data
    lco = np.empty(len(lm.vertices) * 3)
    lm.vertices.foreach_get("co", lco)
    lco = lco.reshape(-1, 3)
    luv = np.empty(len(lm.loops) * 2)
    lm.uv_layers.active.data.foreach_get("uv", luv)
    luv = luv.reshape(-1, 2)
    for poly in lm.polygons:
        c = Vector(lco[list(poly.vertices)].mean(0))
        for li in poly.loop_indices:
            p = Vector(lco[lm.loops[li].vertex_index])
            dvec = c - p
            q = p + dvec * min(1.0, 0.0002 / max(dvec.length, 1e-9))   # 0.2 mm into the face
            loc, _, ti, _ = tree.find_nearest(q, 0.05)
            if loc is None:
                continue
            a, b, cc = (Vector(hco[k]) for k in tri_v[ti])
            # barycentric weights of loc in triangle (a, b, cc)
            v0, v1, v2 = b - a, cc - a, loc - a
            d00, d01, d11, d20, d21 = v0.dot(v0), v0.dot(v1), v1.dot(v1), v2.dot(v0), v2.dot(v1)
            den = d00 * d11 - d01 * d01
            if abs(den) < 1e-18:
                continue
            w1 = (d11 * d20 - d01 * d21) / den
            w2 = (d00 * d21 - d01 * d20) / den
            w0 = 1 - w1 - w2
            luv[li] = w0 * huv[hlt[ti, 0]] + w1 * huv[hlt[ti, 1]] + w2 * huv[hlt[ti, 2]]
    # One UV per vertex unless the master really has a seam there: corners of
    # a vertex that agree within 0.002 tile (~0.5 mm) share their mean UV, so
    # vertices are not split for nothing (file size, vertex count).
    lv_ = np.empty(len(lm.loops), dtype=np.int64)
    lm.loops.foreach_get("vertex_index", lv_)
    order = np.argsort(lv_, kind="stable")
    bounds = np.flatnonzero(np.diff(lv_[order])) + 1
    for grp in np.split(order, bounds):
        g = luv[grp]
        if np.abs(g - g.mean(0)).max() < 0.002:
            luv[grp] = g.mean(0)
    lm.uv_layers.active.data.foreach_set("uv", luv.ravel())


WELT_SIDES = 8
TILE = 0.271          # linen tile (m): the master UVs are in tiles


def subsample_welt(o):
    """Light welt from the master cord WITHOUT edge collapse: the master v4
    welt is K rings x 8 sides (2 mm apart); keep whole rings - densely where
    the cord turns (every 4 deg), every 12 mm on straight runs - so the round
    cross-section and the master UVs stay exact (no flattened, twisted or
    beaded cord)."""
    me = o.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    S = WELT_SIDES
    K = len(me.vertices) // S
    assert K * S == len(me.vertices), o.name
    rings = co.reshape(K, S, 3)
    c = rings.mean(1)
    t = np.roll(c, -1, 0) - np.roll(c, 1, 0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    seg = np.linalg.norm(np.roll(c, -1, 0) - c, axis=1)
    keep, acc_a, acc_d = [0], 0.0, 0.0
    for k in range(1, K):
        acc_a += np.degrees(np.arccos(np.clip(t[k] @ t[k - 1], -1, 1)))
        acc_d += seg[k - 1]
        if acc_a >= 4.0 or acc_d >= 0.012:
            keep.append(k)
            acc_a = acc_d = 0.0
    keep = np.array(keep)
    cum = np.concatenate([[0], np.cumsum(seg)])          # arclength at ring k (closed: cum[K] = total)
    n = len(keep)
    verts = rings[keep].reshape(-1, 3)
    faces, uvs = [], []
    R = np.linalg.norm(rings[0] - c[0], axis=1).mean()
    for i in range(n):
        j = (i + 1) % n
        u0 = cum[keep[i]] / TILE
        u1 = (cum[keep[j]] if j else cum[K]) / TILE
        for s in range(S):
            s1 = (s + 1) % S
            faces.append((i * S + s, i * S + s1, j * S + s1, j * S + s))
            v0, v1 = s * 2 * np.pi * R / S / TILE, (s + 1) * 2 * np.pi * R / S / TILE
            uvs += [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]
    nm = bpy.data.meshes.new(o.name + ".web")
    nm.from_pydata(verts.tolist(), [], faces)
    nm.validate()
    nm.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(uvs).ravel())
    for m in o.data.materials:
        nm.materials.append(m)
    bm = bmesh.new()
    bm.from_mesh(nm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(nm)
    bm.free()
    lo_ = bpy.data.objects.new(o.name + ".web", nm)
    lo_.matrix_world = o.matrix_world.copy()
    col.objects.link(lo_)
    return lo_, n


low = {}
for o in visible:
    if o.name.startswith("welt_seat_") and o.name.endswith(".v2"):
        lo_, n = subsample_welt(o)
        lo_.data.shade_smooth()
        report["parts"][o.name]["tris_low"] = tris(lo_)
        report["parts"][o.name]["rings_kept"] = n
        low[o.name] = lo_
        say("part", o.name, report["parts"][o.name])
        continue
    me = o.data.copy()
    lo_ = bpy.data.objects.new(o.name + ".web", me)
    lo_.matrix_world = o.matrix_world.copy()
    col.objects.link(lo_)
    # back-cushion welts (5 100 triangles each) are kept whole: decimating a
    # 1.8 mm cord flattens / twists its cross-section (a broken, doubled line)
    target = BUDGET.get(o.name)
    if target and tris(o) > target * 1.2:
        bpy.context.view_layer.objects.active = lo_
        for s in bpy.context.selected_objects:
            s.select_set(False)
        lo_.select_set(True)
        m = lo_.modifiers.new("decimate", "DECIMATE")
        m.decimate_type = "COLLAPSE"
        m.ratio = target / tris(o)
        m.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=m.name)
        t_uv = time.time()
        transfer_uv(o, lo_)
        say(f"  UV transferred from the master mesh: {time.time() - t_uv:.1f}s")
        if o.data.has_custom_normals:
            # the site's parts (back cushions, arms, deck, back frame) carry their
            # own smoothed normals: keep them on the light mesh (nearest face, interpolated)
            m = lo_.modifiers.new("normals", "DATA_TRANSFER")
            m.object = o
            m.use_loop_data = True
            m.data_types_loops = {"CUSTOM_NORMAL"}
            m.loop_mapping = "POLYINTERP_NEAREST"
            bpy.ops.object.modifier_apply(modifier=m.name)
            report["parts"][o.name]["normals"] = "transferred from the master"
        # deviation: high-poly vertices to the low-poly surface
        t_low = bvh(lo_)
        hv = np.empty(len(o.data.vertices) * 3)
        o.data.vertices.foreach_get("co", hv)
        hv = hv.reshape(-1, 3)[:: max(1, len(o.data.vertices) // 20000)]
        mw = o.matrix_world
        dl = []
        for p in hv:
            r = t_low.find_nearest(mw @ Vector(p), 0.05)
            dl.append(0.05 if r[0] is None else r[3])
        d = np.array(dl) * 1000
        report["parts"][o.name].update({"tris_low": tris(lo_), "deviation_mm": {
            "median": round(float(np.median(d)), 3), "p99": round(float(np.percentile(d, 99)), 3), "max": round(float(d.max()), 3)}})
    else:
        report["parts"][o.name]["tris_low"] = tris(lo_)
    lo_.data.shade_smooth()
    low[o.name] = lo_
    say("part", o.name, report["parts"][o.name])

# mark welt vertices (for the occlusion smoothing after the join)
for name, lo_ in low.items():
    a = lo_.data.attributes.new("welt_id", "INT", "POINT")
    if name.startswith("welt_"):
        a.data.foreach_set("value", [1] * len(lo_.data.vertices))

# ------------------------------------------------------------------ join per group
groups = {}
for name, lo_ in low.items():
    groups.setdefault(group_of(obj[name]), []).append(lo_)
joined = {}
for g, objs in groups.items():
    for s in bpy.context.selected_objects:
        s.select_set(False)
    for o in objs:
        o.select_set(True)
        # one UV layer named alike so the join keeps it
        if o.data.uv_layers:
            o.data.uv_layers.active.name = "UVMap"
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = g
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    joined[g] = j

# ------------------------------------------------------------------ bake soft occlusion (upholstery only)
for o in obj:
    o.hide_render = True
for j in joined.values():
    j.hide_render = False
up = joined["upholstery"]
for a in list(up.data.color_attributes):
    up.data.color_attributes.remove(a)
ca = up.data.color_attributes.new("AO", "BYTE_COLOR", "POINT")   # per vertex: no extra vertex splits
up.data.color_attributes.active_color = ca
scene.render.engine = "CYCLES"
# 512 samples: at 64 the per-vertex occlusion on the thin welts was noisy
# (neighbouring rings got different darkness -> a dashed cord)
scene.cycles.samples = 512
scene.cycles.device = "GPU"
scene.world.light_settings.distance = 0.12
for s in bpy.context.selected_objects:
    s.select_set(False)
up.select_set(True)
bpy.context.view_layer.objects.active = up
t0 = time.time()
bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
say(f"AO baked in {time.time() - t0:.1f}s")
ao = np.empty(len(up.data.vertices) * 4, dtype=np.float32)
ca.data.foreach_get("color", ao)
ao4 = ao.reshape(-1, 4)
wid = np.zeros(len(up.data.vertices), dtype=np.int32)
up.data.attributes["welt_id"].data.foreach_get("value", wid)
report["welt_vertices"] = int((wid == 1).sum())
ao = ao4[:, 0]
AO_FLOOR = 0.55   # soft: open surfaces 1.0, deepest joints 0.55 (site's own AO goes down to ~0.5)
report["ao"] = {"raw_mean": round(float(ao.mean()), 3), "raw_p5": round(float(np.percentile(ao, 5)), 3), "floor": AO_FLOOR}

# ------------------------------------------------------------------ write GLB
def mesh_arrays(o, with_color):
    me = o.data
    me.calc_loop_triangles()
    nl = len(me.loops)
    co = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lv = np.empty(nl, dtype=np.int64)
    me.loops.foreach_get("vertex_index", lv)
    nrm = np.empty(nl * 3, dtype=np.float32)
    me.corner_normals.foreach_get("vector", nrm)
    nrm = nrm.reshape(-1, 3)
    uv = np.zeros((nl, 2), dtype=np.float32)
    if me.uv_layers:
        me.uv_layers.active.data.foreach_get("uv", uv.ravel())
    if with_color:
        c = np.empty(len(me.vertices) * 4, dtype=np.float32)
        me.color_attributes["AO"].data.foreach_get("color", c)
        c = c.reshape(-1, 4)[:, 0][lv]
        c = AO_FLOOR + (1 - AO_FLOOR) * np.clip(c, 0, 1)
    else:
        c = np.ones(nl, dtype=np.float32)
    tri = np.empty(len(me.loop_triangles) * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("loops", tri)
    # one glTF vertex per unique (position, normal, uv, colour) loop
    nq = np.round(nrm * 127).astype(np.int8)
    cq = np.round(c * 255).astype(np.uint8)
    key = np.concatenate([lv[:, None].astype(np.float64), nq.astype(np.float64), np.round(uv, 5).astype(np.float64), cq[:, None].astype(np.float64)], 1)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    first = np.zeros(len(uniq), dtype=np.int64)
    first[inv[::-1]] = np.arange(nl)[::-1]
    # Blender Z-up (front -Y) -> glTF Y-up (front +Z): (x, y, z) -> (x, z, -y)
    P = co[lv[first]][:, [0, 2, 1]] * np.array([1, 1, -1], dtype=np.float32)
    Nn = nrm[first][:, [0, 2, 1]] * np.array([1, 1, -1], dtype=np.float32)
    Nn /= np.linalg.norm(Nn, axis=1, keepdims=True) + 1e-12
    UV = uv[first].copy()
    UV[:, 1] = 1.0 - UV[:, 1]                   # glTF image origin at the top
    C = np.repeat(cq[first][:, None], 3, axis=1)
    idx = inv[tri].astype(np.uint32)
    return P.astype(np.float32), np.round(Nn * 127).astype(np.int8), UV.astype(np.float32), C, idx


bin_chunks, views, accessors = [], [], []
offset = 0


def add(arr, comp, type_, target, normalized=False, minmax=False):
    global offset
    raw = arr.tobytes()
    pad = (-len(raw)) % 4
    bin_chunks.append(raw + b"\0" * pad)
    views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target})
    offset += len(raw) + pad
    acc = {"bufferView": len(views) - 1, "componentType": comp, "count": int(arr.shape[0] if arr.ndim > 1 else arr.size), "type": type_}
    if normalized:
        acc["normalized"] = True
    if minmax:
        acc["min"] = [int(x) if arr.dtype.kind == "i" else float(x) for x in arr.min(0)]
        acc["max"] = [int(x) if arr.dtype.kind == "i" else float(x) for x in arr.max(0)]
    accessors.append(acc)
    return len(accessors) - 1


def pad4(a):
    """int8 VEC3 / uint8 VEC3 need 4-byte aligned elements: store as VEC4 with w = 0 / 255."""
    w = np.zeros((a.shape[0], 1), dtype=a.dtype) if a.dtype == np.int8 else np.full((a.shape[0], 1), 255, dtype=a.dtype)
    return np.concatenate([a, w], 1)


nodes, meshes, materials = [], [], []
MAT = {"upholstery": "fabric", "frame_wood": "frame-wood", "legs": "legs"}
stats = {}
for g in ("upholstery",):
    P, Nq, UV, C, idx = mesh_arrays(joined[g], g == "upholstery")
    # positions as normalised int16 in the node's own box (node translation /
    # scale de-quantise them): 2.6 m / 65535 = 0.04 mm steps
    mn, mx = P.min(0), P.max(0)
    centre, half = (mn + mx) / 2, np.maximum((mx - mn) / 2, 1e-6)
    Pq = np.round((P - centre) / half * 32767).astype(np.int16)
    attrs = {"POSITION": add(Pq, 5122, "VEC3", 34962, normalized=True, minmax=True),
             "NORMAL": add(Nq.copy(), 5120, "VEC3", 34962, normalized=True),
             "TEXCOORD_0": add(UV, 5126, "VEC2", 34962)}
    if g == "upholstery":
        attrs["COLOR_0"] = add(pad4(C), 5121, "VEC4", 34962, normalized=True)
    ind = add(idx, 5125, "SCALAR", 34963)
    materials.append({"name": MAT[g], "pbrMetallicRoughness": {"baseColorFactor": [0.8, 0.8, 0.8, 1], "metallicFactor": 0, "roughnessFactor": 0.9}})
    meshes.append({"name": g, "primitives": [{"attributes": attrs, "indices": ind, "material": len(materials) - 1}]})
    nodes.append({"name": g, "mesh": len(meshes) - 1, "translation": centre.astype(float).tolist(),
                  "scale": half.astype(float).tolist()})
    stats[g] = {"vertices": int(len(P)), "triangles": int(len(idx) // 3),
                "bbox_m": [P.min(0).round(4).tolist(), P.max(0).round(4).tolist()]}

# int8 VEC3 normals: glTF requires each vertex element to start on a 4-byte
# boundary, so the normal views are re-packed with a byteStride of 4
new_chunks, new_views, off = [], [], 0
strided = {}
for m in meshes:
    a = m["primitives"][0]["attributes"]
    strided[a["NORMAL"]] = (np.int8, 4)        # 3 x int8 + 1 pad
    strided[a["POSITION"]] = (np.int16, 8)     # 3 x int16 + 2 pad
for vi, (chunk, view) in enumerate(zip(bin_chunks, views)):
    acc_i = next(i for i, a in enumerate(accessors) if a["bufferView"] == vi)
    raw = chunk[:view["byteLength"]]
    view = dict(view)
    if acc_i in strided:
        dt, stride = strided[acc_i]
        a3 = np.frombuffer(raw, dtype=dt).reshape(-1, 3)
        raw = np.concatenate([a3, np.zeros((len(a3), 1), dt)], 1).tobytes()
        view["byteStride"] = stride
    pad = (-len(raw)) % 4
    view["byteOffset"], view["byteLength"] = off, len(raw)
    new_chunks.append(raw + b"\0" * pad)
    new_views.append(view)
    off += len(raw) + pad
binary = b"".join(new_chunks)
doc = {
    "asset": {"version": "2.0", "generator": "Forma Studio tools/blender/export_web_forma_one.py (Blender " + bpy.app.version_string + ")"},
    "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
    "scene": 0, "scenes": [{"name": f"forma-one-{SIZE}", "nodes": list(range(len(nodes)))}],
    "nodes": nodes, "meshes": meshes, "materials": materials, "accessors": accessors,
    "bufferViews": new_views, "buffers": [{"byteLength": len(binary)}],
    "extras": {"units": "metres", "up": "+Y", "front": "+Z", "legs": "light oak, 12 cm (not included)",
               "uv": {"fabric": "texture tiles of 0.271 m (site linen tile)"},
               "color0": f"soft occlusion, {AO_FLOOR}..1"},
}
js = json.dumps(doc, separators=(",", ":")).encode()
js += b" " * ((-len(js)) % 4)
glb = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binary))
glb += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binary), 0x004E4942) + binary
path = DST / f"{NAME}.glb"
path.write_bytes(glb)
report["nodes"] = stats
report["triangles_total"] = sum(s["triangles"] for s in stats.values())
report["triangles_high_total"] = sum(p["tris_high"] for p in report["parts"].values())
report["glb_bytes"] = len(glb)
(DST / f"{NAME}_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
for k in ("nodes", "triangles_total", "triangles_high_total", "glb_bytes", "ao"):
    say(k, report[k])
say("written", path)
say("FORMA_WEB_EXPORT_OK (source scene not saved)")
