// Forma One - approved design (reference image "01", 18.11.2026).
//
// Construction (real sizes in metres, nothing is a scaled copy):
//   - track arms of medium thickness from the base line up to ~61 cm, rounded
//     top, flat front panel with a thin welt around it;
//   - one continuous upholstered base (deck) between the arms;
//   - plump seat cushions (2 for the 2-seat, 3 for the 3-seat) with a crowned,
//     filled centre, one thin welt on the top seam;
//   - big loose back cushions, reclined, standing on the deck behind the seats
//     and leaning on a low back frame;
//   - short tapered legs under the arm corners (any compatible leg option).
//
// Contact-aware shaping (what removes the old gaps and wedges): every cushion
// is built a little fuller than its slot, then pressed against what it
// touches - the neighbouring cushion, the arm, the back cushion, the deck -
// with a smooth clamp. Soft parts therefore meet along a narrow seam with a
// slightly flattened contact zone instead of leaving a gap. Normals are rebuilt
// from the shaped surface (geometry.js reshape / smoothNormals).
import * as THREE from 'three';
import { upholsteredBlock, piping, edgeSeam, reshape } from './geometry.js';
import { smooth01, pressMax, pressMin, roundPlanCorner } from './shaping.js';

const PIPING_R = 0.0026; // thin welt (about 5 mm across)

/**
 * Like shaping.js roundPlanCorner, but with a smooth norm instead of max():
 * max() left a crease along the corner square's diagonal (visible on the
 * back cushions' top corners). Local to the Forma One / Lounge cushions, so
 * the other models keep the shared function unchanged.
 */
export function roundCornerSmooth(p, rest, ex, ez, sx, sz, R, ax = 'x', az = 'z') {
  const a = (rest[ax] - (ex - sx * R)) * sx;
  const b = (rest[az] - (ez - sz * R)) * sz;
  if (a <= 0 || b <= 0) return;
  const n = 6;
  const s = (a ** n + b ** n) ** (1 / n) / Math.hypot(a, b);
  p[ax] += sx * a * (s - 1);
  p[az] += sz * b * (s - 1);
}

/**
 * Front fullness of a back cushion (0..1) from the point's place inside the
 * *rounded* outline (half sizes a, b; top corners radius R): it falls off
 * towards each edge over its own length (sSide at a side, sTop at the top;
 * both <= R), at a neighbour it keeps `floorSide` right to the edge (the
 * fronts meet face to face). Inside a corner quadrant only the arc counts;
 * on the quadrant's borders the fields are equal, so it is continuous - the
 * rounded corners stay a clean arc (no ears, dents or diagonal creases).
 * Used by the Forma One and Forma Lounge back cushions only.
 */
export function backEdgeFill(px, py, a, b, R, sSide, sTop, floorSide) {
  const ax = Math.abs(px);
  if (ax > a - R && py > b - R) {
    const ex = ax - (a - R);
    const ey = py - (b - R);
    const s2 = (ey * ey) / (ex * ex + ey * ey || 1);
    const fl = floorSide * (1 - s2);
    return fl + (1 - fl) * smooth01(Math.max(0, R - Math.hypot(ex, ey)) / (sSide + (sTop - sSide) * s2));
  }
  const sideVal = floorSide + (1 - floorSide) * smooth01(Math.max(0, a - ax) / sSide);
  return sideVal * smooth01(Math.max(0, b - py) / sTop);
}
const S45 = Math.SQRT1_2;

export function layoutFormaOne(c) {
  const W = c.widthCm / 100;
  const D = c.depthCm / 100;
  const legH = c.legHeightCm / 100;
  const top = legH + c.bodyHeightCm / 100; // back cushion tops = overall height
  const seats = c.seats || 2;
  const armW = 0.15;
  const L = {
    model: 'straight', style: 'forma-one', product: 'forma-one', seats,
    widthM: W, depthM: D, legHeightM: legH, floorToBase: legH, backTop: top,
    armW, arm: armW, armTop: legH + 0.5,
    deckTop: legH + 0.14,
    frameT: 0.13, frameTop: legH + 0.45,
    cushionH: 0.19,
    innerWidth: W - 2 * armW,
    seamGap: 0.002, // slot gap; with the soft contact the seam reads about 7 mm wide
  };
  L.baseTop = L.deckTop;
  L.seatTop = L.deckTop + L.cushionH + 0.02;
  L.frameFront = -D / 2 + L.frameT;
  // Back cushion: 17 cm deep where it meets the seat top, so the seat's back
  // edge disappears under the cushion's belly (no open cavity behind the seats).
  L.seatBackZ = L.frameFront + 0.17;
  // Cushion fronts sit 3 cm behind the arm fronts; their full belly brings the
  // middle of the front about level with the arms (as in the reference).
  L.seatFrontZ = D / 2 - 0.03;
  const slot = (L.innerWidth - L.seamGap * (seats - 1) - 2 * 0.002) / seats;
  L.cushions = [];
  for (let i = 0; i < seats; i++) {
    const x0 = -L.innerWidth / 2 + 0.002 + i * (slot + L.seamGap);
    L.cushions.push({ i, x: x0 + slot / 2, w: slot, armLeft: i === 0, armRight: i === seats - 1 });
  }
  L.bounds = { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 + 0.01, top };
  const lx = W / 2 - 0.055;
  const lz = D / 2 - 0.055;
  L.legPoints = [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz], [0, lz], [0, -lz]];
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
  const r = 0.055;
  const seatLocal = L.seatTop - (L.floorToBase + h / 2);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, uv: { wrap: 'z' }, bulgeTop: 0.006, seamPullFront: 0.003, seamPullWidth: 0.022,
    mottle: 0.02,
    ao: (p, n) => {
      const inner = n.x * -side > 0.5;
      if (!inner) return 1 - 0.18 * (1 - smooth01((p.y + h / 2) / 0.05));
      return 1 - 0.4 * (1 - smooth01((p.y - seatLocal + 0.1) / 0.18));
    },
  });
  // A softly padded outer panel (slightly full in the middle), not a slab.
  reshape(geo, (p) => {
    if (p.x * side > w / 2 - 0.02) {
      const Y = p.y / (h / 2);
      const Z = p.z / (d / 2);
      p.x += side * 0.005 * (1 - Y * Y) * (1 - Z ** 4);
    }
  });
  const x = side * (L.widthM / 2 - w / 2);
  const y = L.floorToBase + h / 2;
  v.addPart(v.body, geo, mat, x, y, 0).userData.formaPart = 'arm';
  // Thin welt around the front panel.
  const off = r - r * S45;
  v.addPart(v.body, piping(w / 2 - off, h / 2 - off, r * S45, 'x', 'y', 'z', d / 2 - off, PIPING_R), mat, x, y, 0).userData.formaPart = 'welt';
}

function buildDeck(v, L, mat) {
  const w = L.innerWidth + 0.02; // 1 cm into each arm
  const h = L.deckTop - L.floorToBase;
  const zFront = L.depthM / 2 - 0.035; // just behind the cushion fronts
  const zBack = L.frameFront - 0.02;
  const d = zFront - zBack;
  const geo = upholsteredBlock(w, h, d, {
    radius: 0.02, uv: { wrap: 'z' }, seamPullFront: 0.002, seamPullWidth: 0.025, mottle: 0.02,
    ao: (p, n) => (n.y > 0.7 ? 0.45 : 1 - 0.3 * smooth01((p.y - h / 2 + 0.05) / 0.05)),
  });
  v.addPart(v.body, geo, mat, 0, L.floorToBase + h / 2, (zFront + zBack) / 2);
}

function buildBackFrame(v, L, mat) {
  const w = L.innerWidth + 0.02;
  const h = L.frameTop - L.floorToBase;
  const t = L.frameT;
  const geo = upholsteredBlock(w, h, t, {
    radius: 0.04, uv: { wrap: 'z' }, mottle: 0.02,
    ao: (p, n) => (n.z > 0.5 ? 1 - 0.45 * (1 - smooth01((p.y + h / 2) / 0.35)) : 1),
  });
  v.addPart(v.body, geo, mat, 0, L.floorToBase + h / 2, -L.depthM / 2 + t / 2);
}

// ---------- cushions ----------
// Why the old cushions left a groove (measured, see measureFormaOne): every
// cushion was one block with a 6 cm edge radius on *all* edges and a domed
// top (crown 4 cm, falling to zero at the sides). 2 cm below the crown a
// 70.7 cm seat was only 44 cm wide, so two neighbours opened a V about 17 cm
// wide at the top even though their boxings were 7.5 mm apart; the 6 cm
// vertical corner radius opened a V-shaped hole at the back corners, and the
// back pillows (9.5 cm radius, front belly falling to zero at the sides) left
// a 13 cm deep trench between them.
//
// Now the block itself has a tight edge (1.8 cm, like a welted boxed cushion),
// the sides stay vertical, the crown is flat across and drops only a little at
// the seam, and only the front corners are rounded in plan - more at the arm
// than at the centre seam.
const SEAT_R = 0.018; // edge roll of the boxed seat cushion
const SEAT_CROWN = 0.03; // crown of the seat top above its seam line
const SEAT_FRONT_R_ARM = 0.05; // plan radius of the front corner next to an arm
const SEAT_FRONT_R_SEAM = 0.022; // plan radius of the front corner on a seam
const SEAT_INSET = 0.002; // each side of the boxing sits 2 mm inside its slot
// Back cushions (reference "Forma One - 01", 19.11.2026): tailored boxed
// cushions - a clear, soft rectangle with rounded top corners, a thin welt
// round the front panel, moderate even fill (not a pillow), slight recline.
const BACK_R = 0.03; // edge roll of the boxed back cushion
const BACK_CORNER = 0.085; // top corners rounded (seen from the front)
const BACK_FILL = 0.042; // front fullness at the middle of the cushion


/**
 * Shape of a seat cushion as a function of the *rest* position on the block,
 * so the same field moves the cushion surface and its welt identically.
 */
function seatShape(L, k, cx, cz, h, w, d, r) {
  const xMin = k.x - k.w / 2;
  const xMax = k.x + k.w / 2;
  const zBack = L.seatBackZ + 0.002;
  return (p, rest) => {
    // Front corners rounded in plan: softer at the arm, tight on the seam.
    roundCornerSmooth(p, rest, -w / 2, d / 2, -1, 1, k.armLeft ? SEAT_FRONT_R_ARM : SEAT_FRONT_R_SEAM);
    roundCornerSmooth(p, rest, w / 2, d / 2, 1, 1, k.armRight ? SEAT_FRONT_R_ARM : SEAT_FRONT_R_SEAM);
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, rest.y / (h / 2)));
    const Z = Math.max(-1, Math.min(1, rest.z / (d / 2)));
    const belly = 1 - Y * Y; // full in the middle of the boxing, drawn in at the seams
    const wf = smooth01((rest.z - (d / 2 - r)) / r);
    const ws = smooth01((Math.abs(rest.x) - (w / 2 - r)) / r);
    // Filled front boxing (fades out before the corners).
    p.z += 0.022 * belly * (1 - X ** 6) * wf;
    // Fullness on the sides, pressed flat against the neighbour below; extra
    // at the back corners so neighbours meet there squarely (no V opening).
    const full = 1 - Y ** 4;
    const wbk = 1 - smooth01((rest.z + d / 2) / 0.05);
    p.x += Math.sign(rest.x) * (0.004 * belly * (Z > 0 ? 1 - Z ** 6 : 1) + 0.008 * wbk * full) * ws;
    // Crown: flat across, drops only ~1.6 cm towards a side seam and ~1.5 cm
    // to the front / back edge; the upper boxing stretches with it, so the
    // sides stay vertical instead of narrowing the top.
    const wT = smooth01((rest.y - (h / 2 - r - 0.05)) / (r + 0.05));
    const fx = 1 - 0.55 * X ** 4;
    const fz = 1 - 0.5 * Math.abs(Z) ** 3;
    p.y += SEAT_CROWN * (1 + 0.04 * Math.sin(k.i * 2.3 + 0.5)) * fx * fz * wT;
    // Seat pitch: the back of the top sits ~1.2 cm lower than the front.
    p.y -= 0.006 * (1 - Z) * wT;
    // Contact: sides against the neighbour / arm, back face against the back cushion.
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    const z = pressMin(p.z + cz, zBack, 0.003);
    p.x = x - cx;
    p.z = z - cz;
  };
}

/** Height of the seat top at its back edge (where the back cushion meets it). */
function seatBackTop(L) {
  return L.deckTop + 0.001 + L.cushionH + SEAT_CROWN * 0.5 - 0.012;
}

/**
 * Height of seat cushion k's top surface at world (x, z): the same crown,
 * pitch and edge roll as seatShape, so a back cushion can settle onto it.
 */
function seatTopAt(L, k, x, z) {
  const h = L.cushionH;
  const zBack = L.seatBackZ + 0.002;
  const d = L.seatFrontZ - zBack;
  const w = k.w - 2 * SEAT_INSET;
  const r = SEAT_R;
  const cy = L.deckTop + h / 2 + 0.001;
  const rx = Math.min(w / 2, Math.abs(x - k.x));
  const rz = z - (zBack + d / 2);
  const X = rx / (w / 2);
  const Z = Math.max(-1, Math.min(1, rz / (d / 2)));
  let y = cy + h / 2 + SEAT_CROWN * (1 + 0.04 * Math.sin(k.i * 2.3 + 0.5)) * (1 - 0.55 * X ** 4) * (1 - 0.5 * Math.abs(Z) ** 3) - 0.006 * (1 - Z);
  // Edge roll (radius r) at the back face and at the sides.
  const roll = (dist) => (dist >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - dist) ** 2)));
  y -= Math.max(roll(z - zBack), roll(w / 2 - rx));
  return y;
}

function buildSeat(v, L, mat, k) {
  const h = L.cushionH;
  const zBack = L.seatBackZ + 0.002;
  const d = L.seatFrontZ - zBack;
  const w = k.w - 2 * SEAT_INSET;
  const r = SEAT_R;
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: 0.012, radiusBottomPlan: 0.016, uv: { wrap: 'y' },
    flatSegments: 30, // dense enough for the plan corners and the crown
    seamPullTop: 0.004, seamPullWidth: 0.02,
    unevenness: 0.001, seed: k.i * 11.3, mottle: 0.03,
    ao: (p, n) => {
      if (n.y < -0.7) return 0.5;
      let a = 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05));
      if (n.z < -0.5) a *= 0.7;
      if ((k.armLeft && n.x < -0.5) || (k.armRight && n.x > 0.5)) a *= 0.8;
      else if (Math.abs(n.x) > 0.5) a *= 0.86;
      if (n.y > 0.5) a *= 1 - 0.16 * (1 - smooth01((p.z + d / 2) / 0.1));
      return a;
    },
  });
  const cx = k.x;
  const cy = L.deckTop + h / 2 + 0.001; // rests on the deck
  const cz = zBack + d / 2;
  const shape = seatShape(L, k, cx, cz, h, w, d, r);
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, cz).userData, { formaPart: 'seat', index: k.i });
  const seam = edgeSeam(w, h, d, r, 1, PIPING_R);
  reshape(seam, shape);
  v.addPart(v.body, seam, mat, cx, cy, cz).userData.formaPart = 'welt';
}

function buildBackCushion(v, L, mat, k) {
  const y0 = L.deckTop + 0.003;
  const H = L.backTop - 0.004 - y0;
  const Tb = 0.2; // built thickness; the mapping below sets the real profile
  const w = k.w - 2 * SEAT_INSET;
  const r = BACK_R;
  const geo = upholsteredBlock(w, H, Tb, {
    radius: r, uv: { wrap: 'z' }, bulgeBack: 0.006,
    // (No seam pull on the front panel: at the rounded corners it left a notch.)
    flatSegments: 32,
    unevenness: 0.0008, seed: 40 + k.i * 5.1, mottle: 0.025,
    ao: (p) => 1 - 0.3 * (1 - smooth01((p.y + H / 2) / 0.32)),
  });
  const cx = k.x;
  const cy = y0 + H / 2;
  const lean = 0.17; // front face reclines ~10 degrees
  const frontAt = (y) => L.seatBackZ + 0.004 - lean * (y - L.seatTop);
  // Above the frame the back of the cushion leans back onto it a little (less
  // than before: the top reads as a boxed edge, not a rolled bolster).
  const backAt = (y) => (y < L.frameTop ? L.frameFront + 0.002 : L.frameFront + 0.002 - 0.3 * (y - L.frameTop) ** 1.2);
  const xMin = k.x - k.w / 2;
  const xMax = k.x + k.w / 2;
  const yb = seatBackTop(L);
  const shape = (p, rest) => {
    // Rounded top corners (seen from the front); the bottom corners stay
    // tight, where the cushion stands on the deck behind the seat.
    roundCornerSmooth(p, rest, -w / 2, H / 2, -1, 1, BACK_CORNER, 'x', 'y');
    roundCornerSmooth(p, rest, w / 2, H / 2, 1, 1, BACK_CORNER, 'x', 'y');
    // Everything below follows the *rounded* outline (actual x, y): a rounded
    // corner gets the same depth and fill as the cushion beside it at that
    // height, so the corner is one smooth curve (no ear, no crease).
    const y = p.y + cy;
    const Ya = Math.max(-1, Math.min(1, p.y / (H / 2)));
    // Corner zone weight (side fill fades out there, so it cannot bend the arc).
    const cw = smooth01((rest.y - (H / 2 - 1.3 * BACK_CORNER)) / BACK_CORNER) * smooth01((Math.abs(rest.x) - (w / 2 - 1.3 * BACK_CORNER)) / BACK_CORNER);
    // Map the block's depth (back..front) onto the reclined cushion profile:
    // an even boxed cushion, only a little thinner towards the top.
    const t = (rest.z + Tb / 2) / Tb;
    const thin = 1 - 0.32 * smooth01((Ya - 0.3) / 0.7) ** 2;
    let z = backAt(y) + Math.min(1, t) * (frontAt(y) - backAt(y)) * thin;
    // Front fill: a calm, even fullness - flat across, easing off only near
    // the edges (less towards the neighbour, so the two fronts meet), growing
    // from the seat's back edge upwards (ramp): the face leans onto the seat
    // along one contact line - no overhang, no pocket.
    const wf = smooth01((rest.z - (Tb / 2 - r)) / r);
    const ramp = smooth01((y - (yb - 0.005)) / 0.15);
    // Fullness from the distance to the *rounded* outline (backEdgeFill):
    // short fall-off at a neighbour (82 % kept to the side, the fronts meet),
    // longer at an arm and at the top; clean arcs at the rounded corners.
    const atArm = (k.armLeft && p.x < 0) || (k.armRight && p.x > 0);
    const edgeVal = backEdgeFill(p.x, p.y, w / 2, H / 2, BACK_CORNER, atArm ? 0.08 : 0.03, 0.085, atArm ? 0 : 0.82);
    const fill = 1 + 0.04 * Math.sin(rest.x * 6 + k.i * 1.3) * Math.sin(rest.y * 4 + 0.6); // slight natural unevenness
    z += BACK_FILL * edgeVal * ramp * wf * fill;
    // Filled sides (pressed against the neighbour / slot line below), not in the corners.
    p.x += Math.sign(rest.x) * 0.005 * smooth01((Math.abs(rest.x) / (w / 2) - 0.9) / 0.1) * (1 - cw);
    // Pressed against the seat's back face up to the seat's top edge (narrow
    // contact line); above it the belly rests over the seat's back edge.
    const pressed = pressMax(z, L.seatBackZ - 0.0005, 0.005);
    z = pressed + (z - pressed) * smooth01((y - (yb + 0.004)) / 0.05);
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    // Where the belly reaches over the seat it settles onto the seat top
    // (its own weight): the underside follows the seat surface 1.5 mm above
    // it, fading out 9 cm higher up. This closes the pocket that used to read
    // as a long dark groove behind the seats; nothing passes through the seat.
    const over = z - L.seatBackZ;
    if (over > 0) {
      const yw = p.y + cy;
      const floor = seatTopAt(L, k, x, z) + 0.0015;
      const target = Math.max(floor, floor + (yw - floor) * smooth01((yw - yb) / 0.09));
      p.y += (target - yw) * smooth01(over / 0.006);
    }
    p.x = x - cx;
    p.z = z;
  };
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, 0).userData, { formaPart: 'back', index: k.i });
  // Thin welt round the front panel, moved by the same shape (one welt only).
  const off = r - r * S45;
  const welt = piping(w / 2 - off, H / 2 - off, r * S45, 'x', 'y', 'z', Tb / 2 - off, PIPING_R);
  reshape(welt, shape);
  v.addPart(v.body, welt, mat, cx, cy, 0).userData.formaPart = 'welt';
}

/**
 * Dev check (?devshot=1, formaDevViewer.measure()): ray-casts the built model
 * and reports the real joints after every deformation, in millimetres.
 * Gaps are measured between the actual surfaces of neighbouring parts
 * (negative = the parts intersect).
 */
export function measureFormaOne(v) {
  const L = v.layout;
  v.body.updateMatrixWorld(true);
  const seats = [];
  const backs = [];
  const arms = [];
  v.body.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.formaPart === 'seat') seats[o.userData.index] = o;
    if (o.userData.formaPart === 'back') backs[o.userData.index] = o;
    if (o.userData.formaPart === 'arm') arms.push(o);
  });
  const ray = new THREE.Raycaster();
  const hit = (mesh, origin, dir) => {
    ray.set(new THREE.Vector3(...origin), new THREE.Vector3(...dir).normalize());
    ray.far = 10;
    const h = ray.intersectObject(mesh, false)[0];
    return h ? h.point : null;
  };
  const mm = (m) => (m == null ? null : Math.round(m * 10000) / 10);
  const rightOf = (m, y, z) => hit(m, [5, y, z], [-1, 0, 0])?.x; // rightmost surface
  const leftOf = (m, y, z) => hit(m, [-5, y, z], [1, 0, 0])?.x;
  const topOf = (m, x, z) => hit(m, [x, 5, z], [0, -1, 0])?.y;
  const topAll = (x, z) => {
    ray.set(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0));
    const h = ray.intersectObjects(v.body.children, false)[0];
    return h ? h.point.y : null;
  };
  const zBack = L.seatBackZ;
  const zFront = L.seatFrontZ;
  const zMid = (zBack + zFront) / 2;
  const out = { seats: [], seatJoints: [], backJoints: [], seatToBack: [], seatToArm: [] };
  for (const s of seats) {
    const k = L.cushions[s.userData.index];
    const crown = topOf(s, k.x, zMid);
    out.seats.push({
      slotWidth: mm(k.w),
      widthMid: mm(rightOf(s, L.deckTop + 0.09, zMid) - leftOf(s, L.deckTop + 0.09, zMid)),
      widthTop2cm: mm(rightOf(s, crown - 0.02, zMid) - leftOf(s, crown - 0.02, zMid)),
      widthBack2cm: (() => { const t = topOf(s, k.x, zBack + 0.03); return mm(rightOf(s, t - 0.02, zBack + 0.03) - leftOf(s, t - 0.02, zBack + 0.03)); })(),
      crownAboveDeck: mm(crown - L.deckTop),
      bottomAboveDeck: mm(hit(s, [k.x, -5, zMid], [0, 1, 0]).y - L.deckTop),
    });
  }
  for (let i = 0; i + 1 < seats.length; i++) {
    const a = seats[i];
    const b = seats[i + 1];
    const seamX = (L.cushions[i].x + L.cushions[i].w / 2 + L.cushions[i + 1].x - L.cushions[i + 1].w / 2) / 2;
    const crown = topOf(a, L.cushions[i].x, zMid);
    const gapAt = (y, z) => mm(leftOf(b, y, z) - rightOf(a, y, z));
    // Top profile across the seam: how deep and wide the groove really is.
    let low = Infinity;
    let w1 = 0;
    let w2 = 0;
    for (let x = seamX - 0.15; x <= seamX + 0.15; x += 0.0025) {
      const y = topAll(x, zMid);
      if (y == null) continue;
      low = Math.min(low, y);
      if (y < crown - 0.01) w1 += 0.0025;
      if (y < crown - 0.02) w2 += 0.0025;
    }
    // Deep openings near the back: points around the seam / back corner where
    // a vertical ray falls more than 6 cm below the crown (a visible cavity).
    let deep = 0;
    for (let x = seamX - 0.06; x <= seamX + 0.06; x += 0.0025) {
      for (let z = zBack - 0.06; z <= zBack + 0.08; z += 0.0025) {
        const y = topAll(x, z);
        if (y != null && y < crown - 0.06) deep += 0.0025 * 0.0025;
      }
    }
    out.seatJoints.push({
      gapMid: gapAt(L.deckTop + 0.09, zMid),
      gapTopEdge: gapAt(crown - 0.03, zMid),
      gapFront: gapAt(L.deckTop + 0.09, zFront - 0.03),
      gapBack: gapAt(L.deckTop + 0.09, zBack + 0.02),
      gapBackTop: gapAt(topOf(a, L.cushions[i].x, zBack + 0.03) - 0.03, zBack + 0.03),
      seeThroughToDeck: low < L.deckTop + 0.01,
      // Top surface 8 mm from the slot line on each side vs the crown.
      grooveDepth: mm(crown - Math.min(topOf(a, seamX - 0.008, zMid) ?? L.deckTop, topOf(b, seamX + 0.008, zMid) ?? L.deckTop)),
      grooveWidth1cm: mm(w1),
      grooveWidth2cm: mm(w2),
      deepOpeningCm2: Math.round(deep * 1e4 * 10) / 10,
    });
  }
  for (let i = 0; i + 1 < backs.length; i++) {
    const a = backs[i];
    const b = backs[i + 1];
    const seamX = (L.cushions[i].x + L.cushions[i].w / 2 + L.cushions[i + 1].x - L.cushions[i + 1].w / 2) / 2;
    const row = {};
    for (const dy of [0.05, 0.15, 0.3]) {
      const y = L.seatTop + dy;
      const centre = hit(a, [L.cushions[i].x, y, 5], [0, 0, -1])?.z;
      if (centre == null) continue;
      // Front surface just inside each cushion, 6 mm from the slot line.
      const za = hit(a, [seamX - 0.006, y, 5], [0, 0, -1])?.z;
      const zb = hit(b, [seamX + 0.006, y, 5], [0, 0, -1])?.z;
      const atSeam = Math.min(za ?? L.frameFront, zb ?? L.frameFront);
      row[`trench${Math.round(dy * 100)}cm`] = mm(centre - atSeam);
      row[`gapFront${Math.round(dy * 100)}cm`] = mm(leftOf(b, y, centre - 0.02) - rightOf(a, y, centre - 0.02));
      row[`gapBody${Math.round(dy * 100)}cm`] = mm(leftOf(b, y, centre - 0.06) - rightOf(a, y, centre - 0.06));
    }
    out.backJoints.push(row);
  }
  seats.forEach((s, i) => {
    const k = L.cushions[i];
    const bk = backs[i];
    const row = {};
    for (const [name, x] of [['centre', k.x], ['nearSeam', k.x + k.w / 2 - 0.03]]) {
      const y = L.deckTop + 0.09;
      const seatRear = hit(s, [x, y, -5], [0, 0, 1])?.z;
      const backFront = hit(bk, [x, y, 5], [0, 0, -1])?.z;
      row[`${name}Gap`] = mm(seatRear - backFront);
      // Contact line: the seat's rear top vs the back cushion face above it.
      // Air under the face = the face reaches over the seat *and* is lifted
      // off it: for each z over the seat, the gap between the seat top and the
      // lowest part of the back cushion above it (closed pocket if > 5 mm while
      // the face continues further forward higher up).
      const topBack = hit(s, [x, 5, L.seatBackZ + 0.004], [0, -1, 0])?.y;
      const faceZ = (dy) => hit(bk, [x, topBack + dy, 5], [0, 0, -1])?.z;
      row[`${name}FaceOverSeatAt1cm`] = mm(faceZ(0.01) - (L.seatBackZ + 0.002));
      row[`${name}FaceOverSeatAt5cm`] = mm(faceZ(0.05) - (L.seatBackZ + 0.002));
    }
    // Intersection check: every back-cushion vertex that lies over the seat
    // must stay above the seat surface (minimum clearance, mm; < 0 = intersects).
    const pos = bk.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let clear = Infinity;
    for (let n = 0; n < pos.count; n++) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(bk.matrixWorld);
      if (pv.z <= L.seatBackZ + 0.0025 || Math.abs(pv.x - k.x) > k.w / 2 - 0.004) continue;
      const ys = hit(s, [pv.x, 5, pv.z], [0, -1, 0])?.y;
      if (ys != null && pv.y < ys + 0.05) clear = Math.min(clear, pv.y - ys);
    }
    row.backOverSeatMinClearance = clear === Infinity ? null : mm(clear);
    {
    }
    out.seatToBack.push(row);
  });
  if (arms.length && seats.length) {
    const left = arms.find((a) => a.position.x < 0);
    const s = seats[0];
    const y = L.deckTop + 0.09;
    out.seatToArm.push({ gapMid: mm(leftOf(s, y, zMid) - rightOf(left, y, zMid)) });
  }
  return out;
}

export function buildFormaOne(v, L, mat) {
  buildDeck(v, L, mat);
  buildArm(v, L, mat, -1);
  buildArm(v, L, mat, 1);
  buildBackFrame(v, L, mat);
  for (const k of L.cushions) buildSeat(v, L, mat, k);
  for (const k of L.cushions) buildBackCushion(v, L, mat, k);
}
