// Dev tooling (not shipped to visitors): renders the home page interior and
// the material close-ups from the project's own 3D models and textures:
// Forma Corner, Forma Table Round, Forma Shelf, Forma Armchair, Forma Table
// Oval, with the same materials as the configurator (Poly Haven CC0 scans and
// procedural stone). The room (floor, walls, window, curtains, rug, decor) is
// built here in code. Open /dev/tests/interior.html with scripts\dev_run.py;
// window.interior.shoot(...) saves frames to static/img/renders/.
import * as THREE from 'three';
import { SofaViewer } from '/static/js/viewer/sofa3d.js';
import { layoutFor, buildBody, buildLegs } from '/static/js/viewer/models.js';
import { furnitureLayout, buildFurniture, furnitureMaterialKeys, slab, roundedRect } from '/static/js/viewer/furniture.js';
import { upholsteredBlock, turnedLeg } from '/static/js/viewer/geometry.js';
import { loadStoneSet, STONE_LOOK } from '/static/js/viewer/finishes.js';
import { loadCatalog } from '/static/js/core/catalog.js';

const status = document.getElementById('status');
const stage = document.getElementById('stage');
const catalog = await loadCatalog();
const viewer = new SofaViewer(stage, { reducedMotion: true });
await viewer.loadEnvironment();
const renderer = viewer.renderer;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.environment = viewer.envTexture;
scene.environmentIntensity = 0.32;
scene.environmentRotation.set(0, -2.2, 0);
scene.background = new THREE.Color(0x2a221c);

function rand(seed) {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function mesh(geo, mat, x = 0, y = 0, z = 0, parent = scene) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function stub() {
  const g = new THREE.Group();
  const body = new THREE.Group();
  const legs = new THREE.Group();
  g.add(body, legs);
  return { g, body, legs, addPart: (p, geo, m, x, y, z) => mesh(geo, m, x, y, z, p) };
}

/** One catalogue product, built exactly as in the configurator. */
async function product(code, sel = {}) {
  const p = catalog.product(code);
  const s = { ...p.defaultSelection, ...sel };
  if (!catalog.validate(code, s).ok) throw new Error(`invalid ${code} ${JSON.stringify(s)}`);
  const c = catalog.viewerConfig(p, s);
  const v = stub();
  if (c.family === 'furniture') {
    const keys = furnitureMaterialKeys(c);
    const M = { topKind: keys.topKind };
    for (const [r, k] of Object.entries(keys)) if (r !== 'topKind') M[r] = await viewer.finishMaterial(k);
    if (M.fabric) {
      M.fabric = M.fabric.clone();
      M.fabric.color.set(c.opts.color.hex).multiplyScalar(2);
    }
    buildFurniture(v, furnitureLayout(c), M);
  } else {
    const fab = (await viewer.fabricMaterial(c.fabric)).clone();
    fab.color.set(c.colorHex).multiplyScalar(2);
    fab.sheenColor = new THREE.Color(c.colorHex).lerp(new THREE.Color(0xffffff), 0.1);
    const leg = await viewer.legMaterial(c.legFinish);
    const L = layoutFor(c);
    buildBody(v, L, fab);
    buildLegs(v, L, c.legStyle, leg, c.supports);
  }
  v.g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(v.g);
  return { group: v.g, selection: s };
}

status.textContent = 'Room…';
// ---------- room ----------
const ROOM = { x0: -4.5, x1: 4.5, z0: -2.0, z1: 5, h: 3.05 };
const floorWood = await viewer.legMaterial('walnut');
// Planks running towards the window, staggered, each cut from another part of the board.
const plankW = 0.18;
const tints = [0xffffff, 0xf2ebe4, 0xe6dccf, 0xfaf3ea].map((c) => {
  const m = floorWood.clone();
  m.color = new THREE.Color(c);
  m.roughness = 0.55;
  m.clearcoat = 0.25;
  m.clearcoatRoughness = 0.35;
  return m;
});
let k = 0;
for (let x = ROOM.x0 + plankW / 2; x < ROOM.x1; x += plankW) {
  let z = ROOM.z0 - rand(k) * 1.8;
  while (z < ROOM.z1) {
    const len = 1.6 + rand(k + 0.5) * 0.9;
    const z2 = Math.min(z + len, ROOM.z1);
    const geo = upholsteredBlock(plankW - 0.002, 0.02, z2 - Math.max(z, ROOM.z0) - 0.002, { radius: 0.0015, uv: { wrap: 'z' }, mottle: 0, arcSegments: 1, flatSegments: 1 });
    const uv = geo.attributes.uv;
    const du = rand(k + 3) * 3;
    const dv = rand(k + 7) * 3;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
    if (z2 > ROOM.z0) {
      const m = mesh(geo, tints[k % 4], x, -0.01, (Math.max(z, ROOM.z0) + z2) / 2);
      m.castShadow = false;
    }
    z = z2;
    k += 1;
  }
}

const plaster = new THREE.MeshStandardMaterial({ color: 0x5f4f42, roughness: 0.95 });
const plasterLight = new THREE.MeshStandardMaterial({ color: 0x8a7766, roughness: 0.95 });
const frameMat = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.55, metalness: 0.3 });
const box = (w, h, d, mat, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
// Back wall with a large window (x 0.5 .. 3.7, y 0.12 .. 2.78).
const wz = ROOM.z0 - 0.1;
const win = { x0: 0.5, x1: 3.7, y0: 0.12, y1: 2.78 };
box(win.x0 - ROOM.x0, ROOM.h, 0.2, plaster, (ROOM.x0 + win.x0) / 2, ROOM.h / 2, wz);
box(ROOM.x1 - win.x1, ROOM.h, 0.2, plasterLight, (win.x1 + ROOM.x1) / 2, ROOM.h / 2, wz);
box(win.x1 - win.x0, ROOM.h - win.y1, 0.2, plasterLight, (win.x0 + win.x1) / 2, (win.y1 + ROOM.h) / 2, wz);
box(win.x1 - win.x0, win.y0, 0.2, plasterLight, (win.x0 + win.x1) / 2, win.y0 / 2, wz);
// Steel-framed glazing: outer frame, mullions every 0.8 m, a transom.
const fw = 0.045;
for (let x = win.x0; x <= win.x1 + 1e-6; x += (win.x1 - win.x0) / 4) box(fw, win.y1 - win.y0, 0.06, frameMat, x, (win.y0 + win.y1) / 2, wz + 0.05);
for (const y of [win.y0, 2.05, win.y1]) box(win.x1 - win.x0 + fw, fw, 0.06, frameMat, (win.x0 + win.x1) / 2, y, wz + 0.05);
// Left side wall (dark) and a ceiling, for the light to bounce.
box(0.2, ROOM.h, ROOM.z1 - ROOM.z0, plaster, ROOM.x0 - 0.1, ROOM.h / 2, (ROOM.z0 + ROOM.z1) / 2);
box(0.2, ROOM.h, ROOM.z1 - ROOM.z0, plasterLight, ROOM.x1 + 0.1, ROOM.h / 2, (ROOM.z0 + ROOM.z1) / 2);
box(ROOM.x1 - ROOM.x0, 0.1, ROOM.z1 - ROOM.z0, new THREE.MeshStandardMaterial({ color: 0xd8cfc3, roughness: 1 }), 0, ROOM.h + 0.05, (ROOM.z0 + ROOM.z1) / 2);
// Garden outside: a soft, out-of-focus view (painted in code).
const garden = document.createElement('canvas');
garden.width = 1024;
garden.height = 512;
{
  const g = garden.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#f6f1e6');
  grad.addColorStop(0.5, '#dcd9c6');
  grad.addColorStop(1, '#a9a58a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 512);
  g.filter = 'blur(30px)';
  for (let i = 0; i < 70; i++) {
    const r = 30 + rand(i) * 90;
    g.fillStyle = `rgba(${120 + rand(i + 1) * 50}, ${125 + rand(i + 2) * 45}, ${95 + rand(i + 3) * 35}, ${0.25 + rand(i + 4) * 0.3})`;
    g.beginPath();
    g.arc(rand(i + 5) * 1024, 180 + rand(i + 6) * 340, r, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(255, 250, 230, ${0.25 + rand(i + 9) * 0.35})`;
    g.beginPath();
    g.arc(rand(i + 11) * 1024, rand(i + 12) * 300, 20 + rand(i + 13) * 50, 0, Math.PI * 2);
    g.fill();
  }
}
const gardenTex = new THREE.CanvasTexture(garden);
gardenTex.colorSpace = THREE.SRGBColorSpace;
const outside = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), new THREE.MeshBasicMaterial({ map: gardenTex, color: 0xfff7e8 }));
outside.position.set(2.1, 1.9, ROOM.z0 - 3.5);
scene.add(outside);

// Linen curtains: soft vertical folds, hung from a slim rod.
const linen = (await viewer.fabricMaterial('linen')).clone();
linen.color.set('#e2d8c8').multiplyScalar(2);
linen.side = THREE.DoubleSide;
function curtain(x0, x1, seed) {
  const w = x1 - x0;
  const h = win.y1 - 0.02 + 0.2;
  const geo = new THREE.PlaneGeometry(w, h, Math.round(w / 0.01), 8);
  const p = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    // Irregular folds: a few periods mixed, a little deeper towards the hem.
    const fold = 0.04 * Math.sin((x + seed) * Math.PI * 2 / 0.17 + 0.8 * Math.sin(x * 9.1 + seed))
      + 0.022 * Math.sin((x + seed * 3) * Math.PI * 2 / 0.43) + 0.01 * Math.sin((x - seed) * Math.PI * 2 / 0.07);
    p.setZ(i, fold * (0.8 + 0.3 * (0.5 - y / h)));
    uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
  }
  geo.computeVertexNormals();
  const col = new Float32Array(p.count * 3).fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  mesh(geo, linen, (x0 + x1) / 2, h / 2 + 0.01, ROOM.z0 + 0.12);
}
curtain(0.2, 1.05, 0.3);
curtain(3.25, 4.15, 1.1);
const rod = new THREE.CylinderGeometry(0.012, 0.012, 4.4, 16);
rod.rotateZ(Math.PI / 2);
mesh(rod, frameMat, 2.15, win.y1 + 0.2, ROOM.z0 + 0.12);

// Rug: a thick, soft woven rug under the sofa and table.
const rugMat = (await viewer.fabricMaterial('chenille')).clone();
rugMat.color.set('#bdb09a').multiplyScalar(2);
const rugGeo = slab(roundedRect(3.6, 2.7, 0.04), 0.014, { rTop: 0.006, rBottom: 0.002 });
const rc = new Float32Array(rugGeo.attributes.position.count * 3).fill(1);
rugGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
mesh(rugGeo, rugMat, 0.55, 0.001, 0.35).castShadow = false;

status.textContent = 'Furniture…';
// ---------- our furniture ----------
const corner = await product('forma-corner', { chaise: 'left', fabric: 'boucle', color: 'ivory', legs: 'walnut-cone' });
corner.group.position.set(0.9, 0.0, -0.45);
const table = await product('forma-table-round', { diameter: 'd95', wood: 'walnut' });
table.group.position.set(1.75, 0.0, 1.0);
const shelf = await product('forma-shelf', { height: 'h220', sections: 's2', layout: 'combined', wood: 'walnut' });
shelf.group.position.set(-2.55, 0.0, ROOM.z0 + 0.2);
const chair = await product('forma-armchair', { fabric: 'linen', color: 'sand', legs: 'walnut-cone' });
chair.group.position.set(3.75, 0.0, 0.35);
chair.group.rotation.y = -0.75;
// Stone close-up piece, out of the room view.
const oval = await product('forma-table-oval', { length: 'l140', stone: 'travertine', wood: 'walnut' });
oval.group.position.set(-9, 0, 0);

// Soft contact shadows (ambient occlusion) under the furniture, which the
// sun shadow alone does not give.
function blob(w, d, x, z, opacity = 0.55) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 20, 128, 128, 128);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, color: 0x1a120c }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.017, z);
  m.renderOrder = 2;
  scene.add(m);
}
{
  const b = new THREE.Box3().setFromObject(corner.group);
  blob(b.max.x - b.min.x + 0.35, 1.25, (b.min.x + b.max.x) / 2, b.min.z + 0.6, 0.6);
  blob(1.4, b.max.z - b.min.z - 0.5, b.min.x + 0.6, (b.min.z + b.max.z) / 2 + 0.25, 0.45);
  blob(1.0, 1.0, 1.75, 1.0, 0.5);
  blob(1.1, 1.1, 3.75, 0.35, 0.45);
}

// ---------- decor on the table and shelf (simple ceramics and books) ----------
const ceramic = new THREE.MeshStandardMaterial({ color: 0xb9a68e, roughness: 0.85 });
const ceramicDark = new THREE.MeshStandardMaterial({ color: 0x8c7a66, roughness: 0.8 });
const lathe = (pts, mat, x, y, z) => mesh(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), 48), mat, x, y, z);
lathe([[0, 0], [0.05, 0], [0.075, 0.05], [0.085, 0.11], [0.06, 0.2], [0.035, 0.24], [0.04, 0.26], [0.033, 0.26], [0.03, 0.245], [0, 0.245]], ceramic, 1.95, 0.4, 0.85);
lathe([[0, 0], [0.04, 0], [0.09, 0.03], [0.11, 0.06], [0.105, 0.062], [0.085, 0.035], [0.035, 0.012], [0, 0.012]], ceramicDark, 1.5, 0.4, 1.22);
const bookMats = [0xd9cdb8, 0x6f6a55, 0xb08c6a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
box(0.3, 0.03, 0.22, bookMats[0], 1.6, 0.415, 0.8);
box(0.27, 0.025, 0.2, bookMats[1], 1.61, 0.442, 0.81).rotation.y = 0.12;
// Books and vases on the shelf.
for (let i = 0; i < 9; i++) {
  const h = 0.2 + rand(i) * 0.08;
  box(0.025 + rand(i + 2) * 0.012, h, 0.17, bookMats[i % 3], -3.1 + i * 0.04, 1.6 + h / 2 - 0.005, ROOM.z0 + 0.45);
}
lathe([[0, 0], [0.05, 0], [0.065, 0.08], [0.04, 0.17], [0.045, 0.19], [0, 0.19]], ceramic, -2.05, 0.94, ROOM.z0 + 0.4);
lathe([[0, 0], [0.07, 0], [0.09, 0.05], [0.08, 0.1], [0, 0.1]], ceramicDark, -2.3, 1.6, ROOM.z0 + 0.4);

// ---------- light ----------
const sun = new THREE.DirectionalLight(0xffe2bd, 4.2);
sun.position.set(4.6, 3.6, -6.2);
sun.target.position.set(0.6, 0, 0.9);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5, near: 1, far: 20 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.02;
sun.shadow.radius = 3;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xf6efe4, 0x6b5442, 0.55));
// Soft light from the window opening (no shadows): an area-like fill.
const windowFill = new THREE.PointLight(0xfff1dc, 9, 9, 1.6);
windowFill.position.set(2.1, 1.6, ROOM.z0 + 0.6);
scene.add(windowFill);

renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
const camera = new THREE.PerspectiveCamera(34, 2, 0.05, 60);

async function post(name, dataUrl) {
  return fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, target: 'renders', dataUrl }) }).then((r) => r.json());
}

function render(pos, target, [w, h], fov = 34, exposure = 1) {
  camera.fov = fov;
  camera.aspect = w / h;
  camera.position.set(...pos);
  camera.lookAt(new THREE.Vector3(...target));
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.toneMappingExposure = exposure;
  renderer.render(scene, camera);
  return renderer.domElement;
}

window.interior = {
  scene, camera, renderer, viewer, corner, table, shelf, chair, oval,
  async shoot(name, pos, target, size, { fov = 34, exposure = 1, type = 'image/webp', quality = 0.86 } = {}) {
    const canvas = render(pos, target, size, fov, exposure);
    return post(name, canvas.toDataURL(type, quality));
  },
  preview(pos, target, size = [1200, 600], opts = {}) {
    const canvas = render(pos, target, size, opts.fov ?? 34, opts.exposure ?? 1);
    return canvas.toDataURL('image/jpeg', 0.85);
  },
  /** Screen position (0..1) of a world point in the last rendered view. */
  project(p) {
    const v = new THREE.Vector3(...p).project(camera);
    return [(v.x + 1) / 2, (1 - v.y) / 2];
  },
  /** Higher-resolution stone for the close-up (2048 px procedural). */
  async sharpStone() {
    const set = await loadStoneSet('travertine', 2048);
    const look = STONE_LOOK.travertine;
    for (const t of [set.color, set.rough, set.normal]) {
      t.repeat.set(1 / set.tileM[0], 1 / set.tileM[1]);
      t.anisotropy = 8;
      t.needsUpdate = true;
    }
    const mat = new THREE.MeshPhysicalMaterial({ map: set.color, roughnessMap: set.rough, normalMap: set.normal, normalScale: new THREE.Vector2(look.normal, look.normal), roughness: 1, clearcoat: look.coat, clearcoatRoughness: look.coatRough });
    oval.group.traverse((o) => { if (o.isMesh && o.material.name && o.material.name.startsWith('stone-')) o.material = mat; });
    return 'ok';
  },
};
status.textContent = 'Ready';
