// Forma Armchair - approved design "Forma Armchair - 03" (18.11.2026).
//
// Own construction (real sizes in metres; nothing is taken from the sofas):
//   - ONE continuous upholstered body: low arms -> small wings -> high back ->
//     wings -> arms, built as a soft cross-section swept along a U-shaped
//     path (the same section maths as Forma Lounge, other path and profile).
//     The crest line sets the silhouette: the arms start low at the front and
//     rise gently, then sweep up into the wings and the rounded back top;
//   - a smooth world-space lean on top of that: the back (and the wings with
//     it) reclines, the wings and the upper back flare a little outwards, so
//     the top is wider than the lumbar part; the inner back face is gently
//     concave across and has a soft lumbar fullness;
//   - the arm fronts are closed by rounded caps (the section revolved round
//     its crest line); one fine welt follows the outer contour of the sides,
//     wings and back (where the outer panels meet the inner / front panels);
//   - a rounded upholstered base between the arms and ONE wide seat cushion,
//     pressed exactly against the body's inner surface (arms and back);
//   - four slim matte black legs, splayed a little outwards (models.js).
import * as THREE from 'three';
import { upholsteredBlock, edgeSeam, reshape, smoothNormals } from './geometry.js';
import { smooth01, pressMax, pressMin, roundPlanCorner } from './shaping.js';
import { sectionGeom, sampleChain, innerL, outerL } from './forma-lounge.js';

const SEAM_R = 0.0019; // v12 (was 2.2 mm) // fine seam cord (about 4.5 mm across)
const WELT_R = 0.0024; // welt along the outer contour of the body
const S45 = Math.SQRT1_2;
// v12: softer seat edge and fuller crown (was 24 mm / 22 mm)
const SEAT_R = 0.028;
const SEAT_CROWN = 0.028;
const RECLINE = 0.24; // back recline: metres back per metre of height above the base (~13.5 deg)
const WING_FLARE = 0.07; // wings lean outwards (per metre of height)
const ARM_FLARE = 0.02; // arms lean outwards a little
const LUMBAR = 0.024; // soft lumbar fullness of the inner back
const CONCAVE = 0.014; // inner back: gently concave across
const LEAN_A = 0.1; // the lean starts smoothly around the base top (+-10 cm)

// ---------- layout ----------
export function layoutFormaArmchair(c) {
  const W = c.widthCm / 100;
  const D = c.depthCm / 100;
  const legH = c.legHeightCm / 100;
  const top = legH + c.bodyHeightCm / 100; // highest point of the back
  const deckTop = legH + 0.16;
  const cushionH = 0.12;
  const seatTop = deckTop + cushionH + SEAT_CROWN;
  const armHalf = 0.055; // arms 11 cm thick
  const backHalf = 0.075; // back 15 cm thick
  const hWing = top - 0.09;
  // The wing tops (flared) reach the catalogue width; the back top (reclined)
  // reaches the catalogue depth; the arm caps the front.
  const xA = W / 2 - armHalf - WING_FLARE * leanRamp(hWing - deckTop);
  const zB = -D / 2 + backHalf + RECLINE * leanRamp(top - deckTop);
  const zF = D / 2 - armHalf;
  const L = {
    model: 'straight', style: 'forma-armchair', product: 'forma-armchair', seats: 1,
    widthM: W, depthM: D, legHeightM: legH, floorToBase: legH, backTop: top,
    y0: legH, deckTop, baseTop: deckTop, cushionH, seatTop,
    shell: {
      armHalf, backHalf, xA, zB, rc: 0.16, zF, rb: 0.03,
      hArmFront: seatTop + 0.17, hArmBack: seatTop + 0.2, hWing, hBack: top,
    },
  };
  L.armTop = L.shell.hArmFront;
  L.arm = 2 * armHalf;
  L.xIn = xA - armHalf; // inner arm face at the base
  L.innerWidth = 2 * L.xIn;
  L.zWall = zB + backHalf; // inner back face at the base
  L.baseFront = zF + armHalf - 0.015;
  L.seatFrontZ = L.baseFront - 0.004;
  L.cushions = [{ i: 0, x: 0, w: L.innerWidth, armLeft: true, armRight: true }];
  // Updated from the real geometry after the build (camera framing).
  L.bounds = { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2, top };
  // Four legs under the flat bottom: front pair under the arm caps, back pair
  // under the round back corners; they splay outwards (feet ~1.4 cm out).
  const rc = L.shell.rc;
  const bx = xA - rc + rc * S45;
  const bz = zB + rc - rc * S45;
  L.legPoints = [[-bx, bz], [bx, bz], [-xA, zF - 0.02], [xA, zF - 0.02]];
  L.legSplay = 0.1;
  // Camera aim: a little lower than for the sofas, so the tall chair fills
  // the frame with even margins (the high back and the legs complete).
  L.viewTargetY = top * 0.35;
  L.legInset = false;
  // Not offered for this model; kept so an old configuration never breaks.
  L.sledXs = [-xA, xA];
  L.sledDepth = zF - zB;
  L.plinths = [{ x: 0, z: (zF + zB) / 2, w: 2 * xA - 0.1, d: zF - zB - 0.1 }];
  L.shellFn = makeShell(L);
  return L;
}

/** Smooth start of the lean: 0 well below the base top, then linear (C1). */
function leanRamp(t) {
  if (t <= -LEAN_A) return 0;
  if (t >= LEAN_A) return t;
  return (t + LEAN_A) ** 2 / (4 * LEAN_A);
}

// ---------- the body: path, profile, lean ----------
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

  // Silhouette: arm line low at the front, rising gently; the wing sweeps up
  // from 16 cm before the back corner to the middle of the corner; then the
  // back top rises softly to its highest point in the middle.
  const dW0 = L1 - 0.16;
  const dW1 = L1 + Lc * 0.5;
  const dMid = total / 2;
  function crest(s) {
    const d = Math.min(s, total - s);
    if (d <= dW0) return sh.hArmFront + (sh.hArmBack - sh.hArmFront) * (d / dW0) ** 1.3;
    if (d <= dW1) {
      // Wing front edge: starts with the arm's slope, ends level (C1 both ends).
      const t = (d - dW0) / (dW1 - dW0);
      const m0 = (1.3 * (sh.hArmBack - sh.hArmFront)) / dW0 * (dW1 - dW0); // arm slope (scaled)
      const h = sh.hWing - sh.hArmBack;
      // cubic Hermite: p0 = 0, p1 = h, m0, m1 = 0
      const t2 = t * t;
      const t3 = t2 * t;
      return sh.hArmBack + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * h;
    }
    const e = Math.min(1, (d - dW1) / (dMid - dW1));
    return sh.hWing + (sh.hBack - sh.hWing) * smooth01(e);
  }

  // How "wing" a station is (flare), and how much it reclines with the back.
  function wingW(d) {
    if (d < dW1) return smooth01((d - (dW0 - 0.04)) / 0.14);
    return 1 - smooth01((d - dW1) / 0.22);
  }
  function lean(s) {
    const d = Math.min(s, total - s);
    const P = at(Math.max(0, Math.min(total, s)));
    const fx = ARM_FLARE * (1 - P.wB) + WING_FLARE * wingW(d);
    const rz = RECLINE * smooth01((d - (dW0 - 0.06)) / (L1 + Lc - dW0 + 0.06));
    return { fx, rz, sx: Math.sign(P.x) || 0 };
  }
  /** World-space lean offset [dx, dz] at station s, height y. */
  function off(s, y) {
    const t = leanRamp(y - L.deckTop);
    const q = lean(s);
    return [q.sx * q.fx * t, -q.rz * t];
  }

  function params(s) {
    const p = at(Math.max(0, Math.min(total, s)));
    const w = p.wB;
    const mix = (a, b) => a + (b - a) * w;
    return {
      wo: mix(sh.armHalf, sh.backHalf), wi0: mix(sh.armHalf, sh.backHalf),
      lam: mix(0.03, 0), Ro: mix(0.045, 0.06), Ri: mix(0.042, 0.06), rb: sh.rb,
      H: crest(s),
    };
  }

  /** Inner surface displacement (l, outward +): lumbar fullness and the gentle concave curve across. */
  function inDisp(s, y, H) {
    const P = at(Math.max(0, Math.min(total, s)));
    if (P.wB <= 0 || y <= L.deckTop) return 0;
    const X = Math.min(1, Math.abs(P.x) / xA);
    const fade = 1 - smooth01((y - (H - 0.16)) / 0.1);
    const lumbar = LUMBAR * Math.exp(-(((y - (L.seatTop + 0.17)) / 0.11) ** 2));
    const concave = CONCAVE * (1 - X * X) * smooth01((y - L.seatTop) / 0.25);
    return P.wB * (concave - lumbar) * fade * smooth01((y - L.deckTop) / 0.05);
  }

  /** Nearest path location of a plan point (unleaned): station s, lateral l, cap flag. */
  function projectRaw(x, z) {
    const sx = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    let best = null;
    const consider = (d2, s, l, cap) => { if (!best || d2 < best.d2) best = { d2, s, l, cap }; };
    const zc = Math.max(zB + rc, Math.min(zF, z));
    consider((ax - xA) ** 2 + (z - zc) ** 2, s4 + (zc - (zB + rc)), ax - xA, z > zF);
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
    {
      const xc = Math.min(xA - rc, ax);
      consider((ax - xc) ** 2 + (z - zB) ** 2, s2 + Lb / 2 + xc, zB - z, false);
    }
    if (sx < 0) best.s = total - best.s;
    return best;
  }
  /** Same for a leaned (world) point at height y: the lean is removed first. */
  function project(x, y, z) {
    let pr = projectRaw(x, z);
    for (let it = 0; it < 2; it++) {
      const [dx, dz] = off(pr.s, y);
      pr = projectRaw(x - dx, z - dz);
    }
    return pr;
  }

  return { at, crest, params, off, inDisp, project, total, sh, y0: L.y0, yDeck: L.deckTop };
}

/**
 * Contact with the body for a soft part: the world point (x, y, z) is pressed
 * back if it comes closer than `gap` to the body's inner surface. Returns [x, z].
 */
function pressOnShell(shell, x, y, z, gap = 0.002, soft = 0.003) {
  const pr = shell.project(x, y, z);
  const p = shell.params(pr.s);
  const g = sectionGeom(p, shell.y0, shell.yDeck);
  const P = shell.at(pr.s);
  if (!pr.cap) {
    const lim = innerL(g, p, shell.yDeck, y) + shell.inDisp(pr.s, y, p.H) - gap;
    if (pr.l < lim - 3 * soft) return [x, z];
    const l = pressMax(pr.l, lim, soft);
    return [x + (l - pr.l) * P.nx, z + (l - pr.l) * P.nz];
  }
  const [dx0, dz0] = shell.off(pr.s, y);
  const lS = g.S[0];
  const ax = P.x + lS * P.nx + dx0;
  const az = P.z + lS * P.nz + dz0;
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
  const shell = L.shellFn;
  const { y0, yDeck } = shell;
  const N = 90; // rows per chain (crest -> bottom)
  const M = 40; // columns per end cap
  // Stations: about every 1.2 cm along the outer side.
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
    const J = Math.round(acc / 0.012);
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
  const bulge = (l, y, p) => {
    // Padding of the outer panel: a few mm fuller in the middle of its height.
    const t = (y - y0) / (p.H - y0);
    return 0.005 * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 1.5 * smooth01((l - (p.wo - p.Ro)) / p.Ro);
  };
  const aoOuter = (y) => 1 - 0.2 * (1 - smooth01((y - y0) / 0.06));
  const aoInner = (y) => (y < yDeck ? 0.55 : 1 - 0.38 * (1 - smooth01((y - (L.seatTop - 0.05)) / 0.2)));
  const place = (P, s, l, y) => {
    const [dx, dz] = shell.off(s, y);
    return [P.x + l * P.nx + dx, P.z + l * P.nz + dz];
  };

  const cols = stations.map((s) => {
    const p = shell.params(s);
    const g = sectionGeom(p, y0, yDeck);
    return { s, p, g, P: shell.at(s), out: sampleChain(g.outer, N), inn: sampleChain(g.inner, N) };
  });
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
  addGrid(cols.length, N + 1, (j, k) => {
    const c = cols[j];
    const q = c.out[k];
    const [x, z] = place(c.P, c.s, q.l + bulge(q.l, q.y, c.p), q.y);
    return { x, y: q.y, z, u: c.uo, vv: q.v, ao: aoOuter(q.y) };
  }, (j) => [cols[j].P.nx, 0, cols[j].P.nz]);
  addGrid(cols.length, N + 1, (j, k) => {
    const c = cols[j];
    const q = c.inn[k];
    const [x, z] = place(c.P, c.s, q.l + shell.inDisp(c.s, q.y, c.p.H), q.y);
    return { x, y: q.y, z, u: c.ui, vv: q.v, ao: aoInner(q.y) };
  }, (j) => [-cols[j].P.nx, 0, -cols[j].P.nz]);
  // Arm caps: the end section revolved around its crest line.
  for (const end of [0, cols.length - 1]) {
    const c = cols[end];
    const lS = c.g.S[0];
    const fwd = end === 0 ? [-c.P.tx, -c.P.tz] : [c.P.tx, c.P.tz];
    const capCols = [];
    for (let m = 0; m <= M; m++) {
      const phi = (m / M) * Math.PI;
      const beta = (1 - Math.cos(phi)) / 2;
      const dir = [c.P.nx * Math.cos(phi) + fwd[0] * Math.sin(phi), c.P.nz * Math.cos(phi) + fwd[1] * Math.sin(phi)];
      const pts = [];
      for (let k = 0; k <= N; k++) {
        const o = c.out[k];
        const i = c.inn[k];
        const r = (1 - beta) * (o.l + bulge(o.l, o.y, c.p) - lS) + beta * (lS - i.l);
        const y = (1 - beta) * o.y + beta * i.y;
        pts.push({ r, y, vy: o.v * (1 - beta) + i.v * beta, ao: (1 - beta) * aoOuter(o.y) + beta * aoInner(i.y) });
      }
      capCols.push({ phi, dir, pts });
    }
    addGrid(M + 1, N + 1, (m, k) => {
      const cc = capCols[m];
      const q = cc.pts[k];
      const [dx, dz] = shell.off(c.s, q.y);
      const u = end === 0 ? -q.r * cc.phi : c.uo + q.r * cc.phi;
      return {
        x: c.P.x + lS * c.P.nx + q.r * cc.dir[0] + dx, y: q.y, z: c.P.z + lS * c.P.nz + q.r * cc.dir[1] + dz,
        u, vv: q.vy, ao: q.ao,
      };
    }, (m) => [capCols[m].dir[0], 0, capCols[m].dir[1]]);
  }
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
  geo.computeBoundingBox();
  v.addPart(v.body, geo, mat, 0, 0, 0).userData.formaPart = 'shell';

  // Welt along the outer contour: up the front edge of each side panel, over
  // the outer top roll of the arms, wings and back, and down the other side.
  const rollPoint = (c) => {
    const V1 = c.g.V[1];
    const a0 = Math.atan2(V1.T2[1] - V1.C[1], V1.T2[0] - V1.C[0]);
    const a1 = Math.atan2(V1.T1[1] - V1.C[1], V1.T1[0] - V1.C[0]);
    const a = (a0 + a1) / 2;
    const rr = V1.rr + WELT_R * 0.55;
    return { l: V1.C[0] + rr * Math.cos(a), y: V1.C[1] + rr * Math.sin(a) };
  };
  const toWorld = (c, l, y) => {
    const [x, z] = place(c.P, c.s, l, y);
    return new THREE.Vector3(x, y, z);
  };
  const frontLine = (c) => {
    // Front edge of the side panel (where the cap begins), from the top roll down.
    const pts = [];
    const r0 = rollPoint(c);
    const V1 = c.g.V[1];
    const V0 = c.g.V[0];
    const steps = 6;
    const aMid = Math.atan2(r0.y - V1.C[1], r0.l - V1.C[0]);
    const a1 = Math.atan2(V1.T1[1] - V1.C[1], V1.T1[0] - V1.C[0]);
    for (let i = 0; i <= steps; i++) {
      const a = aMid + ((a1 - aMid) * i) / steps;
      const rr = V1.rr + WELT_R * 0.55;
      pts.push(toWorld(c, V1.C[0] + rr * Math.cos(a), V1.C[1] + rr * Math.sin(a)));
    }
    const yTop = V1.T1[1];
    const yBot = V0.T2[1] + 0.01;
    const n = Math.max(2, Math.ceil((yTop - yBot) / 0.01));
    for (let i = 1; i <= n; i++) {
      const y = yTop + ((yBot - yTop) * i) / n;
      pts.push(toWorld(c, c.p.wo + bulge(c.p.wo, y, c.p) + WELT_R * 0.55, y));
    }
    return pts;
  };
  const left = frontLine(cols[0]).reverse();
  const along = [];
  for (let j = 1; j < cols.length - 1; j++) {
    const r = rollPoint(cols[j]);
    along.push(toWorld(cols[j], r.l, r.y));
  }
  const right = frontLine(cols[cols.length - 1]);
  const pts = [...left, ...along, ...right];
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0);
  const length = curve.getLength();
  const welt = new THREE.TubeGeometry(curve, Math.round(length / 0.004), WELT_R, 6, false);
  const wuv = welt.attributes.uv;
  for (let i = 0; i < wuv.count; i++) wuv.setXY(i, wuv.getX(i) * length, wuv.getY(i) * Math.PI * 2 * WELT_R);
  welt.setAttribute('color', new THREE.BufferAttribute(new Float32Array(welt.attributes.position.count * 3).fill(0.95), 3));
  v.addPart(v.body, welt, mat, 0, 0, 0).userData.formaPart = 'welt';
  return geo;
}

// ---------- base under the seat ----------
function buildBase(v, L, mat) {
  // Between the arms and into them (to their path line): its front runs into
  // the rounded arm caps, so the lower front reads as one rounded body.
  const w = 2 * L.shell.xA;
  const h = L.deckTop - L.y0;
  const zBack = L.zWall - 0.03;
  const d = L.baseFront - zBack;
  const geo = upholsteredBlock(w, h, d, {
    radius: 0.04, uv: { wrap: 'x' }, flatSegments: 20, seamPullFront: 0.0015, seamPullWidth: 0.02, mottle: 0.02,
    ao: (p, n) => (n.y > 0.7 ? 0.5 : 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05)) - 0.25 * smooth01((p.y - h / 2 + 0.04) / 0.04)),
  });
  reshape(geo, (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, 0.05);
    roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, 0.05);
  });
  v.addPart(v.body, geo, mat, 0, L.y0 + h / 2, (L.baseFront + zBack) / 2).userData.formaPart = 'base';
}

// ---------- seat cushion ----------
function seatDims(L) {
  const h = L.cushionH;
  const zBack = L.zWall - 0.004;
  const d = L.seatFrontZ - zBack;
  const w = L.innerWidth + 0.004;
  return { h, zBack, d, w, r: SEAT_R, cx: 0, cy: L.deckTop + h / 2 + 0.001, cz: zBack + d / 2 };
}

function seatShape(L) {
  const shell = L.shellFn;
  const { h, d, w, r, cx, cy, cz } = seatDims(L);
  return (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, 0.06);
    roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, 0.06);
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = Math.max(-1, Math.min(1, rest.y / (h / 2)));
    const Z = Math.max(-1, Math.min(1, rest.z / (d / 2)));
    const belly = 1 - Y * Y;
    const full = 1 - Y ** 4;
    const wf = smooth01((rest.z - (d / 2 - r)) / r);
    const ws = smooth01((Math.abs(rest.x) - (w / 2 - r)) / r);
    const wb = smooth01((-rest.z - (d / 2 - r)) / r);
    // Filled front boxing.
    p.z += 0.014 * belly * (1 - X ** 6) * wf;
    // Sides and back filled outwards (then pressed onto the body), following
    // the arms' and the back's lean, so the cushion fits the body snugly.
    const yW = rest.y + cy;
    const t = leanRamp(yW - L.deckTop);
    p.x += Math.sign(rest.x) * (0.006 * full + (0.03 + ARM_FLARE) * Math.max(0, yW - L.deckTop)) * ws;
    p.z -= (0.008 * full + RECLINE * t) * wb;
    // Crown: softly domed, rolls down a little towards the edges.
    const wT = smooth01((rest.y - (h / 2 - r - 0.05)) / (r + 0.05));
    // (Less roll-off towards the back: the seat meets the back without a trench.)
    p.y += SEAT_CROWN * (1 - 0.45 * X ** 4) * (1 - (Z < 0 ? 0.2 : 0.45) * Math.abs(Z) ** 3) * wT;
    p.y -= 0.0035 * (1 - Z) * wT; // seat pitch
    let x = p.x + cx;
    let z = p.z + cz;
    if (ws > 0 || wb > 0 || Math.abs(x) > L.xIn - 0.06 || z < L.zWall + 0.06) [x, z] = pressOnShell(shell, x, p.y + cy, z, 0.0015, 0.003);
    p.x = x - cx;
    p.z = z - cz;
  };
}

function buildSeat(v, L, mat) {
  const { h, d, w, r, cx, cy, cz } = seatDims(L);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: 0.012, radiusBottomPlan: 0.016, uv: { wrap: 'y' },
    flatSegments: 30, seamPullTop: 0.003, seamPullWidth: 0.02,
    unevenness: 0.0012, seed: 9.3, mottle: 0.03,
    ao: (p, n) => {
      if (n.y < -0.7) return 0.5;
      let a = 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05));
      if (n.z < -0.5) a *= 0.72;
      if (Math.abs(n.x) > 0.5) a *= 0.8;
      if (n.y > 0.5) a *= 1 - 0.18 * (1 - smooth01((p.z + d / 2) / 0.12));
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

export function buildFormaArmchair(v, L, mat) {
  const shellGeo = buildShell(v, L, mat);
  buildBase(v, L, mat);
  buildSeat(v, L, mat);
  // Real extent of the body (camera framing and shadows).
  const b = shellGeo.boundingBox;
  L.bounds = { minX: b.min.x, maxX: b.max.x, minZ: b.min.z, maxZ: b.max.z, top: b.max.y };
}

// ---------- dev check (?devshot=1) ----------
/** Real joints after all deformations, in mm (negative = parts intersect). */
export function measureFormaArmchair(v) {
  const L = v.layout;
  const shell = L.shellFn;
  v.sofa.updateMatrixWorld(true);
  let seat = null;
  let body = null;
  let base = null;
  v.body.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.formaPart === 'seat') seat = o;
    if (o.userData.formaPart === 'shell') body = o;
    if (o.userData.formaPart === 'base') base = o;
  });
  const ray = new THREE.Raycaster();
  const hit = (mesh, o, d) => {
    ray.set(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize());
    return ray.intersectObjects(Array.isArray(mesh) ? mesh : [mesh], false)[0]?.point ?? null;
  };
  const mm = (m) => (m == null || Number.isNaN(m) ? null : Math.round(m * 10000) / 10);
  const out = {};
  const zMid = (L.zWall + L.seatFrontZ) / 2;
  out.seatOnBase = mm(hit(seat, [0, -5, zMid], [0, 1, 0]).y - L.deckTop);
  out.seatTop = mm(hit(seat, [0, 5, zMid], [0, -1, 0]).y);
  // Seat side to the arm (from inside the arm towards the seat, and vice versa).
  out.seatToArm = {};
  for (const [name, y] of [['mid', L.deckTop + 0.06], ['top', L.seatTop - 0.02]]) {
    for (const z of [zMid, L.seatFrontZ - 0.08]) {
      const a = hit(seat, [L.xIn + 0.03, y, z], [-1, 0, 0]);
      const b = hit(body, [0, y, z], [1, 0, 0]);
      out.seatToArm[`${name}@z${Math.round(z * 100)}`] = a && b ? mm(b.x - a.x) : null;
    }
  }
  // Seat back to the inner back face.
  out.seatToBack = {};
  for (const x of [0, 0.15, L.xIn - 0.05]) {
    for (const [name, y] of [['mid', L.deckTop + 0.06], ['upper', L.deckTop + 0.1]]) {
      const a = hit(seat, [x, y, L.zWall - 0.04], [0, 0, 1]);
      const b = hit(body, [x, y, 0], [0, 0, -1]);
      out.seatToBack[`${name}@x${Math.round(x * 100)}`] = a && b ? mm(a.z - b.z) : null;
    }
  }
  // Groove behind the seat: seat crown 12 cm in front of the back vs the
  // lowest visible point between the seat top and the back face.
  {
    const crown = hit(seat, [0, 5, L.zWall + 0.12], [0, -1, 0]).y;
    let low = Infinity;
    for (let z = L.zWall - 0.05; z < L.zWall + 0.04; z += 0.002) {
      const h = hit([seat, body, base], [0, 5, z], [0, -1, 0]);
      if (h && h.y < low) low = h.y;
    }
    out.grooveBehindSeat = mm(crown - low);
  }
  // Openings at the back corners of the seat (diagonal rays).
  out.backCornerGap = [];
  for (const sx of [-1, 1]) {
    const y = L.deckTop + 0.07;
    const cxz = [sx * (L.xIn - 0.04), L.zWall + 0.04];
    const a = hit(seat, [cxz[0] + sx * 0.08, y, cxz[1] - 0.08], [-sx, 0, 1]);
    const b = hit(body, [cxz[0] - sx * 0.05, y, cxz[1] + 0.05], [sx, 0, -1]);
    out.backCornerGap.push(a && b ? mm(Math.hypot(a.x - b.x, a.z - b.z)) : null);
  }
  // Penetration of the seat into the body (max over vertices; < 0 = inside, ok).
  {
    const pos = seat.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let worst = -Infinity;
    for (let n = 0; n < pos.count; n += 3) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(seat.matrixWorld);
      if (pv.y < L.deckTop + 0.005) continue;
      const pr = shell.project(pv.x, pv.y, pv.z);
      if (pr.cap) continue;
      const p = shell.params(pr.s);
      const g = sectionGeom(p, shell.y0, shell.yDeck);
      const lim = innerL(g, p, shell.yDeck, pv.y) + shell.inDisp(pr.s, pv.y, p.H);
      worst = Math.max(worst, pr.l - lim);
    }
    out.seatIntoBodyMax = mm(worst);
  }
  // Legs: on the floor, tops under the body bottom.
  out.legs = [];
  v.legs.traverse((o) => {
    if (!o.isMesh) return;
    const bb = new THREE.Box3().setFromObject(o);
    const c = bb.getCenter(new THREE.Vector3());
    const up = hit([body, base], [c.x, 0.02, c.z], [0, 1, 0]);
    out.legs.push({ floor: mm(bb.min.y), topToBody: up ? mm(up.y - bb.max.y) : null, x: mm(c.x), z: mm(c.z) });
  });
  out.bounds = Object.fromEntries(Object.entries(L.bounds).map(([k, val]) => [k, mm(val)]));
  out.heights = { seatTop: mm(L.seatTop), armFront: mm(L.shell.hArmFront), wing: mm(L.shell.hWing), back: mm(L.backTop) };
  return out;
}
