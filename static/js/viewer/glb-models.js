// Approved Blender models for the configurator (v10).
//
// Forma Corner: the upholstery (cushions, welts, base, arms, back panel) comes
// from a light GLB exported from the approved Blender master scene
// (artifacts/blender/forma_corner/, tools/blender/export_web.py). The wooden
// frame and the supports stay the site's own procedural parts, so every leg
// option keeps working; the GLB upholstery is moved up / down with the leg
// height (it was exported on the 15 cm walnut cone legs).
//
// ROLLBACK: set `enabled: false` below (or open a page with ?model=procedural)
// - the configurator then builds the previous procedural Forma Corner with the
// site's standard lighting. Nothing else depends on this file.
//
// The GLB is the compact glTF 2.0 that export_web.py writes (KHR_mesh_quantization:
// int16 positions de-quantised by the node translation / scale, int8 normals,
// uint8 colours = baked soft occlusion, float UVs in texture tiles, uint32
// indices). The project has no GLTFLoader, so this is a small reader for it.
import * as THREE from 'three';

export const GLB_MODELS = {
  'forma-corner': {
    enabled: true,
    url: '/static/models/forma-corner/forma_corner_web.glb?v=66109d68',
    part: 'upholstery',
    exportLegHeightM: 0.15,           // legs the GLB was exported with (walnut cone)
    exportFabric: 'linen',            // UVs are in tiles of this fabric's texture
    exportChaise: 'right',            // left = mirrored in x
    // Accepted look (artifacts/blender/forma_corner/web/forma_corner_web_look.json, "v3").
    // Only while this model is shown; other products keep the site defaults.
    look: { exposure: 1.1, environment: 0.55, key: 3.2, detailContrast: 0.8, aoStrength: 0.7 },
    // 3.6 mm welts are ~1 screen pixel at the normal distance: desktop screens
    // render at pixel ratio 2 and, when the camera rests, a 16-sample
    // supersampled still frame is shown (removes the dashed look of the welts).
    desktopPixelRatio: 2,
    stillFrameSamples: 16,
  },
  // Forma One (v11): seat cushions rebuilt in Blender with the Forma Corner
  // method (artifacts/blender/forma_one/, tools/blender/forma_one_cushions_v2.py,
  // export_web_forma_one.py); back cushions keep the site's shape with a
  // thinner cord, arms, deck and back frame are the site's own parts. One GLB
  // per size; legs stay procedural (moved by the leg height like Forma Corner).
  // ROLLBACK: `enabled: false` (or ?model=procedural) = the previous procedural Forma One.
  'forma-one': {
    enabled: true,
    urls: {
      2: '/static/models/forma-one/forma_one_two_seat_web.glb?v=3fd879cd',
      3: '/static/models/forma-one/forma_one_three_seat_web.glb?v=acc9cbcf',
    },
    part: 'upholstery',
    exportLegHeightM: 0.12,           // light oak legs
    exportFabric: 'linen',
    // The same approved look and welt handling as Forma Corner.
    look: { exposure: 1.1, environment: 0.55, key: 3.2, detailContrast: 0.8, aoStrength: 0.7 },
    desktopPixelRatio: 2,
    stillFrameSamples: 16,
  },
};

/** URL of the model's GLB for this configuration (per seat count where the model has several), or null. */
export function glbUrl(m, config) {
  if (m.urls) return (config && m.urls[config.seats]) || null;
  return m.url || null;
}

export function glbModelFor(product, config) {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('model') === 'procedural') return null;
  const m = GLB_MODELS[product];
  return m && m.enabled && glbUrl(m, config) ? m : null;
}

// ---------- reader ----------
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export function parseGLB(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const bin = 20 + jsonLen + 8;
  const read = (i) => {
    const a = json.accessors[i];
    const v = json.bufferViews[a.bufferView];
    const T = COMP[a.componentType];
    const n = SIZE[a.type];
    if (a.componentType === 5125) return new Uint32Array(buf.slice(bin + v.byteOffset, bin + v.byteOffset + a.count * 4));
    const step = (v.byteStride || n * T.BYTES_PER_ELEMENT) / T.BYTES_PER_ELEMENT;
    const src = new T(buf, bin + v.byteOffset, (a.count - 1) * step + n);
    const div = a.normalized ? NORM[a.componentType] : 1;
    const out = new Float32Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = Math.max(src[k * step + c] / div, a.normalized ? -1 : -Infinity);
    return out;
  };
  const parts = {};
  for (const node of json.nodes) {
    const prim = json.meshes[node.mesh].primitives[0];
    const t = node.translation || [0, 0, 0];
    const s = node.scale || [1, 1, 1];
    const position = read(prim.attributes.POSITION);
    for (let k = 0; k < position.length; k += 3) for (let c = 0; c < 3; c++) position[k + c] = position[k + c] * s[c] + t[c];
    parts[node.name] = {
      position,
      normal: read(prim.attributes.NORMAL),
      uv: read(prim.attributes.TEXCOORD_0),
      color: prim.attributes.COLOR_0 !== undefined ? read(prim.attributes.COLOR_0) : null,
      index: read(prim.indices),
    };
  }
  return { json, parts };
}

/**
 * Geometry for the viewer: UVs from texture tiles back to the site's UV space
 * (inverse of the export fabric's texture matrix, so any fabric then tiles at
 * its real size), mirrored for the left chaise, lifted by `dy` metres.
 */
export function makeGeometry(p, texMatrix, { mirror = false, dy = 0 } = {}) {
  const nv = p.position.length / 3;
  const pos = p.position.slice();
  const nor = p.normal.slice();
  for (let k = 0; k < nv; k++) {
    const l = Math.hypot(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]) || 1;
    nor[k * 3] /= l; nor[k * 3 + 1] /= l; nor[k * 3 + 2] /= l;
    pos[k * 3 + 1] += dy;
    if (mirror) { pos[k * 3] = -pos[k * 3]; nor[k * 3] = -nor[k * 3]; }
  }
  const inv = texMatrix.clone().invert();
  const uv = new Float32Array(nv * 2);
  const w = new THREE.Vector3();
  for (let k = 0; k < nv; k++) {
    w.set(p.uv[k * 2], 1 - p.uv[k * 2 + 1], 1).applyMatrix3(inv);
    uv[k * 2] = w.x; uv[k * 2 + 1] = w.y;
  }
  const idx = p.index.slice();
  if (mirror) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (p.color) {
    const c = new Float32Array(nv * 3);
    for (let k = 0; k < nv; k++) { c[k * 3] = p.color[k * 4]; c[k * 3 + 1] = p.color[k * 4 + 1]; c[k * 3 + 2] = p.color[k * 4 + 2]; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Copy of a fabric detail map with its contrast around 0.5 scaled by k (the texture itself is unchanged). */
export function softenedDetail(map, k) {
  if (!map || !map.image || k === 1) return map;
  const img = map.image;
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const id = g.getImageData(0, 0, cv.width, cv.height);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = 127.5 + k * (d[i + c] - 127.5);
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = map.wrapS; t.wrapT = map.wrapT; t.colorSpace = map.colorSpace;
  t.repeat.copy(map.repeat); t.offset.copy(map.offset); t.rotation = map.rotation; t.center.copy(map.center);
  t.anisotropy = map.anisotropy;
  return t;
}

export function textureMatrix(mat) {
  const t = mat.map || mat.normalMap || mat.roughnessMap;
  if (!t) return new THREE.Matrix3();
  t.updateMatrix();
  return t.matrix.clone();
}

export function halton(i, b) {
  let f = 1, x = 0;
  while (i > 0) { f /= b; x += f * (i % b); i = Math.floor(i / b); }
  return x;
}
