// Forma Slim - approved design "Forma Slim - 01" (18.11.2026).
//
// Construction (real sizes in metres, nothing is scaled from another model):
//   - very thin arms: narrow upholstered vertical panels (7 cm) from the base
//     line up to 15 cm below the back top, straight with softened edges and a
//     little padding fullness (not flat boards);
//   - a low upholstered base: a 9 cm front rail under the seat, raised on
//     slim legs, so the space under the sofa stays open;
//   - ONE long seat cushion over the whole inner width (no centre cut, also
//     for the 3-seat), gently domed, softly rounded front, one fine seam
//     along the top edge;
//   - TWO wide back cushions (also for the 3-seat, then wider) that nearly
//     touch in the middle, recline slightly and stand clearly above the arms;
//   - a thin back panel behind them, level with the arms.
//
// The soft parts are shaped with the same contact-aware approach as Forma
// One (shaping.js): each part is pressed against what it touches, the back
// cushions lean onto the seat along one narrow contact line.
import * as THREE from 'three';
import { upholsteredBlock, piping, edgeSeam, reshape } from './geometry.js';
import { smooth01, pressMax, pressMin, roundPlanCorner } from './shaping.js';

const SEAM_R = 0.0019; // v12 (was 2.2 mm) // fine seam cord, about 4.5 mm across
const S45 = Math.SQRT1_2;
const INSET = 0.002; // each soft part sits 2 mm inside its slot
// v12: softer seat edge and a slightly fuller crown (was 22 mm / 20 mm), still the one long tailored cushion
const SEAT_R = 0.026; // edge roll of the seat cushion
const SEAT_CROWN = 0.026;
const BACK_R = 0.02;

export function layoutFormaSlim(c) {
  const W = c.widthCm / 100;
  const D = c.depthCm / 100;
  const legH = c.legHeightCm / 100;
  const top = legH + c.bodyHeightCm / 100; // back cushion tops = overall height
  const armW = 0.07;
  const L = {
    model: 'straight', style: 'forma-slim', product: 'forma-slim', seats: c.seats || 2,
    widthM: W, depthM: D, legHeightM: legH, floorToBase: legH, backTop: top,
    armW, arm: armW, armTop: top - 0.15,
    deckTop: legH + 0.09, // low front rail
    frameT: 0.1,
    cushionH: 0.16,
    innerWidth: W - 2 * armW,
  };
  L.baseTop = L.deckTop;
  L.frameTop = L.armTop - 0.005;
  L.seatTop = L.deckTop + L.cushionH + SEAT_CROWN;
  L.frameFront = -D / 2 + L.frameT;
  L.seatBackZ = L.frameFront + 0.15; // back cushions are 15 cm deep at the seat
  L.seatFrontZ = D / 2 - 0.006;
  // One seat slot over the whole inner width; two back cushion slots.
  L.seat = { x: 0, w: L.innerWidth };
  const gap = 0.002;
  const bw = (L.innerWidth - gap) / 2;
  L.backs = [0, 1].map((i) => ({ i, x: -L.innerWidth / 2 + bw / 2 + i * (bw + gap), w: bw }));
  L.bounds = { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2, top };
  // Four slim legs under the arm corners; a longer frame adds two supports
  // under the middle of the base, set back so they stay out of sight.
  const lx = W / 2 - 0.035;
  const lz = D / 2 - 0.04;
  L.legPoints = [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz], [0, 0], [0, -(D / 2 - 0.12)]];
  L.sledXs = [-(W / 2 - armW / 2), W / 2 - armW / 2];
  L.sledDepth = D - 0.12;
  L.plinths = [{ x: 0, z: 0, w: W - 0.12, d: D - 0.12 }];
  return L;
}

// ---------- frame ----------
function buildArm(v, L, mat, side) {
  const w = L.armW;
  const h = L.armTop - L.floorToBase;
  const d = L.depthM;
  const seatLocal = L.seatTop - (L.floorToBase + h / 2);
  const geo = upholsteredBlock(w, h, d, {
    radius: 0.014, uv: { wrap: 'z' }, bulgeTop: 0.002, mottle: 0.02, flatSegments: 20,
    ao: (p, n) => {
      const inner = n.x * -side > 0.5;
      if (!inner) return 1 - 0.18 * (1 - smooth01((p.y + h / 2) / 0.05));
      return 1 - 0.4 * (1 - smooth01((p.y - seatLocal + 0.1) / 0.18));
    },
  });
  // Upholstery thickness: the outer panel is a little full in the middle
  // (3 mm), so the thin arm reads as padded, not as a sheet of board. The
  // inner panel stays flat where the seat cushion presses against it.
  reshape(geo, (p) => {
    if (p.x * side > w / 2 - 0.008) {
      const Y = p.y / (h / 2);
      const Z = p.z / (d / 2);
      p.x += Math.sign(p.x) * 0.003 * (1 - Y ** 4) * (1 - Z ** 6);
    }
  });
  const x = side * (L.widthM / 2 - w / 2);
  v.addPart(v.body, geo, mat, x, L.floorToBase + h / 2, 0).userData.formaPart = 'arm';
}

function buildBase(v, L, mat) {
  const w = L.innerWidth + 0.02; // 1 cm into each arm
  const h = L.deckTop - L.floorToBase;
  const zFront = L.depthM / 2 - 0.012;
  const zBack = L.frameFront - 0.02;
  const d = zFront - zBack;
  const geo = upholsteredBlock(w, h, d, {
    radius: 0.012, uv: { wrap: 'z' }, seamPullFront: 0.0015, seamPullWidth: 0.02, mottle: 0.02,
    ao: (p, n) => (n.y > 0.7 ? 0.45 : 1 - 0.3 * smooth01((p.y - h / 2 + 0.04) / 0.04)),
  });
  v.addPart(v.body, geo, mat, 0, L.floorToBase + h / 2, (zFront + zBack) / 2).userData.formaPart = 'base';
}

function buildBackPanel(v, L, mat) {
  const w = L.innerWidth + 0.02;
  const h = L.frameTop - L.floorToBase;
  const t = L.frameT;
  const geo = upholsteredBlock(w, h, t, {
    radius: 0.02, uv: { wrap: 'z' }, mottle: 0.02,
    ao: (p, n) => (n.z > 0.5 ? 1 - 0.45 * (1 - smooth01((p.y + h / 2) / 0.3)) : 1),
  });
  v.addPart(v.body, geo, mat, 0, L.floorToBase + h / 2, -L.depthM / 2 + t / 2).userData.formaPart = 'frame';
}

// ---------- seat ----------
function seatGeometry(L) {
  const h = L.cushionH;
  const zBack = L.seatBackZ + 0.002;
  const d = L.seatFrontZ - zBack;
  const w = L.seat.w - 2 * INSET;
  return { h, zBack, d, w, r: SEAT_R, cx: 0, cy: L.deckTop + h / 2 + 0.001, cz: zBack + d / 2 };
}

/** Shape of the long seat cushion from the rest position (surface and seam alike). */
function seatShape(L) {
  const { h, zBack, d, w, r, cx, cz } = seatGeometry(L);
  const xMin = -L.innerWidth / 2;
  const xMax = L.innerWidth / 2;
  return (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, 0.035);
    roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, 0.035);
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, rest.y / (h / 2)));
    const Z = Math.max(-1, Math.min(1, rest.z / (d / 2)));
    const belly = 1 - Y * Y;
    const wf = smooth01((rest.z - (d / 2 - r)) / r);
    // Softly filled front boxing.
    p.z += 0.012 * belly * (1 - X ** 8) * wf;
    // Crown: one continuous, gently domed top over the whole length; it only
    // rolls down near the arms and towards the front / back edge.
    const wT = smooth01((rest.y - (h / 2 - r - 0.04)) / (r + 0.04));
    const fx = 1 - 0.7 * X ** 8;
    const fz = 1 - 0.55 * Math.abs(Z) ** 3;
    p.y += SEAT_CROWN * fx * fz * wT;
    p.y -= 0.005 * (1 - Z) * wT; // seat pitch: the back ~1 cm lower
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    const z = pressMin(p.z + cz, zBack, 0.003);
    p.x = x - cx;
    p.z = z - cz;
  };
}

/** Seat top height at world (x, z), matching seatShape (for the back cushions). */
function seatTopAt(L, x, z) {
  const { h, zBack, d, w, r, cy, cz } = seatGeometry(L);
  const rx = Math.min(w / 2, Math.abs(x));
  const X = rx / (w / 2);
  const Z = Math.max(-1, Math.min(1, (z - cz) / (d / 2)));
  let y = cy + h / 2 + SEAT_CROWN * (1 - 0.7 * X ** 8) * (1 - 0.55 * Math.abs(Z) ** 3) - 0.005 * (1 - Z);
  const roll = (dist) => (dist >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - dist) ** 2)));
  y -= Math.max(roll(z - zBack), roll(w / 2 - rx));
  return y;
}

function seatBackTop(L) {
  const { h, cy } = seatGeometry(L);
  return cy + h / 2 + SEAT_CROWN * 0.45 - 0.01;
}

function buildSeat(v, L, mat) {
  const { h, d, w, r, cx, cy, cz } = seatGeometry(L);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: 0.012, radiusBottomPlan: 0.016, uv: { wrap: 'y' },
    flatSegments: 40, seamPullTop: 0.003, seamPullWidth: 0.02,
    unevenness: 0.0012, seed: 3.7, mottle: 0.03,
    ao: (p, n) => {
      if (n.y < -0.7) return 0.5;
      let a = 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05));
      if (n.z < -0.5) a *= 0.7;
      if (Math.abs(n.x) > 0.5) a *= 0.8;
      if (n.y > 0.5) a *= 1 - 0.16 * (1 - smooth01((p.z + d / 2) / 0.1));
      return a;
    },
  });
  const shape = seatShape(L);
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, cz).userData, { formaPart: 'seat', index: 0 });
  const seam = edgeSeam(w, h, d, r, 1, SEAM_R);
  reshape(seam, shape);
  v.addPart(v.body, seam, mat, cx, cy, cz).userData.formaPart = 'welt';
}

// ---------- back cushions ----------
function buildBackCushion(v, L, mat, k) {
  const y0 = L.deckTop + 0.003;
  const H = L.backTop - 0.004 - y0;
  const Tb = 0.2; // built thickness; the mapping below sets the real profile
  const w = k.w - 2 * INSET;
  const r = BACK_R;
  const geo = upholsteredBlock(w, H, Tb, {
    radius: r, uv: { wrap: 'z' }, bulgeBack: 0.008,
    flatSegments: 30, seamPullFront: 0.004, seamPullWidth: 0.03,
    unevenness: 0.0012, seed: 60 + k.i * 4.3, mottle: 0.03,
    ao: (p) => 1 - 0.3 * (1 - smooth01((p.y + H / 2) / 0.3)),
  });
  const cx = k.x;
  const cy = y0 + H / 2;
  const lean = 0.14; // front face reclines ~8 degrees
  const frontAt = (y) => L.seatBackZ + 0.004 - lean * (y - L.seatTop);
  const backAt = (y) => (y < L.frameTop ? L.frameFront + 0.002 : L.frameFront + 0.002 - 0.25 * (y - L.frameTop) ** 1.15);
  const xMin = k.x - k.w / 2;
  const xMax = k.x + k.w / 2;
  const yb = seatBackTop(L);
  const shape = (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, H / 2, -1, 1, 0.05, 'x', 'y');
    roundPlanCorner(p, rest, w / 2, H / 2, 1, 1, 0.05, 'x', 'y');
    const y = rest.y + cy;
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, rest.y / (H / 2)));
    const t = (rest.z + Tb / 2) / Tb;
    const thin = 1 - 0.35 * smooth01((Y - 0.35) / 0.65) ** 2;
    let z = backAt(y) + Math.min(1, t) * (frontAt(y) - backAt(y)) * thin;
    const tc = Math.max(0, Math.min(1, t)) * 2 - 1;
    p.y -= (tc > 0 ? 0.01 : 0.015) * tc * tc * smooth01((Y - 0.75) / 0.25);
    // Neatly filled front: full across (a quarter less at the sides, so the
    // two cushions meet face to face in the middle), growing from the seat
    // line upwards so the cushion leans onto the seat without a pocket.
    const wf = smooth01((rest.z - (Tb / 2 - r)) / r);
    const ramp = smooth01((y - (yb - 0.005)) / 0.14);
    // Light, natural unevenness of the fill (fixed per cushion, a few mm).
    const fill = 1 + 0.06 * Math.sin(rest.x * 7 + k.i * 1.9) * Math.sin(rest.y * 5 + 0.7);
    z += 0.055 * (1 - 0.25 * X ** 6) * (1 - Y * Y) * ramp * wf * fill;
    const pressed = pressMax(z, L.seatBackZ - 0.0005, 0.005);
    z = pressed + (z - pressed) * smooth01((y - (yb + 0.004)) / 0.05);
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    const over = z - L.seatBackZ;
    if (over > 0) {
      const yw = p.y + cy;
      const floor = seatTopAt(L, x, z) + 0.0015;
      const target = Math.max(floor, floor + (yw - floor) * smooth01((yw - yb) / 0.09));
      p.y += (target - yw) * smooth01(over / 0.006);
    }
    p.x = x - cx;
    p.z = z;
  };
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, 0).userData, { formaPart: 'back', index: k.i });
  // Fine seam around the front panel, moved by the same shape.
  const off = r - r * S45;
  const seam = piping(w / 2 - off, H / 2 - off, r * S45, 'x', 'y', 'z', Tb / 2 - off, SEAM_R);
  reshape(seam, shape);
  v.addPart(v.body, seam, mat, cx, cy, 0).userData.formaPart = 'welt';
}

export function buildFormaSlim(v, L, mat) {
  buildBase(v, L, mat);
  buildArm(v, L, mat, -1);
  buildArm(v, L, mat, 1);
  buildBackPanel(v, L, mat);
  buildSeat(v, L, mat);
  for (const k of L.backs) buildBackCushion(v, L, mat, k);
}

/** Dev check (?devshot=1): real joints after all deformations, in mm. */
export function measureFormaSlim(v) {
  const L = v.layout;
  v.body.updateMatrixWorld(true);
  const parts = { seat: null, back: [], arm: [] };
  v.body.traverse((o) => {
    if (!o.isMesh) return;
    const t = o.userData.formaPart;
    if (t === 'seat') parts.seat = o;
    if (t === 'back') parts.back[o.userData.index] = o;
    if (t === 'arm') parts.arm.push(o);
  });
  const ray = new THREE.Raycaster();
  const hit = (mesh, o, d) => {
    ray.set(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize());
    return ray.intersectObject(mesh, false)[0]?.point ?? null;
  };
  const mm = (m) => (m == null || Number.isNaN(m) ? null : Math.round(m * 10000) / 10);
  const s = parts.seat;
  const [a, b] = parts.back;
  const zMid = (L.seatBackZ + L.seatFrontZ) / 2;
  const out = {};
  out.seatWidthMid = mm(hit(s, [5, L.deckTop + 0.07, zMid], [-1, 0, 0]).x - hit(s, [-5, L.deckTop + 0.07, zMid], [1, 0, 0]).x);
  out.seatOnBase = mm(hit(s, [0, -5, zMid], [0, 1, 0]).y - L.deckTop);
  out.seatCrownAboveDeck = mm(hit(s, [0, 5, zMid], [0, -1, 0]).y - L.deckTop);
  const left = parts.arm.find((m) => m.position.x < 0);
  out.seatToArm = mm(hit(s, [-5, L.deckTop + 0.07, zMid], [1, 0, 0]).x - hit(left, [5, L.deckTop + 0.07, zMid], [-1, 0, 0]).x);
  out.backs = {};
  for (const dy of [0.05, 0.15, 0.3]) {
    const y = L.seatTop + dy;
    const zc = hit(a, [L.backs[0].x, y, 5], [0, 0, -1])?.z;
    if (zc == null) continue;
    out.backs[`gapBody${Math.round(dy * 100)}cm`] = mm(hit(b, [-5, y, zc - 0.05], [1, 0, 0]).x - hit(a, [5, y, zc - 0.05], [-1, 0, 0]).x);
    const za = hit(a, [-0.006, y, 5], [0, 0, -1])?.z;
    out.backs[`trench${Math.round(dy * 100)}cm`] = mm(zc - (za ?? L.frameFront));
  }
  out.contact = {};
  for (const k of L.backs) {
    const bk = parts.back[k.i];
    for (const [name, x] of [['centre', k.x], ['nearMiddle', k.x + (k.i ? -1 : 1) * (k.w / 2 - 0.03)], ['nearArm', k.x + (k.i ? 1 : -1) * (k.w / 2 - 0.04)]]) {
      const topBack = hit(s, [x, 5, L.seatBackZ + 0.004], [0, -1, 0]).y;
      const f = (dy) => hit(bk, [x, topBack + dy, 5], [0, 0, -1])?.z;
      out.contact[`${k.i}-${name}`] = {
        seatRearGap: mm(hit(s, [x, L.deckTop + 0.07, -5], [0, 0, 1]).z - hit(bk, [x, L.deckTop + 0.07, 5], [0, 0, -1]).z),
        faceOverSeatAt1cm: mm(f(0.01) - (L.seatBackZ + 0.002)),
        faceOverSeatAt5cm: mm(f(0.05) - (L.seatBackZ + 0.002)),
      };
    }
    const pos = bk.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let clear = Infinity;
    for (let n = 0; n < pos.count; n++) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(bk.matrixWorld);
      if (pv.z <= L.seatBackZ + 0.0025 || Math.abs(pv.x) > L.innerWidth / 2 - 0.004) continue;
      const ys = hit(s, [pv.x, 5, pv.z], [0, -1, 0])?.y;
      if (ys != null && pv.y < ys + 0.05) clear = Math.min(clear, pv.y - ys);
    }
    out.contact[`${k.i}-minClearanceOverSeat`] = clear === Infinity ? null : mm(clear);
  }
  out.heights = { seatTop: mm(L.seatTop), armTop: mm(L.armTop), backTop: mm(L.backTop), railVisible: mm(L.deckTop - L.floorToBase) };
  return out;
}
