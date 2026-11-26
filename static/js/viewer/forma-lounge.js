// Forma Lounge - approved design "Forma Lounge - 03" (18.11.2026).
//
// Construction (real sizes in metres, nothing is scaled from another model):
//   - ONE continuous upholstered shell: the arms run back and turn into the
//     outer back without a joint. It is built as a sweep of a soft cross-
//     section along a U-shaped path (left arm front -> back -> right arm
//     front); the section changes smoothly along the path (wide round arms,
//     a slightly higher, reclined back) and the arm fronts are closed by
//     rounded end caps (the section revolved around its crest line);
//   - a rounded base under the seats between the arms (soft rim at the front,
//     set 3 cm behind the arm fronts, tucked into the arms at the sides);
//   - deep, softly domed seat cushions (2 for the 2-seat, 3 for the 3-seat);
//   - wide back cushions with rounded corners, reclined, standing on the base
//     inside the shell and leaning on its inner back face;
//   - hidden supports: a low recessed plinth (or block legs) under the flat
//     part of the bottom, so the sofa really stands on the floor.
//
// Fabric panels follow a real upholstery construction: an outer panel (outer
// arms and back), an inner panel (inner arms and back) joined along the crest
// by a fine sewn seam, and a front panel on each arm end. UVs are in metres
// on every panel, so the fabric has the same scale as on the cushions.
//
// The soft parts use the same contact-aware shaping as Forma One / Slim
// (shaping.js): each cushion is pressed against what it touches - the shell
// surface itself (exact, from the same section function), its neighbour, the
// seat - so the parts meet along narrow seams without gaps or intersections.
import * as THREE from 'three';
import { upholsteredBlock, piping, edgeSeam, reshape, smoothNormals } from './geometry.js';
import { smooth01, pressMax, pressMin, roundPlanCorner } from './shaping.js';
// Cushion refinements shared with Forma One only (reference "01" cushions).
import { roundCornerSmooth, backEdgeFill } from './forma-one.js';

const SEAM_R = 0.0019; // v12 (was 2.2 mm) // fine seam cord on the cushions (about 4.5 mm across)
const S45 = Math.SQRT1_2;
const INSET = 0.002; // each cushion sits 2 mm inside its slot
const SEAT_R = 0.026; // edge roll of the seat cushions
const SEAT_CROWN = 0.042;
const SEAT_FRONT_R_ARM = 0.06;
const SEAT_FRONT_R_SEAM = 0.025;
const BACK_R = 0.026;
const BACK_CORNER = 0.1; // back cushions: top corners rounded (seen from the front)
const BACK_FILL = 0.07; // back cushions: front fullness at the middle

// ---------- layout ----------
export function layoutFormaLounge(c) {
  const W = c.widthCm / 100;
  const D = c.depthCm / 100;
  const legH = c.legHeightCm / 100;
  const top = legH + c.bodyHeightCm / 100; // highest point of the back
  const seats = c.seats || 2;
  const armHalf = 0.135; // arms 27 cm wide at the base
  const backHalf = 0.12; // back 24 cm thick at the base
  const L = {
    model: 'straight', style: 'forma-lounge', product: 'forma-lounge', seats,
    widthM: W, depthM: D, legHeightM: legH, floorToBase: legH, backTop: top,
    y0: legH,
    // Low, deep seat between high arms (reference 03: the arm fronts rise
    // about 24 cm above the seat; the base rim shows ~11 cm under the seats).
    deckTop: legH + 0.14,
    cushionH: 0.17,
  };
  L.baseTop = L.deckTop;
  L.shell = {
    armHalf, backHalf,
    xA: W / 2 - armHalf, // arm path line
    zB: -D / 2 + backHalf, // back path line
    rc: 0.33, // plan radius of the path at the back corners
    zF: D / 2 - armHalf, // arm ends (centres of the end caps)
    hArmFront: top - 0.08, hArmBack: top - 0.035, hBack: top,
    leanArm: 0.06, leanBack: 0.15,
    rb: 0.05, // bottom roll
  };
  L.arm = 2 * armHalf;
  L.armW = L.arm;
  L.armTop = L.shell.hArmFront;
  L.xIn = W / 2 - 2 * armHalf; // inner arm face at the base
  L.innerWidth = 2 * L.xIn;
  L.zWall = -D / 2 + 2 * backHalf; // inner back face at the base
  L.seatTop = L.deckTop + L.cushionH + SEAT_CROWN;
  L.seatBackZ = L.zWall + 0.16; // back cushions are 16 cm deep at the seat
  L.baseFront = D / 2 - 0.02;
  L.seatFrontZ = L.baseFront - 0.03; // the soft base rim shows under the seat fronts
  L.backCushionTop = top - 0.045;
  const gap = 0.002;
  const slot = (L.innerWidth - gap * (seats - 1)) / seats;
  L.cushions = [];
  for (let i = 0; i < seats; i++) {
    L.cushions.push({ i, x: -L.xIn + slot / 2 + i * (slot + gap), w: slot, armLeft: i === 0, armRight: i === seats - 1 });
  }
  L.bounds = { minX: -W / 2 - 0.01, maxX: W / 2 + 0.01, minZ: -D / 2 - 0.01, maxZ: D / 2 + 0.01, top };
  // Supports stay under the flat part of the bottom, well inside the rolls:
  // front pair under the centres of the arm-end caps, back pair 20 cm in from
  // the round back corners. (Block legs move a further 2 cm inwards.)
  const fx = W / 2 - armHalf + 0.02;
  const fz = D / 2 - armHalf + 0.02;
  const bx = W / 2 - 0.18;
  const bz = D / 2 - 0.18;
  L.legPoints = [[-bx, -bz], [bx, -bz], [-fx, fz], [fx, fz], [0, fz], [0, -(D / 2 - 0.12)]];
  L.sledXs = [-(W / 2 - armHalf), W / 2 - armHalf];
  L.sledDepth = D - 0.3;
  // The plinth stays inside the flat bottom, also at the round back corners.
  L.plinths = [{ x: 0, z: 0, w: W - 0.44, d: D - 0.4 }];
  return L;
}

// ---------- the shell: path, section, contact ----------
function makeShell(L) {
  const sh = L.shell;
  const { xA, zB, rc, zF } = sh;
  const L1 = zF - (zB + rc); // straight part of an arm
  const Lc = (rc * Math.PI) / 2;
  const Lb = 2 * (xA - rc);
  const s1 = L1;
  const s2 = s1 + Lc;
  const s3 = s2 + Lb;
  const s4 = s3 + Lc;
  const total = s4 + L1;

  /** Point of the U path at arc length s (from the left arm front). */
  function at(s) {
    if (s <= s1) return { x: -xA, z: zF - s, nx: -1, nz: 0, tx: 0, tz: -1, k: 0, wB: 0 };
    if (s <= s2) {
      const th = Math.PI + (s - s1) / rc;
      const c = Math.cos(th);
      const n = Math.sin(th);
      return { x: -xA + rc + rc * c, z: zB + rc + rc * n, nx: c, nz: n, tx: -n, tz: c, k: 1 / rc, wB: smooth01((s - s1) / Lc) };
    }
    if (s <= s3) return { x: -xA + rc + (s - s2), z: zB, nx: 0, nz: -1, tx: 1, tz: 0, k: 0, wB: 1 };
    if (s <= s4) {
      const th = 1.5 * Math.PI + (s - s3) / rc;
      const c = Math.cos(th);
      const n = Math.sin(th);
      return { x: xA - rc + rc * c, z: zB + rc + rc * n, nx: c, nz: n, tx: -n, tz: c, k: 1 / rc, wB: 1 - smooth01((s - s3) / Lc) };
    }
    return { x: xA, z: zB + rc + (s - s4), nx: 1, nz: 0, tx: 0, tz: 1, k: 0, wB: 0 };
  }

  // Crest height along the path: the arm tops rise gently towards the back
  // and run into the slightly higher back (C1-continuous at the corner).
  const dArm = L1 + Lc / 2;
  const slopeA = (1.4 * (sh.hArmBack - sh.hArmFront)) / dArm;
  const E = Math.min((2 * (sh.hBack - sh.hArmBack)) / slopeA, Lc / 2 + Lb / 2);
  function crest(s) {
    const d = Math.min(s, total - s);
    if (d <= dArm) return sh.hArmFront + (sh.hArmBack - sh.hArmFront) * (d / dArm) ** 1.4;
    const e = Math.min(d - dArm, E) / E;
    return sh.hArmBack + (sh.hBack - sh.hArmBack) * (1 - (1 - e) ** 2);
  }

  function params(s) {
    const p = at(Math.max(0, Math.min(total, s)));
    const w = p.wB;
    const mix = (a, b) => a + (b - a) * w;
    return {
      wo: mix(sh.armHalf, sh.backHalf), wi0: mix(sh.armHalf, sh.backHalf),
      lam: mix(sh.leanArm, sh.leanBack), Ro: mix(0.11, 0.1), Ri: mix(0.1, 0.07), rb: sh.rb,
      H: crest(s),
    };
  }

  /** Nearest path location of a plan point: station s, lateral offset l (outward +). */
  function project(x, z) {
    const sx = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    // right-half pieces (mirrored for x < 0)
    let best = null;
    const consider = (d2, s, l, cap) => { if (!best || d2 < best.d2) best = { d2, s, l, cap }; };
    // arm line x = xA, z in [zB + rc, zF]
    const zc = Math.max(zB + rc, Math.min(zF, z));
    consider((ax - xA) ** 2 + (z - zc) ** 2, s4 + (zc - (zB + rc)), ax - xA, z > zF);
    // corner arc centre (xA - rc, zB + rc), angles 1.5pi..2pi
    {
      const cx = xA - rc;
      const cz = zB + rc;
      let th = Math.atan2(z - cz, ax - cx);
      if (th < 0) th += 2 * Math.PI;
      th = Math.max(1.5 * Math.PI, Math.min(2 * Math.PI, th < Math.PI / 2 ? th + 2 * Math.PI : th));
      const px = cx + rc * Math.cos(th);
      const pz = cz + rc * Math.sin(th);
      const r = Math.hypot(ax - cx, z - cz);
      consider((ax - px) ** 2 + (z - pz) ** 2, s3 + (th - 1.5 * Math.PI) * rc, r - rc, false);
    }
    // back line z = zB, x in [0, xA - rc]
    {
      const xc = Math.min(xA - rc, ax);
      consider((ax - xc) ** 2 + (z - zB) ** 2, s2 + Lb / 2 + xc, zB - z, false);
    }
    if (sx < 0) best.s = total - best.s;
    return best;
  }

  return { at, crest, params, project, total, sh, y0: L.y0, yDeck: L.deckTop };
}

/**
 * Rounded section of the shell at one station, in (l, y): l = lateral offset
 * from the path (outward +). Corners: outer bottom roll, outer top roll,
 * inner top roll (the inner face leans outward / back by `lam`), an unrounded
 * kink below the base top (hidden in the base) and a small inner bottom roll.
 */
export function sectionGeom(p, y0, yDeck) {
  const V = [
    { l: p.wo, y: y0, r: p.rb },
    { l: p.wo, y: p.H, r: p.Ro },
    { l: -p.wi0 + p.lam * (p.H - yDeck), y: p.H, r: p.Ri },
    { l: -p.wi0, y: yDeck, r: 0 },
    { l: -p.wi0, y: y0, r: p.rb },
  ];
  const n = V.length;
  for (let i = 0; i < n; i++) {
    const v = V[i];
    const a = V[(i + n - 1) % n];
    const b = V[(i + 1) % n];
    const l1 = Math.hypot(a.l - v.l, a.y - v.y);
    const l2 = Math.hypot(b.l - v.l, b.y - v.y);
    v.d1 = [(a.l - v.l) / l1, (a.y - v.y) / l1];
    v.d2 = [(b.l - v.l) / l2, (b.y - v.y) / l2];
    v.len2 = l2; // edge to the next vertex
    v.alpha = Math.acos(Math.max(-1, Math.min(1, v.d1[0] * v.d2[0] + v.d1[1] * v.d2[1])));
    v.t = v.r > 0 ? v.r / Math.tan(v.alpha / 2) : 0;
    v.fac = 1;
  }
  for (let i = 0; i < n; i++) {
    const a = V[i];
    const b = V[(i + 1) % n];
    const need = a.t + b.t;
    if (need > 0.98 * a.len2) {
      const k = (0.98 * a.len2) / need;
      a.fac = Math.min(a.fac, k);
      b.fac = Math.min(b.fac, k);
    }
  }
  for (const v of V) {
    v.t *= v.fac;
    v.rr = v.t * Math.tan(v.alpha / 2);
    v.T1 = [v.l + v.d1[0] * v.t, v.y + v.d1[1] * v.t];
    v.T2 = [v.l + v.d2[0] * v.t, v.y + v.d2[1] * v.t];
    const bx = v.d1[0] + v.d2[0];
    const by = v.d1[1] + v.d2[1];
    const bl = Math.hypot(bx, by) || 1;
    const dist = v.rr / Math.sin(v.alpha / 2);
    v.C = [v.l + (bx / bl) * dist, v.y + (by / bl) * dist];
  }
  // Crest seam S: middle of the flat top between the two top rolls.
  const S = [(V[1].T2[0] + V[2].T1[0]) / 2, p.H];
  // Bottom split B (under the sofa), right below S.
  const B = [Math.max(V[4].T2[0], Math.min(V[0].T1[0], S[0])), y0];
  const line = (a, b, w = 1) => ({ kind: 'line', a, b, w, len: Math.hypot(b[0] - a[0], b[1] - a[1]) });
  const arc = (v, from, to, w = 1.5) => {
    const a0 = Math.atan2(from[1] - v.C[1], from[0] - v.C[0]);
    let a1 = Math.atan2(to[1] - v.C[1], to[0] - v.C[0]);
    let d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    a1 = a0 + d;
    return { kind: 'arc', C: v.C, r: v.rr, a0, a1, w, len: Math.abs(d) * v.rr };
  };
  const outer = [
    line(S, V[1].T2), arc(V[1], V[1].T2, V[1].T1), line(V[1].T1, V[0].T2),
    arc(V[0], V[0].T2, V[0].T1), line(V[0].T1, B, 0.25),
  ];
  const inner = [
    line(S, V[2].T1), arc(V[2], V[2].T1, V[2].T2), line(V[2].T2, V[3].T1),
    line(V[3].T2, V[4].T1, 0.3), arc(V[4], V[4].T1, V[4].T2, 0.4), line(V[4].T2, B, 0.25),
  ];
  return { V, S, B, outer, inner };
}

function piecePoint(pc, f) {
  if (pc.kind === 'line') return [pc.a[0] + (pc.b[0] - pc.a[0]) * f, pc.a[1] + (pc.b[1] - pc.a[1]) * f];
  const a = pc.a0 + (pc.a1 - pc.a0) * f;
  return [pc.C[0] + pc.r * Math.cos(a), pc.C[1] + pc.r * Math.sin(a)];
}

/** N+1 points along a chain (weighted arc-length spacing) with their true arc length v. */
export function sampleChain(chain, N) {
  const wl = chain.map((pc) => pc.len * pc.w);
  const totalW = wl.reduce((a, b) => a + b, 0);
  const out = [];
  let piece = 0;
  let acc = 0; // weighted length before `piece`
  let accLen = 0; // true length before `piece`
  for (let k = 0; k <= N; k++) {
    const target = (k / N) * totalW;
    while (piece < chain.length - 1 && acc + wl[piece] < target - 1e-12) {
      acc += wl[piece];
      accLen += chain[piece].len;
      piece++;
    }
    const f = wl[piece] > 0 ? Math.min(1, Math.max(0, (target - acc) / wl[piece])) : 0;
    const [l, y] = piecePoint(chain[piece], f);
    out.push({ l, y, v: accLen + f * chain[piece].len });
  }
  return out;
}

/** Inner boundary l at height y of a section (inner face + inner top roll). */
export function innerL(g, p, yDeck, y) {
  const v = g.V[2];
  if (y <= yDeck) return -p.wi0;
  if (y <= v.T2[1]) return -p.wi0 + p.lam * (y - yDeck);
  const dy = Math.min(v.rr, y - v.C[1]);
  return v.C[0] - Math.sqrt(Math.max(0, v.rr * v.rr - dy * dy));
}
/** Outer boundary l at height y (outer side between the rolls; rolls above / below). */
export function outerL(g, y) {
  const top = g.V[1];
  const bot = g.V[0];
  if (y >= top.T1[1]) { const dy = Math.min(top.rr, y - top.C[1]); return top.C[0] + Math.sqrt(Math.max(0, top.rr ** 2 - dy * dy)); }
  if (y <= bot.T2[1]) { const dy = Math.min(bot.rr, bot.C[1] - y); return bot.C[0] + Math.sqrt(Math.max(0, bot.rr ** 2 - dy * dy)); }
  return top.l;
}

/**
 * Contact with the shell for a soft part: if the world point (x, y, z) comes
 * closer than `gap` to the shell's inner surface, it is pressed back along
 * the surface normal (soft clamp). Returns the new [x, z].
 */
function pressOnShell(shell, x, y, z, gap = 0.002, soft = 0.003) {
  const pr = shell.project(x, z);
  const p = shell.params(pr.s);
  const g = sectionGeom(p, shell.y0, shell.yDeck);
  const P = shell.at(pr.s);
  if (!pr.cap) {
    const lim = innerL(g, p, shell.yDeck, y) - gap;
    if (pr.l < lim - 3 * soft) return [x, z];
    const l = pressMax(pr.l, lim, soft);
    return [x + (l - pr.l) * P.nx, z + (l - pr.l) * P.nz];
  }
  // End cap: radial distance from the cap axis, limit blended outer -> inner.
  const lS = g.S[0];
  const ax = P.x + lS * P.nx;
  const az = P.z + lS * P.nz;
  const dx = x - ax;
  const dz = z - az;
  const r = Math.hypot(dx, dz) || 1e-9;
  const cosPhi = (dx * P.nx + dz * P.nz) / r;
  const beta = (1 - cosPhi) / 2;
  const rLim = (1 - beta) * (outerL(g, y) - lS) + beta * (lS - innerL(g, p, shell.yDeck, y)) + gap;
  if (r > rLim + 3 * soft) return [x, z];
  const rr = pressMin(r, rLim, soft);
  return [ax + (dx / r) * rr, az + (dz / r) * rr];
}

function buildShell(v, L, mat) {
  const shell = makeShell(L);
  L.shellFn = shell;
  const { y0, yDeck } = shell;
  const N = 96; // rows per chain (crest seam -> bottom)
  const M = 44; // columns per end cap
  // Stations: uniform along the outer side (denser on the inner side at corners).
  const stations = [];
  {
    const steps = 2000;
    const ds = shell.total / steps;
    let acc = 0;
    const cum = [0];
    for (let i = 1; i <= steps; i++) {
      const p = shell.at((i - 0.5) * ds);
      acc += ds * (1 + p.k * shell.sh.armHalf);
      cum.push(acc);
    }
    const J = Math.round(acc / 0.013);
    for (let j = 0; j <= J; j++) {
      const target = (j / J) * acc;
      let i = 1;
      while (i < steps && cum[i] < target) i++;
      const f = (target - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      stations.push((i - 1 + f) * ds);
    }
  }
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const seamDepth = 0.0007;
  const seamW = 0.006;
  const groove = (d) => (d < seamW ? seamDepth * (1 - d / seamW) ** 2 : 0);
  const shade = (d) => (d < seamW ? 1 - 0.08 * (1 - d / seamW) : 1);
  const bulge = (l, y, p, g) => {
    // Padding of the outer panel: a few mm fuller in the middle of its height.
    const t = (y - y0) / (p.H - y0);
    return 0.007 * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 1.5 * smooth01((l - (p.wo - p.Ro)) / p.Ro);
  };
  const aoOuter = (y) => 1 - 0.22 * (1 - smooth01((y - y0) / 0.07));
  const aoInner = (y, wB) => {
    if (y < yDeck) return 0.55;
    let a = 1 - 0.42 * (1 - smooth01((y - (L.seatTop - 0.06)) / 0.22));
    a *= 1 - 0.15 * wB * (1 - smooth01((y - L.backCushionTop + 0.05) / 0.1)); // behind the back cushions
    return a;
  };

  // Per-station sections.
  const cols = stations.map((s) => {
    const p = shell.params(s);
    const g = sectionGeom(p, y0, yDeck);
    return { s, p, g, P: shell.at(s), out: sampleChain(g.outer, N), inn: sampleChain(g.inner, N) };
  });
  // u along the outer side and along the inner face (metres of fabric).
  let uo = 0;
  let ui = 0;
  cols.forEach((c, j) => {
    if (j > 0) {
      const ds = c.s - cols[j - 1].s;
      const k = (c.P.k + cols[j - 1].P.k) / 2;
      uo += ds * (1 + k * (c.p.wo + cols[j - 1].p.wo) / 2);
      ui += ds * (1 - k * (c.p.wi0 + cols[j - 1].p.wi0) / 2);
    }
    c.uo = uo;
    c.ui = ui;
  });
  const uiTotal = ui;

  const grids = [];
  const addGrid = (nCols, nRows, vertexAt, expect) => {
    const base = positions.length / 3;
    for (let j = 0; j < nCols; j++) for (let k = 0; k < nRows; k++) {
      const { x, y, z, u, vv, ao } = vertexAt(j, k);
      positions.push(x, y, z);
      uvs.push(u, vv);
      colors.push(ao, ao, ao);
    }
    grids.push({ base, nCols, nRows, expect });
  };
  // Outer panel.
  addGrid(cols.length, N + 1, (j, k) => {
    const c = cols[j];
    const q = c.out[k];
    const l = q.l + bulge(q.l, q.y, c.p, c.g);
    const y = q.y - groove(q.v);
    return { x: c.P.x + l * c.P.nx, y, z: c.P.z + l * c.P.nz, u: c.uo, vv: q.v, ao: aoOuter(q.y) * shade(q.v) };
  }, (j) => [cols[j].P.nx, 0, cols[j].P.nz]);
  // Inner panel (crest seam -> inner face -> under the base).
  const frontSeam = (j) => Math.min(cols[j].ui, uiTotal - cols[j].ui);
  addGrid(cols.length, N + 1, (j, k) => {
    const c = cols[j];
    const q = c.inn[k];
    const dF = frontSeam(j);
    const push = groove(dF) * smooth01((q.y - yDeck) / 0.02);
    const l = q.l + push;
    const y = q.y - groove(q.v);
    return { x: c.P.x + l * c.P.nx, y, z: c.P.z + l * c.P.nz, u: c.ui, vv: q.v, ao: aoInner(q.y, c.P.wB) * shade(q.v) * shade(dF) };
  }, (j) => [-cols[j].P.nx, 0, -cols[j].P.nz]);
  // End caps: the end section revolved around its crest line, from the outer
  // side (phi = 0) over the front (phi = pi/2) to the inner side (phi = pi).
  for (const end of [0, cols.length - 1]) {
    const c = cols[end];
    const lS = c.g.S[0];
    const fwd = end === 0 ? [-c.P.tx, -c.P.tz] : [c.P.tx, c.P.tz];
    const axX = c.P.x + lS * c.P.nx;
    const axZ = c.P.z + lS * c.P.nz;
    const capCols = [];
    for (let m = 0; m <= M; m++) {
      const phi = (m / M) * Math.PI;
      const beta = (1 - Math.cos(phi)) / 2;
      const dir = [c.P.nx * Math.cos(phi) + fwd[0] * Math.sin(phi), c.P.nz * Math.cos(phi) + fwd[1] * Math.sin(phi)];
      const pts = [];
      let vAcc = 0;
      for (let k = 0; k <= N; k++) {
        const o = c.out[k];
        const i = c.inn[k];
        const ro = o.l + bulge(o.l, o.y, c.p, c.g) - lS;
        const ri = lS - i.l;
        const r = (1 - beta) * ro + beta * ri;
        const y = (1 - beta) * o.y + beta * i.y;
        if (k > 0) vAcc += Math.hypot(r - pts[k - 1].r, y - pts[k - 1].y);
        pts.push({ r, y, v: vAcc, vy: o.v * (1 - beta) + i.v * beta, ao: (1 - beta) * aoOuter(o.y) + beta * aoInner(i.y, 0) });
      }
      capCols.push({ phi, dir, pts });
    }
    addGrid(M + 1, N + 1, (m, k) => {
      const cc = capCols[m];
      const q = cc.pts[k];
      const dF = q.r * (Math.PI - cc.phi); // arc distance to the front-panel seam
      const r = q.r - groove(dF) * smooth01((q.y - yDeck) / 0.02);
      const u = end === 0 ? -q.r * cc.phi : c.uo + q.r * cc.phi;
      return {
        x: axX + r * cc.dir[0], y: q.y - groove(q.vy), z: axZ + r * cc.dir[1],
        u, vv: q.vy, ao: q.ao * shade(q.vy) * shade(dF),
      };
    }, (m) => [capCols[m].dir[0], 0, capCols[m].dir[1]]);
  }
  // Indices with the winding that faces outwards (checked on a side quad).
  const P3 = (i) => new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  for (const gr of grids) {
    const id = (j, k) => gr.base + j * gr.nRows + k;
    const jm = Math.floor(gr.nCols / 2);
    const km = Math.floor(gr.nRows * 0.35);
    const a = P3(id(jm, km));
    const nrm = new THREE.Vector3().crossVectors(P3(id(jm + 1, km)).sub(a), P3(id(jm, km + 1)).sub(a));
    const e = gr.expect(jm);
    const flip = nrm.x * e[0] + nrm.y * e[1] + nrm.z * e[2] < 0;
    for (let j = 0; j < gr.nCols - 1; j++) for (let k = 0; k < gr.nRows - 1; k++) {
      const a0 = id(j, k);
      const b0 = id(j + 1, k);
      const c0 = id(j + 1, k + 1);
      const d0 = id(j, k + 1);
      if (flip) indices.push(a0, c0, b0, a0, d0, c0);
      else indices.push(a0, b0, c0, a0, c0, d0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  smoothNormals(geo);
  geo.computeBoundingSphere();
  v.addPart(v.body, geo, mat, 0, 0, 0).userData.formaPart = 'shell';
  return shell;
}

// ---------- base under the seats ----------
function buildBase(v, L, mat) {
  // The base runs on into the arms (up to 15 cm from the sides): its front
  // enters the rounded arm fronts, so the lower front reads as one body
  // instead of a separate block between the arms.
  const w = 2 * (L.widthM / 2 - 0.15);
  const h = L.deckTop - L.y0;
  const zBack = L.zWall - 0.02;
  const d = L.baseFront - zBack;
  const R = 0.055;
  const geo = upholsteredBlock(w, h, d, {
    radius: R, uv: { wrap: 'x' }, flatSegments: 24, seamPullFront: 0.002, seamPullWidth: 0.02, mottle: 0.02,
    ao: (p, n) => (n.y > 0.7 ? 0.5 : 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05)) - 0.25 * smooth01((p.y - h / 2 + 0.04) / 0.04)),
  });
  reshape(geo, (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, 0.06);
    roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, 0.06);
  });
  v.addPart(v.body, geo, mat, 0, L.y0 + h / 2, (L.baseFront + zBack) / 2).userData.formaPart = 'base';
}

// ---------- seat cushions ----------
function seatDims(L, k) {
  const h = L.cushionH;
  const zBack = L.seatBackZ + 0.002;
  const d = L.seatFrontZ - zBack;
  const w = k.w - 2 * INSET;
  return { h, zBack, d, w, r: SEAT_R, cx: k.x, cy: L.deckTop + h / 2 + 0.001, cz: zBack + d / 2 };
}

function seatShape(L, shell, k) {
  const { h, zBack, d, w, r, cx, cy, cz } = seatDims(L, k);
  const xMin = k.x - k.w / 2;
  const xMax = k.x + k.w / 2;
  const lean = L.shell.leanArm;
  return (p, rest) => {
    roundCornerSmooth(p, rest, -w / 2, d / 2, -1, 1, k.armLeft ? SEAT_FRONT_R_ARM : SEAT_FRONT_R_SEAM);
    roundCornerSmooth(p, rest, w / 2, d / 2, 1, 1, k.armRight ? SEAT_FRONT_R_ARM : SEAT_FRONT_R_SEAM);
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, rest.y / (h / 2)));
    const Z = Math.max(-1, Math.min(1, rest.z / (d / 2)));
    const belly = 1 - Y * Y;
    const wf = smooth01((rest.z - (d / 2 - r)) / r);
    const ws = smooth01((Math.abs(rest.x) - (w / 2 - r)) / r);
    // Filled front boxing and a hint of fullness on the sides.
    p.z += 0.03 * belly * (1 - X ** 6) * wf;
    // ...and extra at the back corners, so neighbours meet there squarely.
    const wbk = 1 - smooth01((rest.z + d / 2) / 0.05);
    p.x += Math.sign(rest.x) * (0.004 * belly * (Z > 0 ? 1 - Z ** 6 : 1) + 0.008 * wbk * (1 - Y ** 4)) * ws;
    // Next to an arm the side follows the arm's leaning inner face (it fills
    // the space instead of leaving a wedge), then rests against it.
    const armSide = (k.armLeft && rest.x < 0) || (k.armRight && rest.x > 0);
    if (armSide) p.x += Math.sign(rest.x) * lean * Math.max(0, p.y + h / 2) * ws;
    // Crown: softly domed, flat across, rolls down a little at seams / edges.
    const wT = smooth01((rest.y - (h / 2 - r - 0.05)) / (r + 0.05));
    const fx = 1 - (armSide ? 0.5 : 0.25) * X ** 4; // stays full at a seam
    const fz = 1 - 0.5 * Math.abs(Z) ** 3;
    p.y += SEAT_CROWN * (1 + 0.05 * Math.sin(k.i * 2.3 + 0.5)) * fx * fz * wT;
    p.y -= 0.006 * (1 - Z) * wT; // seat pitch
    let x = p.x + cx;
    let z = pressMin(p.z + cz, zBack, 0.003);
    if (!k.armLeft) x = pressMin(x, xMin, 0.003);
    if (!k.armRight) x = pressMax(x, xMax, 0.003);
    if (armSide || Math.abs(x) > L.xIn - 0.08) [x, z] = pressOnShell(shell, x, p.y + cy, z, 0.0015, 0.003);
    p.x = x - cx;
    p.z = z - cz;
  };
}

function seatTopAt(L, k, x, z) {
  const { h, zBack, d, w, r, cx, cy, cz } = seatDims(L, k);
  const rx = Math.min(w / 2, Math.abs(x - cx));
  const X = rx / (w / 2);
  const Z = Math.max(-1, Math.min(1, (z - cz) / (d / 2)));
  const armSide = (k.armLeft && x < cx) || (k.armRight && x > cx);
  let y = cy + h / 2 + SEAT_CROWN * (1 + 0.05 * Math.sin(k.i * 2.3 + 0.5)) * (1 - (armSide ? 0.5 : 0.25) * X ** 4) * (1 - 0.5 * Math.abs(Z) ** 3) - 0.006 * (1 - Z);
  const roll = (dist) => (dist >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - dist) ** 2)));
  y -= Math.max(roll(z - zBack), roll(w / 2 - rx));
  return y;
}

function seatBackTop(L) {
  return L.deckTop + 0.001 + L.cushionH + SEAT_CROWN * 0.5 - 0.012;
}

function buildSeat(v, L, shell, mat, k) {
  const { h, d, w, r, cx, cy, cz } = seatDims(L, k);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: 0.014, radiusBottomPlan: 0.018, uv: { wrap: 'y' },
    flatSegments: 34, seamPullTop: 0.004, seamPullWidth: 0.022,
    unevenness: 0.0012, seed: 21 + k.i * 11.3, mottle: 0.03,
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
  const shape = seatShape(L, shell, k);
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, cz).userData, { formaPart: 'seat', index: k.i });
  const seam = edgeSeam(w, h, d, r, 1, SEAM_R);
  reshape(seam, shape);
  v.addPart(v.body, seam, mat, cx, cy, cz).userData.formaPart = 'welt';
}

// ---------- back cushions ----------
function buildBackCushion(v, L, shell, mat, k) {
  const y0 = L.deckTop + 0.003;
  // (Reference "01", 19.11.2026: the cushion stands 1.5 cm taller and a little
  // more upright, so its front panel with the welt reads as a soft rectangle.
  // The body itself and its shading are unchanged.)
  const H = L.backCushionTop + 0.015 - y0;
  const Tb = 0.2;
  // A little narrower than the seat next to an arm: the cushion stands free
  // of the arm's inner roll (as in the reference), then rests on the shell.
  const shrinkL = k.armLeft ? 0.012 : 0;
  const shrinkR = k.armRight ? 0.012 : 0;
  const w = k.w - 2 * INSET - shrinkL - shrinkR;
  const cx = k.x + (shrinkL - shrinkR) / 2;
  const r = BACK_R;
  const geo = upholsteredBlock(w, H, Tb, {
    radius: r, uv: { wrap: 'z' }, bulgeBack: 0.008,
    // No seam pull on the front panel: its corner kink became a notch at the
    // rounded top corners. The fine seam cord marks the panel edge instead.
    flatSegments: 30,
    unevenness: 0.0012, seed: 70 + k.i * 4.7, mottle: 0.03,
    ao: (p) => 1 - 0.3 * (1 - smooth01((p.y + H / 2) / 0.3)),
  });
  const cy = y0 + H / 2;
  const lean = 0.12;
  const frontAt = (y) => L.seatBackZ + 0.004 - lean * (y - L.seatTop);
  const backAt = (y) => L.zWall + 0.003 - L.shell.leanBack * Math.max(0, y - L.deckTop);
  const xMin = cx - w / 2 - INSET;
  const xMax = cx + w / 2 + INSET;
  const yb = seatBackTop(L);
  const seatOf = (x) => L.cushions.reduce((best, c) => (Math.abs(x - c.x) < Math.abs(x - best.x) ? c : best), L.cushions[0]);
  const shape = (p, rest) => {
    // (Smooth corner map: the shared one left a crease along the diagonal.)
    roundCornerSmooth(p, rest, -w / 2, H / 2, -1, 1, BACK_CORNER, 'x', 'y');
    roundCornerSmooth(p, rest, w / 2, H / 2, 1, 1, BACK_CORNER, 'x', 'y');
    // The depth profile follows the *rounded* outline (actual height): a
    // rounded top corner gets the same profile as the cushion beside it at
    // that height, so the corner reads as one smooth curve (no lobe / crease).
    const y = p.y + cy;
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, p.y / (H / 2)));
    const t = (rest.z + Tb / 2) / Tb;
    const thin = 1 - 0.25 * smooth01((Y - 0.3) / 0.7) ** 2;
    let z = backAt(y) + Math.min(1, t) * (frontAt(y) - backAt(y)) * thin;
    // (No separate dome drop of the top: it did not follow the rounded top
    // corners and left a lobe there. The top rolls over through `thin` and
    // the block's own edge roll.)
    // Front belly, growing from the seat contact line upwards (no pocket);
    // it eases off towards the sides and the top, so the rounded top corners
    // stay smooth (no forward "ears").
    const wf = smooth01((rest.z - (Tb / 2 - r)) / r);
    const ramp = smooth01((y - (yb - 0.005)) / 0.15);
    const fill = 1 + 0.05 * Math.sin(rest.x * 6 + k.i * 1.7) * Math.sin(rest.y * 5 + 0.4);
    const armSide = (k.armLeft && rest.x < 0) || (k.armRight && rest.x > 0);
    // Next to a neighbour the belly stays full, so the two cushions meet
    // face to face (no V opening down to the seat seam). The belly follows
    // the *rounded* outline (actual x, y), so a rounded top corner is filled
    // like the rest of the front - no crease or "ear" at the corners.
    // (Reference "Forma Lounge - 01", 19.11.2026: the fullness now comes from
    // the distance to the rounded outline - calm front, clean rounded corners,
    // no "ears" or scallops; the fronts of neighbours stay full and meet.)
    z += BACK_FILL * backEdgeFill(p.x, p.y, w / 2, H / 2, BACK_CORNER, armSide ? 0.08 : 0.03, BACK_CORNER, armSide ? 0 : 0.82) * ramp * wf * fill;
    const pressed = pressMax(z, L.seatBackZ - 0.0005, 0.005);
    z = pressed + (z - pressed) * smooth01((y - (yb + 0.004)) / 0.05);
    // A little fuller towards a neighbour, then pressed against it - not in
    // the rounded top corner (there it would bend the arc into a scallop).
    const cw = smooth01((rest.y - (H / 2 - 1.3 * BACK_CORNER)) / BACK_CORNER);
    if (!armSide) p.x += Math.sign(rest.x) * 0.006 * smooth01((X - 0.8) / 0.2) * (1 - cw);
    let x = p.x + cx;
    if (!k.armLeft) x = pressMin(x, xMin, 0.003);
    if (!k.armRight) x = pressMax(x, xMax, 0.003);
    // Against the shell: inner back face, back corners, inner arm faces.
    [x, z] = pressOnShell(shell, x, p.y + cy, z, 0.002, 0.004);
    const over = z - L.seatBackZ;
    if (over > 0) {
      const yw = p.y + cy;
      const floor = seatTopAt(L, seatOf(x), x, z) + 0.0015;
      const target = Math.max(floor, floor + (yw - floor) * smooth01((yw - yb) / 0.09));
      p.y += (target - yw) * smooth01(over / 0.006);
    }
    p.x = x - cx;
    p.z = z;
  };
  reshape(geo, shape);
  Object.assign(v.addPart(v.body, geo, mat, cx, cy, 0).userData, { formaPart: 'back', index: k.i });
  const off = r - r * S45;
  const seam = piping(w / 2 - off, H / 2 - off, r * S45, 'x', 'y', 'z', Tb / 2 - off, SEAM_R);
  reshape(seam, shape);
  v.addPart(v.body, seam, mat, cx, cy, 0).userData.formaPart = 'welt';
}

export function buildFormaLounge(v, L, mat) {
  const shell = buildShell(v, L, mat);
  buildBase(v, L, mat);
  for (const k of L.cushions) buildSeat(v, L, shell, mat, k);
  for (const k of L.cushions) buildBackCushion(v, L, shell, mat, k);
}

// ---------- dev check (?devshot=1) ----------
/** Real joints after all deformations, in mm (negative = parts intersect). */
export function measureFormaLounge(v) {
  const L = v.layout;
  v.body.updateMatrixWorld(true);
  const seats = [];
  const backs = [];
  let shellMesh = null;
  v.body.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.formaPart === 'seat') seats[o.userData.index] = o;
    if (o.userData.formaPart === 'back') backs[o.userData.index] = o;
    if (o.userData.formaPart === 'shell') shellMesh = o;
  });
  const ray = new THREE.Raycaster();
  const hit = (mesh, o, d) => {
    ray.set(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize());
    return ray.intersectObject(mesh, false)[0]?.point ?? null;
  };
  const soft = () => [...seats, ...backs];
  const topAll = (x, z) => {
    ray.set(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0));
    return ray.intersectObjects(soft(), false)[0]?.point.y ?? L.deckTop;
  };
  const mm = (m) => (m == null || Number.isNaN(m) ? null : Math.round(m * 10000) / 10);
  const zMid = (L.seatBackZ + L.seatFrontZ) / 2;
  const yMid = L.deckTop + 0.09;
  const out = { seats: [], seatJoints: [], seatToArm: [], seatToBack: [], backJoints: [], shellClearance: {} };
  seats.forEach((s, i) => {
    const k = L.cushions[i];
    out.seats.push({
      crownAboveDeck: mm(hit(s, [k.x, 5, zMid], [0, -1, 0]).y - L.deckTop),
      bottomAboveDeck: mm(hit(s, [k.x, -5, zMid], [0, 1, 0]).y - L.deckTop),
    });
  });
  for (let i = 0; i + 1 < seats.length; i++) {
    const a = seats[i];
    const b = seats[i + 1];
    const ka = L.cushions[i];
    const seamX = ka.x + ka.w / 2 + 0.001;
    const crown = hit(a, [ka.x, 5, zMid], [0, -1, 0]).y;
    const gapAt = (y, z) => mm(hit(b, [-5, y, z], [1, 0, 0]).x - hit(a, [5, y, z], [-1, 0, 0]).x);
    // Openings deeper than 6 cm below the crown and wider than 6 mm (a seam
    // gap of a few mm is a normal joint; a V hole at the back corners is not).
    let deep = 0;
    const step = 0.002;
    for (let z = L.seatBackZ - 0.06; z <= L.seatBackZ + 0.08; z += 0.005) {
      let run = 0;
      for (let x = seamX - 0.06; x <= seamX + 0.06 + 1e-9; x += step) {
        const y = topAll(x, z);
        if (y < crown - 0.06) run += 1;
        else { if (run * step > 0.006) deep += run * step * 0.005; run = 0; }
      }
      if (run * step > 0.006) deep += run * step * 0.005;
    }
    out.seatJoints.push({
      gapMid: gapAt(yMid, zMid),
      gapTopEdge: gapAt(crown - 0.03, zMid),
      gapBack: gapAt(yMid, L.seatBackZ + 0.02),
      grooveDepth: mm(crown - Math.min(hit(a, [seamX - 0.009, 5, zMid], [0, -1, 0])?.y ?? L.deckTop, hit(b, [seamX + 0.009, 5, zMid], [0, -1, 0])?.y ?? L.deckTop)),
      deepOpeningCm2: Math.round(deep * 1e5) / 10,
    });
  }
  // Seat against the arms (shell): at mid height and near the top edge.
  for (const [i, side] of [[0, -1], [seats.length - 1, 1]]) {
    const s = seats[i];
    const row = {};
    for (const [name, y] of [['mid', yMid], ['top', L.seatTop - 0.03]]) {
      const seatX = hit(s, [side * 5, y, zMid], [-side, 0, 0]).x;
      const armX = hit(shellMesh, [0, y, zMid], [side, 0, 0])?.x;
      row[name] = mm(side * (armX - seatX));
    }
    out.seatToArm.push(row);
  }
  seats.forEach((s, i) => {
    const k = L.cushions[i];
    const bk = backs[i];
    const row = {};
    for (const [name, x] of [['centre', k.x], ['nearSeam', k.x + (i < seats.length - 1 ? k.w / 2 - 0.03 : -(k.w / 2 - 0.03))]]) {
      row[`${name}Gap`] = mm(hit(s, [x, yMid, -5], [0, 0, 1]).z - hit(bk, [x, yMid, 5], [0, 0, -1]).z);
      const topBack = hit(s, [x, 5, L.seatBackZ + 0.004], [0, -1, 0]).y;
      const f = (dy) => hit(bk, [x, topBack + dy, 5], [0, 0, -1])?.z;
      row[`${name}FaceOverSeatAt1cm`] = mm(f(0.01) - (L.seatBackZ + 0.002));
      row[`${name}FaceOverSeatAt5cm`] = mm(f(0.05) - (L.seatBackZ + 0.002));
    }
    const pos = bk.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let clear = Infinity;
    for (let n = 0; n < pos.count; n += 1) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(bk.matrixWorld);
      if (pv.z <= L.seatBackZ + 0.0025 || pv.y > L.seatTop + 0.03 || Math.abs(pv.x - k.x) > k.w / 2 - 0.004) continue;
      const yS = hit(s, [pv.x, 5, pv.z], [0, -1, 0])?.y;
      if (yS != null && pv.y < yS + 0.05) clear = Math.min(clear, pv.y - yS);
    }
    row.backOverSeatMinClearance = clear === Infinity ? null : mm(clear);
    out.seatToBack.push(row);
  });
  for (let i = 0; i + 1 < backs.length; i++) {
    const a = backs[i];
    const b = backs[i + 1];
    const ka = L.cushions[i];
    const seamX = ka.x + ka.w / 2 + 0.001;
    const row = {};
    for (const dy of [0.05, 0.15]) {
      const y = L.seatTop + dy;
      const zc = hit(a, [ka.x, y, 5], [0, 0, -1])?.z;
      if (zc == null) continue;
      const za = hit(a, [seamX - 0.006, y, 5], [0, 0, -1])?.z;
      const zb = hit(b, [seamX + 0.006, y, 5], [0, 0, -1])?.z;
      row[`trench${Math.round(dy * 100)}cm`] = mm(zc - Math.min(za ?? L.zWall, zb ?? L.zWall));
      row[`gapBody${Math.round(dy * 100)}cm`] = mm(hit(b, [-5, y, zc - 0.05], [1, 0, 0]).x - hit(a, [5, y, zc - 0.05], [-1, 0, 0]).x);
    }
    out.backJoints.push(row);
  }
  // Cushions vs the shell: smallest distance of any cushion vertex to the
  // shell's inner surface (negative = intersects), from the section function.
  const shell = L.shellFn;
  const clearOf = (mesh) => {
    const pos = mesh.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let min = Infinity;
    for (let n = 0; n < pos.count; n += 3) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(mesh.matrixWorld);
      const pr = shell.project(pv.x, pv.z);
      if (pr.cap) continue;
      const p = shell.params(pr.s);
      const g = sectionGeom(p, shell.y0, shell.yDeck);
      if (pv.y > g.V[2].C[1] + g.V[2].rr) continue;
      min = Math.min(min, innerL(g, p, shell.yDeck, pv.y) - pr.l);
    }
    return mm(min);
  };
  seats.forEach((s, i) => { out.shellClearance[`seat${i}`] = clearOf(s); });
  backs.forEach((b, i) => { out.shellClearance[`back${i}`] = clearOf(b); });
  out.heights = { seatTop: mm(L.seatTop), armFront: mm(L.shell.hArmFront), armBack: mm(L.shell.hArmBack), backTop: mm(L.backTop), backCushionTop: mm(L.backCushionTop), deck: mm(L.deckTop), floorGap: mm(L.y0) };
  return out;
}
