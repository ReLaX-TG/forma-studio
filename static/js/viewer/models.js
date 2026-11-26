// Product models of the Forma collection, built from one modular system of
// upholstered parts. Every product has its own construction: arm width and
// shape, seat depth and cushion thickness, back, chaise, and where its
// supports stand. Nothing is made by scaling another model: parts are built
// at their real size (metres), so fabric scale, piping and legs stay true.
//
//   straight  - Forma One / Slim / Lounge (2- or 3-seat) and the Armchair (1 seat)
//   corner    - Forma Corner (own construction: forma-corner.js), chaise on the
//               left or right *as seen from the front*
//   ottoman   - Forma Ottoman: upholstered base + boxed top cushion
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { upholsteredBlock, piping, edgeSeam, taperedLeg, turnedLeg } from './geometry.js';
// Forma One has its own construction (approved reference 01).
import { layoutFormaOne, buildFormaOne } from './forma-one.js';
// Forma Slim too (approved reference "Forma Slim - 01").
import { layoutFormaSlim, buildFormaSlim } from './forma-slim.js';
// Forma Lounge too (approved reference "Forma Lounge - 03").
import { layoutFormaLounge, buildFormaLounge } from './forma-lounge.js';
// Forma Corner too (approved reference "Forma Corner - 02").
import { layoutFormaCorner, buildFormaCorner } from './forma-corner.js';
// Forma Armchair too (approved reference "Forma Armchair - 03").
import { layoutFormaArmchair, buildFormaArmchair } from './forma-armchair.js';

const S45 = Math.SQRT1_2;
export const PIPING_R = 0.002; // welt cord radius (v12: 2 mm, was 3.2 mm - a thin, neat welt as on Forma Corner)

function smoothstep(a, b, x) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Construction of each style (metres).
const STYLES = {
  // The original Forma One: track arms with piped fronts, boxed cushions.
  one: {
    arm: 0.165, armR: 0.06, armDrop: 0.105, armBulge: 0.008, armPull: 0.0035, armPiping: true,
    baseHeight: 0.17, backThickness: 0.15, backDrop: 0.13,
    cushionH: 0.16, cushionR: 0.05, cushionRb: 0.018, cushionRh: 0.032, crown: 0.034, sideBulge: 0.011,
    pillowT: 0.1, pillowBulge: 0.055, pillowR: 0.06, pillowTilt: -0.15,
  },
  // (Forma Slim has its own construction: forma-slim.js.)
  // (Forma Lounge has its own construction too: forma-lounge.js.)
  // Armchair: Forma One parts, slightly narrower arms for a single seat.
  armchair: {
    arm: 0.15, armR: 0.06, armDrop: 0.115, armBulge: 0.008, armPull: 0.0035, armPiping: true,
    baseHeight: 0.17, backThickness: 0.15, backDrop: 0.13,
    cushionH: 0.16, cushionR: 0.05, cushionRb: 0.018, cushionRh: 0.032, crown: 0.034, sideBulge: 0.011,
    pillowT: 0.1, pillowBulge: 0.055, pillowR: 0.06, pillowTilt: -0.15,
  },
};

/** Full layout of a configuration (all sizes in metres). */
export function layoutFor(c) {
  const W = c.widthCm / 100;
  const legH = c.legHeightCm / 100;
  const bodyH = c.bodyHeightCm / 100;
  if (c.model === 'ottoman') return ottomanLayout(c, W, c.depthCm / 100, legH, bodyH);
  if (c.product === 'forma-one' && c.model === 'straight') return layoutFormaOne(c);
  if (c.model === 'corner') return layoutFormaCorner(c);
  if (c.product === 'forma-armchair') return layoutFormaArmchair(c);
  if (c.product === 'forma-slim' && c.model === 'straight') return layoutFormaSlim(c);
  if (c.product === 'forma-lounge' && c.model === 'straight') return layoutFormaLounge(c);
  const S = STYLES[c.style] || STYLES.one;
  const backTop = legH + bodyH;
  const baseTop = legH + S.baseHeight;
  const L = {
    model: c.model, style: c.style, S,
    widthM: W, legHeightM: legH, floorToBase: legH, baseTop,
    seatTop: baseTop + S.cushionH, backTop, armTop: backTop - S.armDrop,
    arm: S.arm, innerWidth: W - 2 * S.arm, backThickness: S.backThickness,
    gap: 2 * S.sideBulge + 0.001, edgeGap: S.sideBulge + 0.003,
  };
  const D = c.depthCm / 100;
  L.depthM = D;
  L.seats = c.seats || 1;
  const cw = (L.innerWidth - 2 * L.edgeGap - L.gap * (L.seats - 1)) / L.seats;
  const zBack = -D / 2;
  const seatDepth = D - S.backThickness - 0.004; // 6 mm off the back, 2 mm proud of the deck front
  L.cushions = [];
  for (let i = 0; i < L.seats; i++) {
    L.cushions.push({
      x: -L.innerWidth / 2 + L.edgeGap + cw / 2 + i * (cw + L.gap), w: cw,
      z: zBack + S.backThickness + 0.006 + seatDepth / 2, d: seatDepth,
      armLeft: i === 0, armRight: i === L.seats - 1, i,
    });
  }
  L.decks = [{ x: 0, z: 0.002, w: L.innerWidth + 0.02, d: D - 0.004 }];
  L.arms = [-1, 1].map((side) => ({ side, x: side * (W / 2 - S.arm / 2), z: 0, d: D }));
  L.backFrame = { x: 0, w: L.innerWidth + 0.02, z: zBack + S.backThickness / 2 };
  L.zBackFace = zBack + S.backThickness;
  L.bounds = { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2, top: backTop };
  // Supports, in the order they are added for longer frames.
  const lx = W / 2 - 0.075;
  const lz = D / 2 - 0.07;
  L.legPoints = [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz], [0, lz], [0, -lz]];
  L.sledXs = [-(W / 2 - S.arm / 2), W / 2 - S.arm / 2];
  L.sledDepth = D - 0.12;
  L.plinths = [{ x: 0, z: 0, w: W - 0.12, d: D - 0.12 }];
  return L;
}

function ottomanLayout(c, W, D, legH, bodyH) {
  const baseH = 0.18;
  return {
    model: 'ottoman', style: 'ottoman',
    widthM: W, depthM: D, legHeightM: legH, floorToBase: legH,
    baseH, cushionH: bodyH - baseH, backTop: legH + bodyH,
    bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2, top: legH + bodyH },
    legPoints: [[-(W / 2 - 0.06), -(D / 2 - 0.06)], [W / 2 - 0.06, -(D / 2 - 0.06)], [-(W / 2 - 0.06), D / 2 - 0.06], [W / 2 - 0.06, D / 2 - 0.06]],
    sledXs: [-(W / 2 - 0.08), W / 2 - 0.08],
    sledDepth: D - 0.1,
    plinths: [{ x: 0, z: 0, w: W - 0.1, d: D - 0.1 }],
  };
}

// ---------- parts ----------
function facePiping(w, h, d, r, side) {
  const off = r - r * S45;
  return piping(w / 2 - off, h / 2 - off, r * S45, 'x', 'y', 'z', side * (d / 2 - off), PIPING_R);
}

function buildArm(v, mat, L, a) {
  const S = L.S;
  const armH = L.armTop - L.floorToBase;
  const seatTopLocal = L.seatTop - (L.floorToBase + armH / 2);
  const geo = upholsteredBlock(S.arm, armH, a.d, {
    radius: S.armR, uv: { wrap: 'z' }, bulgeTop: S.armBulge, seamPullFront: S.armPull, seamPullWidth: 0.022,
    ao: (p, n) => {
      const inner = n.x * -a.side > 0.5;
      if (!inner) return 1 - 0.25 * (1 - smoothstep(-armH / 2, -armH / 2 + 0.05, p.y));
      return 1 - 0.38 * (1 - smoothstep(seatTopLocal - 0.12, seatTopLocal + 0.1, p.y));
    },
  });
  const y = L.floorToBase + armH / 2;
  v.addPart(v.body, geo, mat, a.x, y, a.z);
  if (S.armPiping) v.addPart(v.body, facePiping(S.arm, armH, a.d, S.armR, 1), mat, a.x, y, a.z);
}

function buildDeck(v, mat, L, dk) {
  const h = L.S.baseHeight;
  const geo = upholsteredBlock(dk.w, h, dk.d, {
    // A firm, tightly upholstered rail: small edge radius so the cushions'
    // pressed bottom roll rests on a flat deck right up to the front.
    radius: 0.015, uv: { wrap: 'z' },
    ao: (p, n) => (n.y > 0.7 ? 0.45 : 1 - 0.35 * smoothstep(h / 2 - 0.05, h / 2, p.y)),
  });
  v.addPart(v.body, geo, mat, dk.x, L.floorToBase + h / 2, dk.z);
}

function buildBackFrame(v, mat, L) {
  const top = L.backTop - L.S.backDrop;
  const h = top - (L.baseTop - 0.03);
  const geo = upholsteredBlock(L.backFrame.w, h, L.backThickness, {
    radius: 0.05, uv: { wrap: 'z' },
    ao: (p, n) => (n.z > 0.5 ? 1 - 0.45 * (1 - smoothstep(-h / 2, -h / 2 + 0.25, p.y)) : 1),
  });
  v.addPart(v.body, geo, mat, L.backFrame.x, L.baseTop - 0.03 + h / 2, L.backFrame.z);
}

function buildSeatCushion(v, mat, L, k) {
  const S = L.S;
  const { w, d } = k;
  const h = S.cushionH;
  const r = S.cushionR;
  const rb = S.cushionRb; // bottom roll pressed flat on the deck: height...
  const rh = S.cushionRh; // ...and plan size (corners stay soft, no flare)
  // Fixed per-cushion differences (a few mm, from the cushion index - never
  // random): neighbouring cushions are filled and worn slightly differently.
  const vary = Math.sin(k.i * 2.1 + 0.4);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: rb, radiusBottomPlan: rh, uv: { wrap: 'y' },
    bulgeTop: S.crown * (1 + 0.07 * vary) * (k.chaise ? 0.85 : 1),
    crownPower: 2.4 + 0.15 * Math.cos(k.i * 1.7),
    sideBulge: S.sideBulge,
    seamPullTop: 0.006 * (1 + 0.15 * Math.cos(k.i * 2.9 + 1)),
    seamPullWidth: 0.02, unevenness: 0.0012, seed: k.i * 13.7,
    ao: (p, n) => {
      if (n.y < -0.7) return 0.5;
      let a = 1 - 0.3 * (1 - smoothstep(-h / 2, -h / 2 + 0.06, p.y));
      if (n.z < -0.5) a *= 0.72; // against the back frame
      if (n.y > 0.5) a *= 1 - 0.22 * (1 - smoothstep(-d / 2, -d / 2 + 0.1, p.z)); // under the pillows
      if ((k.armLeft && n.x < -0.5) || (k.armRight && n.x > 0.5)) a *= 0.8; // against an arm
      if ((!k.armLeft && n.x < -0.5) || (!k.armRight && n.x > 0.5)) a *= 0.88; // against a neighbour
      return a;
    },
  });
  const y = L.baseTop + h / 2 + 0.001; // rests on the deck, no coplanar faces
  v.addPart(v.body, geo, mat, k.x, y, k.z);
  v.addPart(v.body, edgeSeam(w, h, d, r, 1, PIPING_R), mat, k.x, y, k.z);
  v.addPart(v.body, edgeSeam(w, h, d, rh, -1, PIPING_R, rb), mat, k.x, y, k.z);
}

function buildPillow(v, mat, L, k) {
  const S = L.S;
  const pillowH = L.backTop - 0.006 - (L.seatTop - 0.012);
  const w = k.w - 0.004;
  const geo = upholsteredBlock(w, pillowH, S.pillowT, {
    radius: S.pillowR, uv: 'planarZ', bulgeFront: S.pillowBulge, bulgeBack: S.pillowBulge * 0.36, crownPower: 2.3,
    seamPullFront: 0.007, seamPullWidth: 0.026, unevenness: 0.0012, seed: 50 + k.i * 7.3,
    ao: (p) => 1 - 0.32 * (1 - smoothstep(-pillowH / 2, -pillowH / 2 + 0.12, p.y)),
  });
  const group = new THREE.Group();
  group.position.set(k.x, L.seatTop - 0.012 + pillowH / 2, L.zBackFace + S.pillowT / 2 + 0.02);
  group.rotation.x = S.pillowTilt;
  v.addPart(group, geo, mat, 0, 0, 0);
  v.addPart(group, piping(w / 2, pillowH / 2, S.pillowR, 'x', 'y', 'z', 0, PIPING_R), mat, 0, 0, 0);
  v.body.add(group);
}

function buildSofa(v, L, mat) {
  for (const dk of L.decks) buildDeck(v, mat, L, dk);
  for (const a of L.arms) buildArm(v, mat, L, a);
  buildBackFrame(v, mat, L);
  for (const k of L.cushions) buildSeatCushion(v, mat, L, k);
  for (const k of L.cushions) buildPillow(v, mat, L, k);
}

function buildOttoman(v, L, mat) {
  const W = L.widthM;
  const D = L.depthM;
  const baseGeo = upholsteredBlock(W, L.baseH, D, {
    radius: 0.03, uv: { wrap: 'y' },
    ao: (p, n) => (n.y > 0.7 ? 0.5 : 1 - 0.3 * (1 - smoothstep(-L.baseH / 2, -L.baseH / 2 + 0.05, p.y))),
  });
  v.addPart(v.body, baseGeo, mat, 0, L.floorToBase + L.baseH / 2, 0);
  const w = W - 0.004;
  const d = D - 0.004;
  const h = L.cushionH;
  const r = 0.04;
  const rb = 0.013;
  const rh = 0.024;
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: rb, radiusBottomPlan: rh, uv: { wrap: 'y' },
    // v12: a little fuller (was 16 mm) - kept small: the crown adds to the catalogue height
    bulgeTop: 0.018, crownPower: 2.6, sideBulge: 0.007, seamPullTop: 0.005, seamPullWidth: 0.02,
    unevenness: 0.001, seed: 7.1,
    ao: (p, n) => (n.y < -0.7 ? 0.5 : 1 - 0.25 * (1 - smoothstep(-h / 2, -h / 2 + 0.05, p.y))),
  });
  const y = L.floorToBase + L.baseH + h / 2 + 0.001;
  v.addPart(v.body, geo, mat, 0, y, 0);
  v.addPart(v.body, edgeSeam(w, h, d, r, 1, PIPING_R), mat, 0, y, 0);
  v.addPart(v.body, edgeSeam(w, h, d, rh, -1, PIPING_R, rb), mat, 0, y, 0);
}

export function buildBody(v, L, mat) {
  if (L.model === 'ottoman') buildOttoman(v, L, mat);
  else if (L.style === 'forma-one') buildFormaOne(v, L, mat);
  else if (L.style === 'forma-slim') buildFormaSlim(v, L, mat);
  else if (L.style === 'forma-lounge') buildFormaLounge(v, L, mat);
  else if (L.style === 'forma-corner') buildFormaCorner(v, L, mat);
  else if (L.style === 'forma-armchair') buildFormaArmchair(v, L, mat);
  else buildSofa(v, L, mat);
}

// ---------- supports ----------
function legGeometry(style, h) {
  switch (style) {
    case 'tapered': return { geo: taperedLeg(h, 0.022, 0.0135), inset: 0 };
    case 'block': return { geo: upholsteredBlock(0.05, h, 0.05, { radius: 0.006, uv: { wrap: 'y' }, mottle: 0 }), inset: 0.02 };
    // Slender cone: wide at the frame, narrow at the floor, small chamfers.
    case 'cone': return {
      geo: turnedLeg([[0, 0], [0.0082, 0], [0.0088, 0.0018], [0.0235, h - 0.0018], [0.0228, h], [0, h]]),
      inset: 0.012,
    };
    // Thin round pin with a slightly wider foot and a top mounting plate.
    case 'pin': return {
      geo: turnedLeg([[0, 0], [0.0102, 0], [0.0108, 0.0018], [0.0108, 0.022], [0.0082, 0.027],
        [0.0082, h - 0.0065], [0.0165, h - 0.0045], [0.0165, h], [0, h]]),
      inset: 0.025,
    };
    // Thin straight steel post (Forma Slim): 17 mm round tube, a slightly
    // wider foot cap with a small chamfer, a thin mounting plate under the frame.
    case 'post': return {
      geo: turnedLeg([[0, 0], [0.0094, 0], [0.0099, 0.0014], [0.0099, 0.0105], [0.0086, 0.0122],
        [0.0086, h - 0.0062], [0.019, h - 0.0042], [0.019, h], [0, h]]),
      inset: 0,
    };
    default: return null;
  }
}

/**
 * Supports of the configuration: `count` comes from the server (it is part
 * of the product data and of the order snapshot), the positions from the
 * construction. A hidden plinth stands on the floor; nothing hangs in the air.
 */
export function buildLegs(v, L, style, mat, count) {
  const h = L.legHeightM + 0.004; // tucked slightly into the frame: no visible gap
  // Forma Corner: its open wooden frame is made in the same wood as the legs.
  if (L.buildFrame) L.buildFrame(v, mat);
  if (style === 'plinth') {
    for (const p of L.plinths) {
      v.addPart(v.legs, new RoundedBoxGeometry(p.w, h, p.d, 2, 0.004), mat, p.x, h / 2, p.z);
    }
    return;
  }
  if (style === 'sled') {
    const bar = 0.016;
    const runner = L.sledDepth;
    for (const x of L.sledXs) {
      v.addPart(v.legs, new RoundedBoxGeometry(bar, bar, runner, 2, 0.003), mat, x, bar / 2, 0);
      v.addPart(v.legs, new RoundedBoxGeometry(bar, bar * 0.8, runner, 2, 0.003), mat, x, h - bar * 0.4, 0);
      for (const end of [-1, 1]) {
        v.addPart(v.legs, new RoundedBoxGeometry(bar, h, bar * 1.6, 2, 0.003), mat, x, h / 2, end * (runner / 2 - bar));
      }
    }
    if (count > 2) {
      // Long frame: a low centre glide under the middle of the deck.
      v.addPart(v.legs, new RoundedBoxGeometry(0.04, h, 0.06, 2, 0.004), mat, 0, h / 2, 0);
    }
    return;
  }
  const points = L.legPoints.slice(0, count);
  const pcx = points.reduce((m, p) => m + p[0], 0) / (points.length || 1);
  const pcz = points.reduce((m, p) => m + p[1], 0) / (points.length || 1);
  points.forEach(([x, z], k) => {
    const made = legGeometry(style, h);
    if (!made) return;
    // Splayed legs (Forma Armchair only, `L.legSplay`): the foot moves
    // outwards, top plate and foot stay level (a shear, not a tilt), so the
    // leg is fixed flat under the body and stands flat on the floor.
    if (L.legSplay && style !== 'block') {
      const dl = Math.hypot(x - pcx, z - pcz) || 1;
      const ux = (x - pcx) / dl;
      const uz = (z - pcz) / dl;
      const pos = made.geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = L.legSplay * (h / 2 - pos.getY(i));
        pos.setXYZ(i, pos.getX(i) + ux * t, pos.getY(i), pos.getZ(i) + uz * t);
      }
      pos.needsUpdate = true;
      made.geo.computeVertexNormals();
    }
    // Each leg is cut from a different part of the board (fixed offsets):
    // grain and colour differ a little from leg to leg, as in real wood.
    const uv = made.geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + 0.137 * (k + 1), uv.getY(i) + 0.071 * (k + 1));
    // Corner legs move inward by their inset; middle supports stay on their line.
    // (Forma Corner gives exact positions under its frame joints: no inset.)
    const ix = L.legInset !== false && Math.abs(x) > 0.2 ? Math.sign(x) * made.inset : 0;
    const iz = L.legInset !== false ? Math.sign(z) * made.inset : 0;
    v.addPart(v.legs, made.geo, mat, x - ix, h / 2, z - iz).userData.formaPart = 'leg';
  });
}
