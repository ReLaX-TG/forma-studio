// Dev tooling (not shipped): "Dark showroom" catalogue previews.
// Adds a real 3D backdrop (matte warm taupe wall + lighter grey-beige floor
// with a delicate texture) to the configurator scene, keeps the product, its
// materials, the product lighting and the v8 camera exactly as they are, and
// saves 1600 x 1000 WebP frames (rendered at 2x and downsampled).
// On /configure/forma-one?devshot=1 (scripts\dev_run.py):
//   const s = await import('/dev/tests/showroom.js');
//   await s.shoot('forma-corner', { save: 'renders' });
import * as THREE from 'three';

export const CODES = ['forma-one', 'forma-slim', 'forma-lounge', 'forma-corner', 'forma-armchair', 'forma-ottoman',
  'forma-table-round', 'forma-table-oval', 'forma-table-nest', 'forma-media', 'forma-shelf', 'forma-dining',
  'forma-chair-wood', 'forma-chair-soft', 'forma-chair-wrap', 'forma-pouf-round', 'forma-pouf-square', 'forma-bench'];

// Albedo of the backdrop (before lighting). Tuned so that the rendered wall is
// a warm dark grey-brown (not black) and the floor a lighter grey-beige.
export const LOOK = {
  wall: '#71665d', // renders as a warm dark grey-brown under the warm studio light
  floor: '#aca398',
  wallGrain: 0.02, // matte plaster: barely visible
  floorGrain: 0.05, // micro-cement: delicate
  floorMottle: 0.035,
  pool: 0.17, // broad soft light on the wall, from the front-left (no vignette)
  poolX: -0.9, // metres left of the frame centre
  poolY: 1.5,
  poolW: 3.2,
  poolH: 2.2,
  floorPool: 0.07,
  junction: 0.22, // soft occlusion where floor meets wall
  shadowBoost: [1.6, 1.05], // soft (ambient) / tight (contact) shadow layers on the darker floor, previews only
  lineAt: 0.53, // wall/floor line, fraction of the frame height from the top
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN_D = 0; // v8 previews use the plain default view (checked: mean pixel diff <= 0.43 for all 18)

// ---------- tileable value noise (canvas textures) ----------
function hash(x, y, seed) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function tileNoise(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (i) => ((i % cells) + cells) % cells;
  const a = hash(w(x0), w(y0), seed);
  const b = hash(w(x0 + 1), w(y0), seed);
  const c = hash(w(x0), w(y0 + 1), seed);
  const d = hash(w(x0 + 1), w(y0 + 1), seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function surfaceTexture(size, grain, mottle, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const m = (tileNoise(u, v, 4, seed) - 0.5) * 0.6 + (tileNoise(u, v, 9, seed + 1) - 0.5) * 0.4;
      const g = (tileNoise(u, v, 96, seed + 2) - 0.5) * 0.7 + (hash(x, y, seed + 3) - 0.5) * 0.3;
      const val = Math.round(255 * Math.min(1, Math.max(0, 0.9 + m * mottle * 2 + g * grain * 2)));
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = val;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function gradientStrip() {
  // floor occlusion along the wall: dark at the wall, fading out in ~22 cm
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.35, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ---------- backdrop ----------
let rig = null;

export function install(v, look = LOOK) {
  if (rig && rig.viewer === v) return rig;
  const group = new THREE.Group();
  group.name = 'showroom';
  const wallTex = surfaceTexture(512, look.wallGrain, look.wallGrain * 0.6, 11);
  const floorTex = surfaceTexture(1024, look.floorGrain, look.floorMottle, 23);

  // Wall: subdivided, so a broad soft side light can be painted as vertex colour.
  const wallGeo = new THREE.PlaneGeometry(40, 12, 80, 24);
  wallGeo.translate(0, 6, 0);
  wallGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(wallGeo.attributes.position.count * 3), 3));
  const wallMat = new THREE.MeshStandardMaterial({ color: look.wall, map: wallTex, roughness: 1, metalness: 0, vertexColors: true });
  const wall = new THREE.Mesh(wallGeo, wallMat);

  const floorGeo = new THREE.PlaneGeometry(40, 40, 80, 80).rotateX(-Math.PI / 2);
  floorGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(floorGeo.attributes.position.count * 3), 3));
  const floorMat = new THREE.MeshStandardMaterial({ color: look.floor, map: floorTex, roughness: 0.96, metalness: 0, vertexColors: true });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.y = -0.0005; // just under the contact shadow planes

  const strip = new THREE.Mesh(new THREE.PlaneGeometry(40, 0.22).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: gradientStrip(), transparent: true, opacity: look.junction, depthWrite: false }));
  strip.position.y = 0.0003;
  strip.renderOrder = 0;

  for (const m of [wall, floor]) { m.castShadow = false; m.receiveShadow = false; }
  group.add(wall, floor, strip);
  v.scene.add(group);

  // The contact shadow is a depth render from below the floor: the backdrop
  // must not be part of it.
  // The live viewer's own studio surroundings are not part of the catalogue previews.
  if (v.studio) v.studio.group.visible = false;
  const orig = v.renderContactShadow.bind(v);
  v.renderContactShadow = () => {
    const vis = group.visible;
    group.visible = false;
    try { orig(); } finally { group.visible = vis; }
  };
  rig = { viewer: v, group, wall, floor, strip, look, restore: () => { v.renderContactShadow = orig; v.scene.remove(group); rig = null; } };
  return rig;
}

function paint(geo, fn) {
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const k = fn(p);
    col.setXYZ(i, k, k, k);
  }
  col.needsUpdate = true;
}

/** v8 catalogue camera (aspect 1.6, default view, small pieces not closer than MIN_D). */
export function frame(v, minD = MIN_D) {
  v.camera.aspect = 1.6;
  v.camera.updateProjectionMatrix();
  const home = v.homeView(v.layout);
  const dir = home.position.clone().sub(home.target).normalize();
  const d = Math.max(home.distance, minD);
  const pos = home.target.clone().addScaledVector(dir, d);
  v.setView(pos.toArray(), home.target.toArray());
  return { pos, target: home.target.clone() };
}

/** Wall square to the camera; its base line at look.lineAt of the frame height,
 *  but always behind the product. */
export function place(v, { pos, target }, look = LOOK) {
  const { group, wall, floor, strip } = rig;
  const f = new THREE.Vector3(target.x - pos.x, 0, target.z - pos.z).normalize(); // horizontal forward
  const tanV = Math.tan(THREE.MathUtils.degToRad(v.camera.fov / 2));
  const horiz = Math.hypot(target.x - pos.x, target.z - pos.z);
  const pitch = Math.atan2(pos.y - target.y, horiz);
  const yDown = (look.lineAt - 0.5) * 2;
  const alpha = pitch + Math.atan(yDown * tanV);
  let s = pos.y / Math.tan(alpha);
  // behind the product: farthest bounding-box corner along f, plus 35 cm
  const b = v.layout.bounds;
  let far = 0;
  for (const x of [b.minX, b.maxX]) for (const z of [b.minZ, b.maxZ]) {
    far = Math.max(far, (x - pos.x) * f.x + (z - pos.z) * f.z);
  }
  const sMin = far + 0.35;
  const pushed = s < sMin;
  s = Math.max(s, sMin);
  const base = new THREE.Vector3(pos.x + f.x * s, 0, pos.z + f.z * s);
  const yaw = Math.atan2(-f.x, -f.z); // plane normal (0,0,1) -> towards the camera
  wall.position.copy(base);
  wall.rotation.set(0, yaw, 0);
  strip.position.set(base.x - f.x * 0.11, strip.position.y, base.z - f.z * 0.11);
  strip.rotation.set(0, yaw, 0);
  floor.position.x = base.x;
  floor.position.z = base.z;
  // broad soft light from the front-left: one wide, very soft pool, no vignette
  const right = new THREE.Vector3(-f.z, 0, f.x); // camera right on the floor
  const gauss = (dx, dy, w, h) => Math.exp(-0.5 * ((dx / w) ** 2 + (dy / h) ** 2));
  paint(wall.geometry, (p) => 1 - look.pool * 0.35 + look.pool * gauss(p.x - look.poolX, p.y - look.poolY, look.poolW, look.poolH));
  paint(floor.geometry, (p) => {
    // floor local coords = world offset from the wall base (no rotation)
    const across = p.x * right.x + p.z * right.z;
    const toward = -(p.x * f.x + p.z * f.z); // metres in front of the wall
    return 1 - look.floorPool * 0.35 + look.floorPool * gauss(across - look.poolX, toward - 1.6, 3.5, 2.6);
  });
  v.scene.background = new THREE.Color(look.wall);
  group.visible = true;
  v.requestRender();
  return { wallDistance: +s.toFixed(2), pushed };
}

async function downscale(dataUrl, w, h, type, quality) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return c.toDataURL(type, quality);
}

/** Switch to a product (default selection), frame it, render, optionally save.
 *  save: null | 'renders' (static/img/renders/<code>.webp) | 'screenshots' */
export async function shoot(code, { save = null, name = code, quality = 0.86, look = LOOK, plain = false, minD = MIN_D } = {}) {
  const V = window.formaDevViewer;
  const v = V.viewer();
  install(v, look);
  rig.group.visible = false;
  if (V.state().product !== code) await V.product(code);
  await wait(300);
  await V.idle();
  const p = window.__catalog ? window.__catalog.find((x) => x.code === code) : null;
  if (p) for (const [g, c] of Object.entries(p.defaultSelection)) await V.select(g, c);
  await V.idle();
  await wait(300);
  const cam = frame(v, minD);
  let info = { plain };
  const shadowOpacity = v.shadowLayers.map((l) => l.material.opacity);
  if (!plain) v.shadowLayers.forEach((l, i) => { l.material.opacity = Math.min(1, l.material.opacity * look.shadowBoost[i]); });
  if (plain) {
    rig.group.visible = false;
  } else {
    info = place(v, cam, look);
  }
  await wait(250);
  const big = v.snapshot(3200, 2000, { background: plain ? '#efe6d9' : null, type: 'image/png' });
  const url = await downscale(big, 1600, 1000, 'image/webp', quality);
  rig.group.visible = false;
  v.scene.background = null;
  v.shadowLayers.forEach((l, i) => { l.material.opacity = shadowOpacity[i]; });
  v.requestRender();
  let saved = null;
  if (save) {
    saved = await fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, target: save, dataUrl: url }) }).then((r) => r.json());
  }
  return { code, ...info, bytes: Math.round(url.length * 0.75), saved: saved && saved.saved, url: save ? undefined : url };
}

export async function loadCatalog() {
  window.__catalog = (await fetch('/api/catalog').then((r) => r.json())).products;
  return window.__catalog.length;
}
