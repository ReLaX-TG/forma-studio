// Dev tooling (not shipped to visitors): exports a catalogue model, exactly as
// the site builds it, to a GLB file for Blender. Open
// /dev/tests/export_glb.html?product=forma-corner&chaise=right&fabric=linen&color=ivory&legs=walnut-cone
// with scripts\dev_run.py running; the GLB and a JSON report are saved to
// artifacts/blender/<model>/export/.
//
// The project has no GLTFExporter, so this is a small, explicit glTF 2.0
// writer for what the viewer actually uses:
//  - every mesh becomes its own node (named after its part: seat cushion,
//    back cushion, arm, frame, leg...), transforms baked in (world space);
//  - POSITION, NORMAL, TEXCOORD_0 and COLOR_0 (the soft occlusion the site
//    keeps in vertex colours); indices as uint32;
//  - materials as glTF PBR: base colour, normal and roughness maps from the
//    same canvases the site renders with, plus sheen / clearcoat extensions.
// UVs are written with each material's texture transform applied (repeat in
// metres, wood rotation) and flipped to glTF's top-left image origin, so the
// textures need no KHR_texture_transform in Blender.
import * as THREE from 'three';
import { SofaViewer } from '/static/js/viewer/sofa3d.js';
import { loadCatalog } from '/static/js/core/catalog.js';

const status = document.getElementById('status');
const reportEl = document.getElementById('report');
const q = new URLSearchParams(location.search);
const code = q.get('product') || 'forma-corner';
const target = `blender-${code}`;

const catalog = await loadCatalog();
const product = catalog.product(code);
const selection = { ...product.defaultSelection };
for (const g of product.groups) if (q.get(g.code)) selection[g.code] = q.get(g.code);
const check = catalog.validate(code, selection);
if (!check.ok) throw new Error(`invalid selection ${JSON.stringify(selection)}: ${check.reason}`);
const config = catalog.viewerConfig(product, selection);

// glbModels: false - this tool exports the procedural model, never the approved GLB.
const viewer = new SofaViewer(document.getElementById('stage'), { reducedMotion: true, glbModels: false });
await viewer.apply(config);
viewer.sofa.updateMatrixWorld(true);
status.textContent = 'Exporting…';

// ---------- part names ----------
const meshes = [];
const counters = {};
const next = (k) => { counters[k] = (counters[k] || 0) + 1; return counters[k]; };
let lastSoft = 'part';
function nameOf(mesh, group) {
  const t = mesh.userData.formaPart;
  const i = mesh.userData.index;
  const box = new THREE.Box3().setFromObject(mesh);
  const cx = (box.min.x + box.max.x) / 2;
  if (group === 'legs') {
    if (t === 'frame-wood') return 'frame_wood';
    return `leg_${next('leg')}`;
  }
  switch (t) {
    case 'seat': lastSoft = i === 2 ? 'chaise_cushion' : `seat_cushion_${i + 1}`; return lastSoft;
    case 'back': lastSoft = `back_cushion_${i + 1}`; return lastSoft;
    case 'arm': return cx < 0 ? 'arm_left' : 'arm_right';
    case 'frame': return 'back_panel';
    case 'base': return `base_${next('base')}`;
    case 'welt': return `welt_${lastSoft}_${next(`welt-${lastSoft}`)}`;
    default: return `${t || 'part'}_${next(t || 'part')}`;
  }
}
viewer.body.traverse((o) => { if (o.isMesh && o.visible) meshes.push({ mesh: o, name: nameOf(o, 'body'), group: 'body' }); });
viewer.legs.traverse((o) => { if (o.isMesh && o.visible) meshes.push({ mesh: o, name: nameOf(o, 'legs'), group: 'legs' }); });

// ---------- binary buffer ----------
const chunks = [];
let byteLength = 0;
const json = {
  asset: { version: '2.0', generator: 'Forma Studio export_glb.js (three.js r170 scene -> glTF 2.0)' },
  scene: 0, scenes: [{ name: code, nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [],
  materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
  buffers: [], extensionsUsed: [],
};
function addView(bytes, target) {
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(new Uint8Array(pad)); byteLength += pad; }
  const view = { buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength };
  if (target) view.target = target;
  chunks.push(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  byteLength += bytes.byteLength;
  json.bufferViews.push(view);
  return json.bufferViews.length - 1;
}
function addAccessor(array, type, componentType, target, minmax = false) {
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
  const acc = { bufferView: addView(array, target), componentType, count: array.length / comps, type };
  if (minmax) {
    const min = new Array(comps).fill(Infinity);
    const max = new Array(comps).fill(-Infinity);
    for (let i = 0; i < array.length; i += comps) {
      for (let c = 0; c < comps; c++) { min[c] = Math.min(min[c], array[i + c]); max[c] = Math.max(max[c], array[i + c]); }
    }
    acc.min = min;
    acc.max = max;
  }
  json.accessors.push(acc);
  return json.accessors.length - 1;
}

// ---------- images ----------
function canvasBytes(canvas, mime, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => b.arrayBuffer().then((ab) => resolve(new Uint8Array(ab))), mime, quality));
}
const imageCache = new Map();
async function addImage(key, canvas, mime = 'image/png', quality) {
  if (imageCache.has(key)) return imageCache.get(key);
  const bytes = await canvasBytes(canvas, mime, quality);
  json.images.push({ name: key, mimeType: mime, bufferView: addView(bytes) });
  json.textures.push({ sampler: 0, source: json.images.length - 1, name: key });
  const idx = json.textures.length - 1;
  imageCache.set(key, idx);
  return idx;
}
function toCanvas(image) {
  if (image instanceof HTMLCanvasElement) return image;
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d').drawImage(image, 0, 0);
  return c;
}
const lin2srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** Fabric: the site multiplies a neutral detail map (0.5 = average) by colour x 2. Baked here. */
function bakeFabricColor(detailCanvas, color) {
  const c = document.createElement('canvas');
  c.width = detailCanvas.width;
  c.height = detailCanvas.height;
  const src = detailCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  const ctx = c.getContext('2d');
  const out = ctx.createImageData(c.width, c.height);
  let clipped = 0;
  const rgb = [color.r, color.g, color.b];
  for (let i = 0; i < src.length; i += 4) {
    const d = src[i] / 255;
    for (let ch = 0; ch < 3; ch++) {
      const lin = d * rgb[ch];
      if (lin > 1) clipped += 1;
      out.data[i + ch] = Math.round(lin2srgb(Math.min(1, lin)) * 255);
    }
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return { canvas: c, clippedShare: clipped / (src.length / 4 * 3) };
}
/** glTF metallicRoughness: roughness in G, metalness in B. */
function roughnessToMR(roughCanvas) {
  const c = document.createElement('canvas');
  c.width = roughCanvas.width;
  c.height = roughCanvas.height;
  const src = roughCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  const ctx = c.getContext('2d');
  const out = ctx.createImageData(c.width, c.height);
  for (let i = 0; i < src.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = src[i];
    out.data[i + 2] = 0;
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

// ---------- materials ----------
const materialIndex = new Map();
const notes = [];
async function addMaterial(mat) {
  if (materialIndex.has(mat)) return materialIndex.get(mat);
  const m = { name: mat.name || `material_${json.materials.length}`, pbrMetallicRoughness: {}, extensions: {}, doubleSided: false };
  const pbr = m.pbrMetallicRoughness;
  const isFabric = (mat.name || '').startsWith('fabric-');
  if (mat.map) {
    if (isFabric) {
      const baked = bakeFabricColor(toCanvas(mat.map.image), mat.color);
      notes.push(`${m.name}: base colour = detail map x colour (baked); ${(baked.clippedShare * 100).toFixed(2)} % of channel values clipped at 1.0`);
      pbr.baseColorTexture = { index: await addImage(`${m.name}_basecolor`, baked.canvas, 'image/png') };
      pbr.baseColorFactor = [1, 1, 1, 1];
    } else {
      pbr.baseColorTexture = { index: await addImage(`${m.name}_basecolor`, toCanvas(mat.map.image), 'image/png') };
      pbr.baseColorFactor = [mat.color.r, mat.color.g, mat.color.b, 1];
    }
  } else {
    pbr.baseColorFactor = [mat.color.r, mat.color.g, mat.color.b, 1];
  }
  pbr.metallicFactor = mat.metalness ?? 0;
  pbr.roughnessFactor = mat.roughness ?? 1;
  if (mat.roughnessMap) pbr.metallicRoughnessTexture = { index: await addImage(`${m.name}_roughness`, roughnessToMR(toCanvas(mat.roughnessMap.image)), 'image/png') };
  if (mat.normalMap) m.normalTexture = { index: await addImage(`${m.name}_normal`, toCanvas(mat.normalMap.image), 'image/png'), scale: mat.normalScale.x };
  if (mat.sheen > 0) {
    const s = mat.sheenColor.clone().multiplyScalar(mat.sheen);
    m.extensions.KHR_materials_sheen = { sheenColorFactor: [s.r, s.g, s.b], sheenRoughnessFactor: mat.sheenRoughness };
    if (!json.extensionsUsed.includes('KHR_materials_sheen')) json.extensionsUsed.push('KHR_materials_sheen');
  }
  if (mat.clearcoat > 0) {
    m.extensions.KHR_materials_clearcoat = { clearcoatFactor: mat.clearcoat, clearcoatRoughnessFactor: mat.clearcoatRoughness };
    if (!json.extensionsUsed.includes('KHR_materials_clearcoat')) json.extensionsUsed.push('KHR_materials_clearcoat');
  }
  if (!Object.keys(m.extensions).length) delete m.extensions;
  m.extras = { threeMaterial: mat.type, vertexColors: !!mat.vertexColors, anisotropy: mat.anisotropy || 0 };
  json.materials.push(m);
  const idx = json.materials.length - 1;
  materialIndex.set(mat, idx);
  return idx;
}

// ---------- meshes ----------
const report = { product: code, selection, catalogueDimensionsCm: catalog.dimensions(product, selection), parts: [] };
const total = new THREE.Box3();
for (const { mesh, name, group } of meshes) {
  const geo = mesh.geometry.index ? mesh.geometry : mesh.geometry.toNonIndexed();
  const m = mesh.matrixWorld;
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const flip = m.determinant() < 0;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const col = geo.attributes.color;
  const P = new Float32Array(pos.count * 3);
  const N = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(m);
    P.set([v.x, v.y, v.z], i * 3);
    v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    N.set([v.x, v.y, v.z], i * 3);
  }
  const prim = { attributes: { POSITION: addAccessor(P, 'VEC3', 5126, 34962, true), NORMAL: addAccessor(N, 'VEC3', 5126, 34962) } };
  if (uv) {
    const tex = mesh.material.map || mesh.material.normalMap || mesh.material.roughnessMap;
    const tm = tex ? (tex.updateMatrix(), tex.matrix) : new THREE.Matrix3();
    const T = new Float32Array(uv.count * 2);
    const w = new THREE.Vector3();
    for (let i = 0; i < uv.count; i++) {
      w.set(uv.getX(i), uv.getY(i), 1).applyMatrix3(tm);
      T[i * 2] = w.x;
      T[i * 2 + 1] = 1 - w.y; // glTF: image origin at the top
    }
    prim.attributes.TEXCOORD_0 = addAccessor(T, 'VEC2', 5126, 34962);
  }
  if (col) {
    const C = new Float32Array(col.count * 3);
    for (let i = 0; i < col.count; i++) C.set([col.getX(i), col.getY(i), col.getZ(i)], i * 3);
    prim.attributes.COLOR_0 = addAccessor(C, 'VEC3', 5126, 34962);
  }
  let idx;
  if (geo.index) {
    idx = new Uint32Array(geo.index.array);
  } else {
    idx = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) idx[i] = i;
  }
  if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  prim.indices = addAccessor(idx, 'SCALAR', 5125, 34963);
  prim.material = await addMaterial(mesh.material);
  json.meshes.push({ name, primitives: [prim] });
  json.nodes.push({ name, mesh: json.meshes.length - 1, extras: { formaPart: mesh.userData.formaPart || null, index: mesh.userData.index ?? null, group } });
  json.scenes[0].nodes.push(json.nodes.length - 1);
  const b = new THREE.Box3().setFromObject(mesh);
  total.union(b);
  report.parts.push({
    name, group, material: mesh.material.name, vertices: pos.count, triangles: idx.length / 3,
    bboxCm: { min: b.min.toArray().map((x) => +(x * 100).toFixed(1)), max: b.max.toArray().map((x) => +(x * 100).toFixed(1)) },
  });
}
report.totalBoundsCm = {
  width: +((total.max.x - total.min.x) * 100).toFixed(2),
  depth: +((total.max.z - total.min.z) * 100).toFixed(2),
  height: +(total.max.y * 100).toFixed(2),
  minY: +(total.min.y * 100).toFixed(3),
};
report.materials = json.materials.map((m) => m.name);
report.images = json.images.map((im) => im.name);
report.notes = notes;
report.axes = 'three.js / glTF: +Y up, the sofa faces +Z, the chaise is on +X (viewer\'s right when facing the sofa). Units: metres.';

// ---------- GLB ----------
json.buffers.push({ byteLength });
if (!json.extensionsUsed.length) delete json.extensionsUsed;
const enc = new TextEncoder();
let jsonBytes = enc.encode(JSON.stringify(json));
const jpad = (4 - (jsonBytes.length % 4)) % 4;
if (jpad) { const t = new Uint8Array(jsonBytes.length + jpad); t.set(jsonBytes); t.fill(0x20, jsonBytes.length); jsonBytes = t; }
const bpad = (4 - (byteLength % 4)) % 4;
const binLength = byteLength + bpad;
const totalLength = 12 + 8 + jsonBytes.length + 8 + binLength;
const glb = new Uint8Array(totalLength);
const dv = new DataView(glb.buffer);
dv.setUint32(0, 0x46546c67, true); // 'glTF'
dv.setUint32(4, 2, true);
dv.setUint32(8, totalLength, true);
dv.setUint32(12, jsonBytes.length, true);
dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
glb.set(jsonBytes, 20);
let o = 20 + jsonBytes.length;
dv.setUint32(o, binLength, true);
dv.setUint32(o + 4, 0x004e4942, true); // 'BIN\0'
o += 8;
for (const c of chunks) { glb.set(c, o); o += c.byteLength; }
report.glbBytes = totalLength;

function dataUrl(blob) {
  return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
}
// sofas keep their historical names; other products: code + every option of the selection
const base = (selection.legs
  ? `${code}_${selection.chaise || selection.size || 'na'}_${selection.fabric}_${selection.color}_${selection.legs}`
  : [code, ...product.groups.map((g) => selection[g.code])].join('_')).replace(/-/g, '_');
if (q.has('name')) window.exportName = base;
const post = async (name, blob) => fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, target, dataUrl: await dataUrl(blob) }) }).then((r) => r.json());
const savedGlb = await post(base, new Blob([glb], { type: 'model/gltf-binary' }));
const savedReport = await post(`${base}_report`, new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
window.exportResult = { savedGlb, savedReport, report };
reportEl.textContent = JSON.stringify({ savedGlb, savedReport, totalBoundsCm: report.totalBoundsCm, parts: report.parts.length }, null, 2);
status.textContent = 'Done';
