// Dev test view (not the configurator, not shipped to visitors):
// Forma Corner as the light GLB exported from the Blender master scene
// (tools/blender/export_web.py), shown in the site's own viewer: same studio,
// lights, contact shadow, camera rules and the SAME fabric / wood materials,
// so colours and fabrics switch exactly as in the configurator.
//
// The project has no GLTFLoader, so this is a small reader for exactly what
// export_web.py writes (glTF 2.0 binary, KHR_mesh_quantization: int16
// positions de-quantised by node translation/scale, int8 normals, uint8
// colours, float UVs, uint32 indices). No new packages.
//
// UVs in the file are in texture-tile space (as in Blender); they are turned
// back into the site's UV space with the inverse of the site materials' own
// texture matrices, so any fabric / wood finish then tiles at its real size.
import * as THREE from 'three';
import { SofaViewer } from '/static/js/viewer/sofa3d.js';
import { loadCatalog } from '/static/js/core/catalog.js';

// ?glb=forma_corner_web_v1.glb loads an earlier export for before / after comparisons
const GLB_NAME = (new URLSearchParams(location.search).get('glb') || 'forma_corner_web.glb').replace(/[^a-z0-9_.-]/g, '');
const GLB_URL = `/dev/models/${GLB_NAME}`;
const statsEl = document.getElementById('stats');
const stage = document.getElementById('stage');
const log = {};
const tStart = performance.now();

// ---------- GLB reader ----------
const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function parseGLB(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const read = (i) => {
    const a = json.accessors[i];
    const v = json.bufferViews[a.bufferView];
    const T = COMP[a.componentType];
    const n = SIZE[a.type];
    const stride = v.byteStride || n * T.BYTES_PER_ELEMENT;
    const out = new Float32Array(a.count * n);
    const src = new T(buf, binStart + v.byteOffset, (a.count - 1) * stride / T.BYTES_PER_ELEMENT + n);
    const step = stride / T.BYTES_PER_ELEMENT;
    const div = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const x = src[k * step + c] / div;
      out[k * n + c] = a.normalized && div > 200 && a.componentType % 2 === 0 ? Math.max(x, -1) : x;
    }
    return { array: a.componentType === 5125 ? new Uint32Array(buf.slice(binStart + v.byteOffset, binStart + v.byteOffset + v.byteLength)) : out, n };
  };
  const parts = {};
  for (const node of json.nodes) {
    const prim = json.meshes[node.mesh].primitives[0];
    const t = node.translation || [0, 0, 0];
    const s = node.scale || [1, 1, 1];
    const pos = read(prim.attributes.POSITION).array;
    for (let k = 0; k < pos.length; k += 3) for (let c = 0; c < 3; c++) pos[k + c] = pos[k + c] * s[c] + t[c];
    parts[node.name] = {
      position: pos,
      normal: read(prim.attributes.NORMAL).array,
      uv: read(prim.attributes.TEXCOORD_0).array,
      color: prim.attributes.COLOR_0 !== undefined ? read(prim.attributes.COLOR_0).array : null,
      index: read(prim.indices).array,
    };
  }
  return { json, parts };
}

/** Build a BufferGeometry: site UVs from tile UVs, optional mirror for the left chaise. */
function makeGeometry(p, texMatrix, mirror) {
  const g = new THREE.BufferGeometry();
  const pos = p.position.slice();
  const nor = p.normal.slice();
  const nv = pos.length / 3;
  for (let k = 0; k < nv; k++) {
    const l = Math.hypot(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2]) || 1;
    nor[k * 3] /= l; nor[k * 3 + 1] /= l; nor[k * 3 + 2] /= l;
    if (mirror) { pos[k * 3] = -pos[k * 3]; nor[k * 3] = -nor[k * 3]; }
  }
  // tile UV (u, 1 - v_glTF) -> site UV = M^-1 * tile UV
  const inv = texMatrix.clone().invert();
  const uv = new Float32Array(nv * 2);
  const w = new THREE.Vector3();
  for (let k = 0; k < nv; k++) {
    w.set(p.uv[k * 2], 1 - p.uv[k * 2 + 1], 1).applyMatrix3(inv);
    uv[k * 2] = w.x; uv[k * 2 + 1] = w.y;
  }
  const idx = p.index.slice();
  if (mirror) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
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

// ---------- catalogue + viewer ----------
const catalog = await loadCatalog();
const product = catalog.product('forma-corner');
// The GLB was made from: chaise right, linen, ivory, walnut cone legs.
let selection = { ...product.defaultSelection };
const want = { chaise: 'right', fabric: 'linen', color: 'ivory', legs: 'walnut-cone' };
for (const [k, v] of Object.entries(want)) if (catalog.option(product, k, v)) selection[k] = v;
selection = catalog.repair(product, selection).selection;

// glbModels: false - this test page swaps in the GLB itself (and compares with the procedural model).
const viewer = new SofaViewer(stage, { glbModels: false });
// The welts are 3.6 mm cords: on a desktop screen with devicePixelRatio 1 the
// back-cushion top welt is thinner than a pixel and, with 4x MSAA only, breaks
// into short dark dashes that crawl while rotating / zooming (checked: not the
// baked occlusion, not the shadow map, not hidden by the decimated cushion -
// 0.1 % of its visible vertices). Rendering at pixel ratio 2 resolves it.
// Desktop only; small / touch screens keep the site's own setting (max 1.5).
const PIXEL_RATIO = viewer.isSmall ? null : Math.min(2, Math.max(window.devicePixelRatio || 1, 2));
if (PIXEL_RATIO) {
  viewer.renderer.setPixelRatio(PIXEL_RATIO);
  viewer.resize();
}
let mode = new URLSearchParams(location.search).get('model') === 'site' ? 'site' : 'glb';

const tFetch0 = performance.now();
const res = await fetch(GLB_URL, { cache: 'no-store' });
const buf = await res.arrayBuffer();
log.fetchMs = Math.round(performance.now() - tFetch0);
log.glbBytes = buf.byteLength;
const tParse0 = performance.now();
const glb = parseGLB(buf);
log.parseMs = Math.round(performance.now() - tParse0);

function siteTexMatrix(mat) {
  const t = mat.map || mat.normalMap || mat.roughnessMap;
  if (!t) return new THREE.Matrix3();
  t.updateMatrix();
  return t.matrix.clone();
}

// ---------- look (test page only; the site's own viewer settings are not changed) ----------
// ?look=site : the configurator's settings as they are.
// ?look=v2   : tuned against the Blender reference (measured on the same camera):
//   - environment (HDRI) light 0.38 -> 0.75: the site lights the sofa mostly
//     with one directional key, so vertical faces and back cushions were 13-35 %
//     darker than in Blender and the weave read harsher under the raking light;
//   - exposure 1.0 -> 1.1 (tone mapping unchanged: Khronos PBR Neutral, as Blender);
//   - fabric detail map contrast x0.6 (std 0.113 -> ~0.068), the main source of the
//     fine contrast; the normal map was measured to matter very little and is unchanged;
//   - baked occlusion (vertex colours) at 60 % strength (back cushions were 154 vs 235).
// ?look=v3   : between the site and v2 - keeps v2's warm light colour (same exposure),
//   gives part of the weave and of the light modelling back (see LOOKS below).
// Any value can be overridden for tuning: &env=..&key=..&exposure=..&detail=..&ao=..
const LOOKS = {
  site: null,
  v2: { exposure: 1.1, environment: 0.75, key: 2.7, detailContrast: 0.6, aoStrength: 0.6 },
  v3: { exposure: 1.1, environment: 0.55, key: 3.2, detailContrast: 0.8, aoStrength: 0.7 },
};
const qs = new URLSearchParams(location.search);
// v3 is the accepted working look (also in artifacts/blender/forma_corner/web/forma_corner_web_look.json);
// ?look=site shows the configurator's current settings for comparison.
const LOOK = LOOKS[qs.get('look')] !== undefined ? qs.get('look') : 'v3';
const LOOK_V2 = LOOKS[LOOK] && { ...LOOKS[LOOK] };
if (LOOK_V2) {
  for (const [p, k] of [['env', 'environment'], ['key', 'key'], ['exposure', 'exposure'], ['detail', 'detailContrast'], ['ao', 'aoStrength']]) {
    if (qs.has(p)) LOOK_V2[k] = Number(qs.get(p));
  }
}
const softened = new Map();          // original map -> reduced-contrast copy
const aoUniform = { value: 1 };
function softDetail(map, k) {
  if (!map || !map.image) return map;
  if (softened.has(map)) return softened.get(map);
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
  softened.set(map, t);
  return t;
}
function applyLook(fabricMat) {
  if (!LOOK_V2) return;
  viewer.renderer.toneMappingExposure = LOOK_V2.exposure;
  viewer.scene.environmentIntensity = LOOK_V2.environment;
  viewer.keyLight.intensity = LOOK_V2.key;
  if (!fabricMat.userData.lookV2) {
    fabricMat.userData.lookV2 = { map: fabricMat.map };
    aoUniform.value = LOOK_V2.aoStrength;
    fabricMat.onBeforeCompile = (sh) => {
      sh.uniforms.aoStrength = aoUniform;
      sh.fragmentShader = `uniform float aoStrength;\n${sh.fragmentShader.replace('#include <color_fragment>',
        '#if defined( USE_COLOR )\n  diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, aoStrength );\n#endif')}`;
    };
    fabricMat.customProgramCacheKey = () => `forma-look-${LOOK}`;
    fabricMat.map = softDetail(fabricMat.map, LOOK_V2.detailContrast);
    fabricMat.needsUpdate = true;
  }
}

let glbMeshes = [];
async function show() {
  const config = catalog.viewerConfig(product, selection);
  const t0 = performance.now();
  await viewer.apply(config);
  const fabricMat = viewer.fabricMaterials.get(config.fabric);
  const legMat = viewer.legMaterials.get(config.legFinish);
  applyLook(fabricMat);
  // The tile UVs were written with linen (fabric) and walnut-natural (wood)
  // transforms; invert exactly those, whatever is selected now.
  const linenM = siteTexMatrix(await viewer.fabricMaterial('linen'));
  const woodM = siteTexMatrix(await viewer.legMaterial('walnut-natural'));
  const mirror = config.chaiseSide === 'left';
  for (const m of glbMeshes) { m.parent?.remove(m); m.geometry.dispose(); }
  glbMeshes = [];
  const add = (group, part, mat, texM) => {
    const mesh = new THREE.Mesh(makeGeometry(glb.parts[part], texM, mirror), mat);
    mesh.name = `glb-${part}`;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.glb = true;
    group.add(mesh);
    glbMeshes.push(mesh);
  };
  add(viewer.body, 'upholstery', fabricMat, linenM);
  add(viewer.legs, 'frame_wood', legMat, woodM);
  add(viewer.legs, 'legs', legMat, woodM);
  setMode(mode);
  log.applyMs = Math.round(performance.now() - t0);
  updateStats();
  window.formaSsaaReset?.();
}

function setMode(m) {
  mode = m;
  for (const g of [viewer.body, viewer.legs]) {
    for (const c of g.children) c.visible = (c.userData.glb === true) === (mode === 'glb');
  }
  viewer.renderContactShadow();
  viewer.requestRender();
  window.formaSsaaReset?.();
  renderButtons();
  updateStats();
}

function shown(o, root) {
  for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}
function visibleMeshes() {
  const list = [];
  for (const g of [viewer.body, viewer.legs]) g.traverse((o) => { if (o.isMesh && shown(o, g)) list.push(o); });
  return list;
}
function countTris() {
  let t = 0;
  for (const o of visibleMeshes()) t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  return Math.round(t);
}

function updateStats() {
  const b = new THREE.Box3();
  for (const o of visibleMeshes()) b.expandByObject(o);
  const size = b.getSize(new THREE.Vector3());
  const info = viewer.renderer.info.render;
  statsEl.textContent = [
    `модель: ${mode === 'glb' ? 'GLB з Blender' : 'поточна модель сайту'} · шезлонг ${selection.chaise} · вигляд: ${LOOK}`,
    `GLB: ${GLB_NAME}, ${(log.glbBytes / 1048576).toFixed(2)} МБ · отримання ${log.fetchMs} мс · розбір ${log.parseMs} мс`,
    `застосування (текстури, сцена): ${log.applyMs ?? '…'} мс · до першого кадру: ${log.firstFrameMs ?? '…'} мс`,
    `трикутники в кадрі: ${countTris().toLocaleString('uk-UA')} · виклики малювання: ${info.calls} · піксельний коефіцієнт ${viewer.renderer.getPixelRatio()}`,
    `габарит, см: ${(size.x * 100).toFixed(1)} × ${(size.z * 100).toFixed(1)} × ${(size.y * 100).toFixed(1)} (Ш × Г × В)`,
    log.fps ? `обертання: ${log.fps.avg} кадр/с, 95-й перцентиль кадру ${log.fps.p95} мс (${log.fps.frames} кадрів)` : 'обертання: не виміряно',
  ].join('\n');
  stage.dataset.formaWeb = JSON.stringify({ mode, chaise: selection.chaise, fabric: selection.fabric, color: selection.color,
    tris: countTris(), calls: info.calls, sizeCm: [size.x, size.z, size.y].map((v) => +(v * 100).toFixed(1)), ...log });
}

// ---------- controls ----------
function button(parent, label, pressed, onClick, extra = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.setAttribute('aria-pressed', String(!!pressed));
  const { style, ...props } = extra;
  Object.assign(el, props);
  if (style) el.style.cssText = style; // CSSOM (allowed by the site's CSP), not a style attribute
  el.addEventListener('click', onClick);
  parent.appendChild(el);
  return el;
}
async function choose(group, code) {
  selection[group] = code;
  selection = catalog.repair(product, selection, group).selection;
  await show();
}
function renderButtons() {
  const el = (id) => { const e = document.getElementById(id); e.textContent = ''; return e; };
  const m = el('model');
  button(m, 'GLB з Blender', mode === 'glb', () => setMode('glb'));
  button(m, 'Модель сайту', mode === 'site', () => setMode('site'));
  const ch = el('chaise');
  for (const o of catalog.group(product, 'chaise')?.options || []) button(ch, `шезлонг: ${o.code}`, selection.chaise === o.code, () => choose('chaise', o.code));
  const fb = el('fabric');
  for (const o of catalog.group(product, 'fabric')?.options || []) button(fb, o.code, selection.fabric === o.code, () => choose('fabric', o.code));
  const co = el('color');
  for (const o of catalog.selectableOptions(product, 'color', selection)) {
    const hex = o.attrs?.hex || o.hex || '#ccc';
    button(co, '', selection.color === o.code, () => choose('color', o.code),
      { className: 'sw', title: o.code, style: `background:${hex}` });
  }
  const v = el('views');
  button(v, 'Загальний вигляд', false, () => view('home'));
  button(v, 'Крупний план стику', false, () => view('close'));
  button(v, 'Виміряти обертання', false, () => measureFps());
  // Standard Fullscreen API (the site has no fullscreen mode yet; test only)
  button(v, document.fullscreenElement ? 'Вийти з повного екрана' : 'На весь екран', !!document.fullscreenElement, () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  });
}

function view(kind) {
  if (kind === 'home') {
    viewer.userMoved = false;
    const home = viewer.homeView(viewer.layout);
    viewer.camera.position.copy(home.position);
    viewer.controls.target.copy(home.target);
  } else {
    // front of the seat 1 | seat 2 joint (mirrored for the left chaise)
    const s = selection.chaise === 'left' ? -1 : 1;
    viewer.camera.position.set(s * -0.15, 0.78, 1.05);
    viewer.controls.target.set(s * -0.41, 0.36, 0.06);
  }
  viewer.controls.update();
  viewer.requestRender();
}

/** Turn the camera around the sofa for ~4 s and time every frame. */
function measureFps(seconds = 4) {
  return new Promise((resolve) => {
    const times = [];
    const target = viewer.controls.target.clone();
    const off = viewer.camera.position.clone().sub(target);
    let last = null;
    const t0 = performance.now();
    const step = (t) => {
      if (last !== null) times.push(t - last);
      last = t;
      const a = ((t - t0) / 1000) * 0.9;
      const p = off.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
      viewer.camera.position.copy(target).add(p);
      viewer.camera.lookAt(target);
      viewer.renderer.render(viewer.scene, viewer.camera);
      if (t - t0 < seconds * 1000) requestAnimationFrame(step);
      else {
        viewer.camera.position.copy(target).add(off);
        viewer.controls.update();
        viewer.requestRender();
        const sorted = [...times].sort((x, y) => x - y);
        const avg = times.reduce((x, y) => x + y, 0) / times.length;
        log.fps = { avg: +(1000 / avg).toFixed(1), p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), frames: times.length };
        updateStats();
        resolve(log.fps);
      }
    };
    requestAnimationFrame(step);
  });
}

await show();
requestAnimationFrame(() => requestAnimationFrame(() => {
  log.firstFrameMs = Math.round(performance.now() - tStart);
  updateStats();
}));
/** Save the current frame (canvas over the page background) via /dev/snapshot to docs/screenshots. */
async function snap(name, kind) {
  view(kind);
  await new Promise((r) => setTimeout(r, 500));
  viewer.renderer.render(viewer.scene, viewer.camera);
  const src = viewer.renderer.domElement;
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d');
  g.fillStyle = '#f3f1ed';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0);
  const res = await fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, target: 'screenshots', dataUrl: c.toDataURL('image/png') }) });
  return (await res.json()).saved;
}

/** Texture-mapping check: per triangle, metres per UV unit and the angle between the u and v threads. */
function uvStats() {
  const mesh = viewer.body.children.find((m) => m.userData.glb);
  const g = mesh.geometry;
  const P = g.attributes.position.array, U = g.attributes.uv.array, I = g.index.array, N = g.attributes.normal.array;
  const regions = { seat_tops: [], chaise_top: [], seat_fronts: [], back_cushion_fronts: [], arm_insides: [] };
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
    const e1 = [0, 1, 2].map((i) => P[b * 3 + i] - P[a * 3 + i]);
    const e2 = [0, 1, 2].map((i) => P[c * 3 + i] - P[a * 3 + i]);
    const d1 = [U[b * 2] - U[a * 2], U[b * 2 + 1] - U[a * 2 + 1]];
    const d2 = [U[c * 2] - U[a * 2], U[c * 2 + 1] - U[a * 2 + 1]];
    const det = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(det) < 1e-12) continue;
    const pu = [0, 1, 2].map((i) => (e1[i] * d2[1] - e2[i] * d1[1]) / det);
    const pv = [0, 1, 2].map((i) => (e2[i] * d1[0] - e1[i] * d2[0]) / det);
    const L = (v) => Math.hypot(...v);
    const n = [0, 1, 2].map((i) => (N[a * 3 + i] + N[b * 3 + i] + N[c * 3 + i]) / 3);
    const cc = [0, 1, 2].map((i) => (P[a * 3 + i] + P[b * 3 + i] + P[c * 3 + i]) / 3);
    const ang = Math.acos(Math.max(-1, Math.min(1, (pu[0] * pv[0] + pu[1] * pv[1] + pu[2] * pv[2]) / (L(pu) * L(pv))))) * 180 / Math.PI;
    const r = { su: L(pu), sv: L(pv), ang };
    const [x, y, z] = cc;
    const side = selection.chaise === 'left' ? -1 : 1;
    if (n[1] > 0.95 && y > 0.40 && y < 0.47 && side * x < 0.40 && z > -0.1 && z < 0.42) regions.seat_tops.push(r);
    else if (n[1] > 0.95 && y > 0.40 && y < 0.47 && side * x > 0.45 && z > -0.75 && z < -0.2) regions.chaise_top.push(r);
    else if (n[2] > 0.95 && y > 0.30 && y < 0.40 && z > 0.1 && side * x < 0.4) regions.seat_fronts.push(r);
    else if (n[2] > 0.9 && y > 0.5 && z < -0.3) regions.back_cushion_fronts.push(r);
    else if (Math.abs(n[0]) > 0.95 && Math.abs(x) > 1.1 && y > 0.45 && z > 0) regions.arm_insides.push(r);
  }
  const q = (arr, k) => { const s = arr.map((r) => r[k]).sort((p, q2) => p - q2); return [0.05, 0.5, 0.95].map((f) => +s[Math.floor(s.length * f)].toFixed(3)); };
  return Object.fromEntries(Object.entries(regions).map(([k, v]) => [k, { triangles: v.length, m_per_uv_u: q(v, 'su'), m_per_uv_v: q(v, 'sv'), thread_angle_deg: q(v, 'ang') }]));
}

// ---------- still-frame supersampling ----------
// The back-cushion top welt and its groove are ~1 screen pixel at the normal
// viewing distance. MSAA (even at pixel ratio 2) samples such a line too
// sparsely, so it breaks into short dark dashes (Blender path-traces many
// samples per pixel, so its line is continuous). When the camera rests, 16
// renders with sub-pixel jitter (Halton 2,3) are averaged into an overlay
// canvas; any camera move / option change hides it again. Off with ?ssaa=0.
const SSAA = new URLSearchParams(location.search).get('ssaa') !== '0';
const SSAA_FRAMES = 16;
const overlay = document.createElement('canvas');
overlay.className = 'ssaa';
stage.appendChild(overlay);
let ssaaTimer = 0;
let ssaaToken = 0;
const halton = (i, b) => { let f = 1, x = 0; while (i > 0) { f /= b; x += f * (i % b); i = Math.floor(i / b); } return x; };
function hideSsaa() {
  ssaaToken += 1;
  overlay.style.visibility = 'hidden';           // CSSOM: allowed by the site's CSP
  clearTimeout(ssaaTimer);
  if (SSAA) ssaaTimer = setTimeout(runSsaa, 250);
}
function runSsaa() {
  const token = ssaaToken;
  const r = viewer.renderer, cam = viewer.camera;
  const W = r.domElement.width, H = r.domElement.height;
  overlay.width = W; overlay.height = H;
  const g = overlay.getContext('2d');
  const base = cam.view && cam.view.enabled ? { ...cam.view } : null;
  for (let k = 0; k < SSAA_FRAMES; k++) {
    const jx = halton(k + 1, 2) - 0.5, jy = halton(k + 1, 3) - 0.5;
    if (base) cam.setViewOffset(base.fullWidth, base.fullHeight, base.offsetX + jx * base.fullWidth / W, base.offsetY + jy * base.fullHeight / H, base.width, base.height);
    else cam.setViewOffset(W, H, jx, jy, W, H);
    cam.updateProjectionMatrix();
    r.render(viewer.scene, cam);
    g.globalAlpha = 1 / (k + 1);
    g.drawImage(r.domElement, 0, 0);
  }
  if (base) cam.setViewOffset(base.fullWidth, base.fullHeight, base.offsetX, base.offsetY, base.width, base.height);
  else cam.clearViewOffset();
  cam.updateProjectionMatrix();
  r.render(viewer.scene, cam);                     // canvas below matches the camera again
  if (token === ssaaToken) overlay.style.visibility = 'visible';
}
viewer.controls.addEventListener('change', hideSsaa);
viewer.controls.addEventListener('start', hideSsaa);
window.addEventListener('resize', hideSsaa);
document.addEventListener('fullscreenchange', () => { renderButtons(); hideSsaa(); });
window.formaSsaaReset = hideSsaa;   // option / mode changes (set up after the first show())
hideSsaa();

if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
/** Blender reference cameras (renders/seats_v4), 50 mm lens on a 36 x 24 mm sensor. */
function blenderCam(kind) {
  const cam = viewer.camera;
  const W = viewer.renderer.domElement.width, H = viewer.renderer.domElement.height;
  cam.fov = 2 * Math.atan(12 / 50) * 180 / Math.PI;
  cam.aspect = W / H;
  if (kind === 'overall') {
    // "Compare - full sofa": Blender quaternion (w, x, y, z) and lens shift
    const qb = new THREE.Quaternion(0.604962, 0.17347, 0.214206, 0.747024);
    const qc = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    cam.position.set(2.5008, 1.39583, 4.00211);
    cam.quaternion.copy(qc).multiply(qb);
    cam.setViewOffset(W, H, 0.00669 * W, 0.05262 * W, W, H);
  } else {
    cam.clearViewOffset();
    cam.position.set(-0.12, 0.74, 0.98);
    cam.up.set(0, 1, 0);
    cam.lookAt(-0.41, 0.37, 0.06);
  }
  cam.updateProjectionMatrix();
}
async function snapBlenderCam(name, kind) {
  blenderCam(kind);
  viewer.renderer.render(viewer.scene, viewer.camera);
  await new Promise((r) => setTimeout(r, 400));
  viewer.renderer.render(viewer.scene, viewer.camera);
  const src = viewer.renderer.domElement;
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d');
  g.fillStyle = '#f3f1ed';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0);
  const res = await fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, target: 'screenshots', dataUrl: c.toDataURL('image/png') }) });
  return (await res.json()).saved;
}

/** Brightness / fine-texture numbers on the Blender reference cameras (read back from the canvas). */
function lookStats() {
  const r = viewer.renderer, gl = r.getContext();
  const W = r.domElement.width, H = r.domElement.height;
  const read = (kind) => {
    blenderCam(kind);
    r.render(viewer.scene, viewer.camera);
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const region = (px, box) => {
    const sc = W / 1200;                      // regions are given for a 1200 x 800 frame
    const [x0, y0, x1, y1] = box.map((v) => Math.round(v * sc));
    const w = x1 - x0, h = y1 - y0, L = new Float32Array(w * h);
    let sum = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = ((H - 1 - (y0 + y)) * W + x0 + x) * 4;
      L[y * w + x] = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      sum += L[y * w + x];
    }
    let s = 0, s2 = 0, n = 0;
    for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
      let b = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) b += L[(y + dy) * w + x + dx];
      const d = L[y * w + x] - b / 49; s += d; s2 += d * d; n++;
    }
    return { L: +(sum / (w * h)).toFixed(1), fine: +Math.sqrt(s2 / n - (s / n) ** 2).toFixed(2) };
  };
  const j = read('joint');
  const o = read('overall');
  const out = {
    joint: { top: region(j, [150, 170, 520, 290]), front: region(j, [120, 400, 520, 560]), back: region(j, [880, 50, 1150, 140]) },
    overall: { chaiseTop: region(o, [650, 400, 900, 450]), chaiseFront: region(o, [600, 470, 900, 540]), armInside: region(o, [250, 300, 330, 380]) },
  };
  out.joint.ratio = +(out.joint.front.L / out.joint.top.L).toFixed(3);
  out.overall.ratio = +(out.overall.chaiseFront.L / out.overall.chaiseTop.L).toFixed(3);
  return out;
}

window.formaWeb = { viewer, choose, setMode, view, measureFps, updateStats, snap, uvStats, blenderCam, snapBlenderCam, lookStats,
  look: LOOK, lookParams: LOOK_V2, selection: () => ({ ...selection }), glb };
