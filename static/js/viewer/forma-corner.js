// Forma Corner - approved design "Forma Corner - 02" (18.11.2026).
//
// Own construction (real sizes in metres; nothing is taken from Forma One or
// scaled from another model):
//   - an open L-shaped wooden frame under the whole soft part: separate rails
//     (front, back, sides, the chaise's inner side) with softly rounded outer
//     front corners, butt-jointed like real joinery, plus hidden cross
//     stretchers; the grain of every rail runs along that rail;
//   - tapered wooden legs fixed under the rail joints on corner blocks, also
//     under the chaise front, plus two set-back supports under the stretchers
//     (the long spans of the main part and of the chaise);
//   - a thin upholstered base on the frame, two wide seat cushions and ONE long
//     chaise cushion from the back to the front (no cross seam), all at the
//     same height;
//   - moderately thin panel arms (7 cm) that lean slightly outwards; on the
//     chaise side the arm stops well before the chaise front, which stays open;
//   - a low upholstered back panel and three wide back cushions, one over each
//     seat, reclining a little.
//
// Built for a chaise on the right (+x: the viewer's right when facing the
// sofa, the camera looks along -z). A left chaise is the exact mirror: every
// finished part is mirrored (positions, normals, triangle winding and the u
// texture direction), so both versions have the same size, shape and quality.
import * as THREE from 'three';
import { upholsteredBlock, piping, reshape } from './geometry.js';
import { smooth01, pressMax, pressMin, roundPlanCorner } from './shaping.js';

const SEAM_R = 0.0022; // fine seam cord, about 4.5 mm across
const S45 = Math.SQRT1_2;
const INSET = 0.002; // each soft part sits 2 mm inside its slot
const GAP = 0.002; // between neighbouring cushion slots
const SEAT_R = 0.024; // edge roll of the seat cushions
const SEAT_CROWN = 0.022;
const BACK_R = 0.024;
const FRAME_H = 0.05; // wooden frame: rail height...
const FRAME_T = 0.024; // ...and thickness
const EDGE = 0.006; // upholstery sits this far inside the frame's outer faces
const FLARE = 0.024; // arms lean out by this much at the top
const ARM_T = 0.07; // arm panel thickness
const LEG_IN = 0.045; // leg centre from the frame's outer faces
const ARM_FILL = 0.6; // how far cushion sides follow the leaning arm
const WIDEN_RAMP = 0.02; // chaise cushion: depth of the step around the arm end

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function layoutFormaCorner(c) {
  const W = c.widthCm / 100;
  const C = c.depthCm / 100; // overall depth with the chaise
  const Dm = (c.backDepthCm || 92) / 100; // depth of the main part
  const legH = c.legHeightCm / 100;
  const top = legH + c.bodyHeightCm / 100; // back cushion tops = overall height
  const s = c.chaiseSide === 'left' ? -1 : 1;
  const zb = -C / 2;
  const zf = zb + Dm;
  const zc = C / 2;
  const xo = W / 2 - FLARE + EDGE; // outer faces of the frame (the arm tops reach W / 2)
  const frameTop = legH + FRAME_H;
  const deckTop = frameTop + 0.07;
  const cushionH = 0.16;
  const armTop = deckTop + 0.33;
  const xIn = xo - EDGE - ARM_T; // arm inner face at its foot
  const backT = 0.13;
  const backFace = zb + EDGE + backT;
  // Three equal slots: two seats and the chaise (local x, chaise on +x).
  const wS = (2 * xIn - 2 * GAP) / 3;
  const slots = [0, 1, 2].map((i) => ({ i, a: -xIn + i * (wS + GAP), b: -xIn + i * (wS + GAP) + wS }));
  const xc0 = slots[2].a - GAP / 2; // seam seat | chaise
  const xcf = xc0 - 0.004; // frame face along the chaise's open inner side
  const L = {
    model: 'corner', style: 'forma-corner', product: 'forma-corner', seats: 3,
    chaiseSide: s, widthM: W, depthM: C, backDepthM: Dm, legHeightM: legH, floorToBase: legH,
    backTop: top, frameTop, deckTop, baseTop: deckTop, cushionH, armTop,
    xo, xIn, xc0, xcf, zb, zf, zc, slots,
    innerWidth: 2 * xIn,
    seatTop: deckTop + cushionH + SEAT_CROWN,
    backT, backFace, backPanelTop: armTop - 0.005,
    seatBackZ: backFace + 0.16, // back cushions are 16 cm deep at the seat
    armEnd: zf + 0.12, // the chaise-side arm stops here
    legInset: false,
    // Its plan diagonal is much longer than its width: the presentation
    // turntable frames it for every angle (sofa3d.js homeView).
    turntableFit: true,
  };
  L.cushions = slots.map((sl) => {
    const zFront = (sl.i === 2 ? zc : zf) - EDGE - 0.004;
    const z0 = L.seatBackZ + 0.002;
    return {
      i: sl.i, x: s * (sl.a + sl.b) / 2, w: sl.b - sl.a, z: (z0 + zFront) / 2, d: zFront - z0,
      chaise: sl.i === 2,
    };
  });
  L.bounds = { minX: -W / 2, maxX: W / 2, minZ: zb, maxZ: zc, top };
  // Supports (local x; mirrored below). Order matters: the catalogue gives
  // the count. Each leg sits under a rail joint and a corner block.
  const xm = (-xo + xcf) / 2;
  const zm = (zb + zf) / 2;
  const T = FRAME_T;
  const mx = (xcf + xo) / 2;
  L.supportsLocal = [
    { x: -xo + LEG_IN, z: zb + LEG_IN, block: [-xo + T, -xo + T + 0.06, zb + T, zb + T + 0.06] },
    { x: xo - LEG_IN, z: zb + LEG_IN, block: [xo - T - 0.06, xo - T, zb + T, zb + T + 0.06] },
    { x: -xo + LEG_IN, z: zf - LEG_IN, block: [-xo + T, -xo + T + 0.06, zf - T - 0.06, zf - T] },
    { x: xo - LEG_IN, z: zc - LEG_IN, block: [xo - T - 0.06, xo - T, zc - T - 0.06, zc - T] },
    { x: xcf + LEG_IN, z: zc - LEG_IN, block: [xcf + T, xcf + T + 0.06, zc - T - 0.06, zc - T] },
    { x: xcf + 0.03, z: zf - 0.03, block: [xcf + 0.022, xcf + 0.082, zf - T - 0.06, zf - T] },
    // Set back under the stretchers: the long spans of the main part and the chaise.
    { x: xm, z: zm, block: [xm - 0.04, xm + 0.04, zm - 0.04, zm + 0.04] },
    { x: mx, z: zf - T - 0.02, block: [mx - 0.04, mx + 0.04, zf - T - 0.05, zf - T] },
  ];
  L.legPoints = L.supportsLocal.map((p) => [s * p.x, p.z]);
  // Not offered for this model (open frame on legs only); kept so an old
  // configuration can never break the viewer.
  L.sledXs = [-(W / 2 - 0.1), W / 2 - 0.1];
  L.sledDepth = C - 0.12;
  L.plinths = [{ x: 0, z: (zb + zf) / 2, w: W - 0.2, d: Dm - 0.2 }];
  L.buildFrame = (v, mat) => buildFrame(v, L, mat);
  return L;
}

// ---------- helpers ----------
function armFlare(L, y) {
  return clamp((y - L.frameTop) / (L.armTop - L.frameTop), 0, 1) ** 1.4;
}
function armInnerX(L, y) {
  return L.xIn + FLARE * armFlare(L, y);
}

/** Mirror a finished part in x: positions, normals, u and the triangle winding. */
function mirrorX(geo) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
    if (nor) nor.setX(i, -nor.getX(i));
    if (uv) uv.setX(i, -uv.getX(i));
  }
  const idx = geo.index.array;
  for (let t = 0; t < idx.length; t += 3) {
    const k = idx[t + 1];
    idx[t + 1] = idx[t + 2];
    idx[t + 2] = k;
  }
  geo.index.needsUpdate = true;
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  if (uv) uv.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
}

function placer(v, L) {
  return (parent, geo, mat, x, y, z, tag, index) => {
    if (L.chaiseSide < 0) mirrorX(geo);
    const mesh = v.addPart(parent, geo, mat, L.chaiseSide * x, y, z);
    mesh.userData.formaPart = tag;
    if (index !== undefined) mesh.userData.index = index;
    return mesh;
  };
}

// ---------- wooden frame ----------
/**
 * Wooden rail along local +x (length `len`), section t (local z, outer face
 * at z = t) by h (y), small edge radius. r0 / r1 round the outer edge in plan
 * at the start / end (a convex frame corner). UVs in metres: v along the rail,
 * so the grain follows it; u around the section.
 */
function woodRail(len, h, t, { re = 0.004, r0 = 0, r1 = 0 } = {}) {
  const ss = [];
  const range = (a, b, n) => { for (let i = 0; i < n; i++) ss.push(a + ((b - a) * i) / n); };
  if (r0 > 0) range(0, r0, Math.ceil(r0 / 0.002));
  range(r0, len - r1, Math.max(1, Math.ceil((len - r0 - r1) / 0.02)));
  if (r1 > 0) range(len - r1, len, Math.ceil(r1 / 0.002));
  ss.push(len);
  const depthAt = (sv) => {
    let q = t;
    if (r0 > 0 && sv < r0) q = t - r0 + Math.sqrt(Math.max(0, r0 * r0 - (r0 - sv) ** 2));
    if (r1 > 0 && sv > len - r1) q = Math.min(q, t - r1 + Math.sqrt(Math.max(0, r1 * r1 - (sv - (len - r1)) ** 2)));
    return Math.max(q, 0.003);
  };
  const CS = 4;
  // Section loop in (q, y): starts on the hidden bottom-inner corner.
  const loop = (Q) => {
    const rr = Math.min(re, Q / 2 - 0.0003, h / 2 - 0.0003);
    const pts = [];
    const corners = [[rr, rr, Math.PI], [Q - rr, rr, 1.5 * Math.PI], [Q - rr, h - rr, 0], [rr, h - rr, 0.5 * Math.PI]];
    for (const [cq, cy, a0] of corners) {
      for (let i = 0; i <= CS; i++) {
        const a = a0 + (i / CS) * (Math.PI / 2);
        pts.push([cq + rr * Math.cos(a), cy + rr * Math.sin(a)]);
      }
    }
    pts.push(pts[0]);
    return pts;
  };
  const positions = [];
  const uvs = [];
  let n = 0;
  for (const sv of ss) {
    const pts = loop(depthAt(sv));
    let u = 0;
    pts.forEach(([q, y], i) => {
      if (i > 0) u += Math.hypot(q - pts[i - 1][0], y - pts[i - 1][1]);
      positions.push(sv, y, q);
      uvs.push(u, sv);
    });
    n = pts.length;
  }
  // Each piece (the swept sides, each end cap) is checked on its own: its
  // area-weighted face normal must point outwards (+y for the top band of the
  // sides, -x / +x for the caps); flipped if not. No guessing of the winding.
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  const faceSum = (tris) => {
    const s = [0, 0, 0];
    for (let k = 0; k < tris.length; k += 3) {
      const [a, b, c] = [P(tris[k]), P(tris[k + 1]), P(tris[k + 2])];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      s[0] += u[1] * w[2] - u[2] * w[1];
      s[1] += u[2] * w[0] - u[0] * w[2];
      s[2] += u[0] * w[1] - u[1] * w[0];
    }
    return s;
  };
  const flip = (tris) => { for (let k = 0; k < tris.length; k += 3) { const x = tris[k + 1]; tris[k + 1] = tris[k + 2]; tris[k + 2] = x; } };
  const sides = [];
  const top = [];
  for (let j = 0; j < ss.length - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      sides.push(a, b, e, a, e, d);
      if (positions[a * 3 + 1] > h - 1e-6 && positions[b * 3 + 1] > h - 1e-6) top.push(a, b, e, a, e, d);
    }
  }
  if (faceSum(top)[1] < 0) flip(sides);
  const indices = sides;
  // End caps (flat, end grain).
  for (const [sv, dir] of [[0, -1], [len, 1]]) {
    const pts = loop(depthAt(sv)).slice(0, -1);
    const base = positions.length / 3;
    const cq = pts.reduce((m, p) => m + p[0], 0) / pts.length;
    positions.push(sv, h / 2, cq);
    uvs.push(cq, h / 2);
    for (const [q, y] of pts) { positions.push(sv, y, q); uvs.push(q, y); }
    const cap = [];
    for (let i = 0; i < pts.length; i++) cap.push(base, base + 1 + i, base + 1 + ((i + 1) % pts.length));
    if (faceSum(cap)[0] * dir < 0) flip(cap);
    indices.push(...cap);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.translate(0, -h / 2, 0);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Place a rail: `axis` 'x' or 'z', from a0 to a1 along it; `outer` is the
 * world coordinate of its outer face and `dir` which way that face looks.
 */
function railGeo({ axis, a0, a1, outer, dir, h = FRAME_H, t = FRAME_T, rStart = 0, rEnd = 0 }) {
  const len = a1 - a0;
  // Local +x runs a0 -> a1 for outward +z / -x faces; reversed otherwise.
  let geo;
  let pos;
  if (axis === 'x' && dir > 0) {
    geo = woodRail(len, h, t, { r0: rStart, r1: rEnd });
    pos = [a0, outer - t];
  } else if (axis === 'x') {
    geo = woodRail(len, h, t, { r0: rEnd, r1: rStart });
    geo.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
    pos = [a1, outer + t];
  } else if (dir > 0) {
    geo = woodRail(len, h, t, { r0: rEnd, r1: rStart });
    geo.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    pos = [outer - t, a1];
  } else {
    geo = woodRail(len, h, t, { r0: rStart, r1: rEnd });
    geo.applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
    pos = [outer + t, a0];
  }
  return { geo, x: pos[0], z: pos[1] };
}

/** One geometry from several finished, placed parts (position, normal, uv). */
function mergeParts(list) {
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  let base = 0;
  for (const g of list) {
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    uvs.push(...g.attributes.uv.array);
    for (const i of g.index.array) idx.push(i + base);
    base += g.attributes.position.count;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

function buildFrame(v, L, mat) {
  const group = new THREE.Group();
  group.userData.formaPart = 'frame';
  v.legs.add(group);
  // Every wooden part is placed (and mirrored) here, then all of them are
  // drawn as one mesh: same material, one draw call.
  const parts = [];
  const put = (parent, geo, m, x, y, z) => {
    geo.translate(x, y, z);
    if (L.chaiseSide < 0) mirrorX(geo);
    parts.push(geo);
    return {};
  };
  const T = FRAME_T;
  const { xo, xcf, zb, zf, zc } = L;
  const xm = (-xo + xcf) / 2;
  const rails = [
    // Visible rails: front and back run through, the sides butt in between.
    { name: 'back', axis: 'x', a0: -xo, a1: xo, outer: zb, dir: -1, rStart: 0.012, rEnd: 0.012 },
    { name: 'front', axis: 'x', a0: -xo, a1: xcf + 0.002, outer: zf, dir: 1, rStart: 0.02 },
    { name: 'chaise-front', axis: 'x', a0: xcf, a1: xo, outer: zc, dir: 1, rStart: 0.02, rEnd: 0.02 },
    { name: 'side', axis: 'z', a0: zb + T, a1: zf - T, outer: -xo, dir: -1 },
    { name: 'chaise-side', axis: 'z', a0: zb + T, a1: zc - T, outer: xo, dir: 1 },
    { name: 'chaise-inner', axis: 'z', a0: zf - T, a1: zc - T, outer: xcf, dir: -1 },
    // Hidden stretchers carrying the base and the two set-back supports.
    { name: 'stretcher', axis: 'z', a0: zb + T, a1: zf - T, outer: xm - 0.011, dir: -1, t: 0.022 },
    { name: 'stretcher', axis: 'z', a0: zb + T, a1: zf - T, outer: xcf, dir: -1, t: 0.022 },
    { name: 'stretcher', axis: 'x', a0: xcf + T, a1: xo - T, outer: zf, dir: 1 },
  ];
  rails.forEach((r, k) => {
    const { geo, x, z } = railGeo(r);
    // Each rail is cut from a different part of the board (fixed offsets).
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + 0.31 * k, uv.getY(i) + 0.173 * k);
    put(group, geo, mat, x, L.frameTop - FRAME_H / 2, z, 'frame-rail');
  });
  // Corner / mounting blocks under the joints: each leg is screwed into one.
  const bh = 0.035;
  L.supportsLocal.forEach((p, k) => {
    const [x0, x1, z0, z1] = p.block;
    const geo = upholsteredBlock(x1 - x0, bh, z1 - z0, { radius: 0.003, uv: { wrap: 'y' }, mottle: 0, flatSegments: 2, arcSegments: 2 });
    geo.deleteAttribute('color');
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + 0.21 * k, uv.getY(i) + 0.4);
    put(group, geo, mat, (x0 + x1) / 2, L.legHeightM + bh / 2, (z0 + z1) / 2, 'frame-block');
  });
  const mesh = v.addPart(group, mergeParts(parts), mat, 0, 0, 0);
  mesh.userData.formaPart = 'frame-wood';
}

// ---------- upholstered frame ----------
function buildBase(put, v, L, mat) {
  const h = L.deckTop - L.frameTop;
  const y = L.frameTop + h / 2;
  const ao = (p, n) => (n.y > 0.7 ? 0.45 : 1 - 0.3 * smooth01((p.y - h / 2 + 0.04) / 0.04));
  // Main part: between the arms, from under the back panel to the front.
  {
    const x1 = L.xIn + 0.006;
    const z0 = L.backFace - 0.02;
    const z1 = L.zf - EDGE - 0.002;
    const geo = upholsteredBlock(2 * x1, h, z1 - z0, { radius: 0.012, uv: { wrap: 'z' }, mottle: 0.02, flatSegments: 24, ao });
    put(v.body, geo, mat, 0, y, (z0 + z1) / 2, 'base');
  }
  // Chaise: out to the frame edge, so the open front of the chaise (in front
  // of the short arm) has a finished, upholstered base.
  {
    const x0 = L.xcf + EDGE;
    const x1 = L.xo - EDGE - 0.002;
    const z0 = L.zf - 0.05;
    const z1 = L.zc - EDGE;
    const w = x1 - x0;
    const d = z1 - z0;
    const geo = upholsteredBlock(w, h - 0.001, d, { radius: 0.012, uv: { wrap: 'z' }, mottle: 0.02, flatSegments: 24, ao });
    reshape(geo, (p, rest) => {
      roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, 0.02);
      roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, 0.02);
    });
    put(v.body, geo, mat, (x0 + x1) / 2, y - 0.0005, (z0 + z1) / 2, 'base');
  }
}

function buildArm(put, v, L, mat, side) {
  const w = ARM_T;
  const h = L.armTop - L.frameTop;
  const z0 = L.zb + EDGE;
  const z1 = side < 0 ? L.zf - EDGE : L.armEnd;
  const d = z1 - z0;
  const seatLocal = L.seatTop - (L.frameTop + h / 2);
  const geo = upholsteredBlock(w, h, d, {
    radius: 0.02, uv: { wrap: 'z' }, bulgeTop: 0.003, mottle: 0.02, flatSegments: 24,
    ao: (p, n) => {
      const inner = n.x * -side > 0.5;
      if (!inner) return 1 - 0.16 * (1 - smooth01((p.y + h / 2) / 0.05));
      return 1 - 0.38 * (1 - smooth01((p.y - seatLocal + 0.1) / 0.18));
    },
  });
  reshape(geo, (p, rest) => {
    // Softly rounded front top corner and a smaller one at the back.
    roundPlanCorner(p, rest, d / 2, h / 2, 1, 1, 0.06, 'z', 'y');
    roundPlanCorner(p, rest, -d / 2, h / 2, -1, 1, 0.03, 'z', 'y');
    const Y = clamp(rest.y / (h / 2), -1, 1);
    const Z = clamp(rest.z / (d / 2), -1, 1);
    // Padding: the outer panel is a little full in the middle (3 mm).
    if (rest.x * side > w / 2 - 0.008) p.x += side * 0.003 * (1 - Y ** 4) * (1 - Z ** 6);
    // The whole panel leans out a little towards the top.
    p.x += side * FLARE * armFlare(L, rest.y + L.frameTop + h / 2);
  });
  const x = side * (L.xo - EDGE - w / 2);
  put(v.body, geo, mat, x, L.frameTop + h / 2, (z0 + z1) / 2, 'arm', side);
}

function buildBackPanel(put, v, L, mat) {
  const half = L.xIn + 0.01;
  const h = L.backPanelTop - L.frameTop;
  const z0 = L.zb + EDGE + 0.001;
  const t = L.backFace - z0;
  const geo = upholsteredBlock(2 * half, h, t, {
    radius: 0.02, uv: { wrap: 'z' }, mottle: 0.02, flatSegments: 30,
    ao: (p, n) => (n.z > 0.5 ? 1 - 0.45 * (1 - smooth01((p.y + h / 2) / 0.3)) : 1),
  });
  reshape(geo, (p, rest) => {
    // Its ends follow the leaning arms (no slit between back and arm).
    const e = smooth01((Math.abs(rest.x) - (half - 0.06)) / 0.06);
    p.x += Math.sign(rest.x) * FLARE * armFlare(L, rest.y + L.frameTop + h / 2) * e;
  });
  put(v.body, geo, mat, 0, L.frameTop + h / 2, z0 + t / 2, 'frame');
}

// ---------- seats ----------
function seatGeom(L, k) {
  const sl = L.slots[k];
  const a = sl.a + INSET;
  const b = sl.b - INSET;
  const zBack = L.seatBackZ + 0.002;
  // The filled front (+1 cm at mid height) ends flush with the frame front.
  const zFront = (k === 2 ? L.zc : L.zf) - EDGE - 0.004;
  const h = L.cushionH;
  return {
    k, a, b, w: b - a, d: zFront - zBack, h, r: SEAT_R, zBack, zFront,
    cx: (a + b) / 2, cy: L.deckTop + h / 2 + 0.001, cz: (zBack + zFront) / 2,
  };
}

/** Crown of a seat top (rest coordinates); the same for every seat and the chaise. */
function seatCrown(g, rx, rz, dRight = null) {
  // dRight: distance to the right outline when it is not the straight side
  // (the chaise "T" around the arm end): the roll-off follows the real
  // outline, so the top stays smooth across the step.
  const dL = rx + g.w / 2;
  const dR = dRight ?? g.w / 2 - rx;
  const dF = g.d / 2 - rz;
  const dB = rz + g.d / 2;
  const eL = g.k === 0 ? 0.5 : 0.12; // more roll towards an arm / a free side,
  const eR = g.k === 2 ? 0.5 : 0.12; // little towards a neighbour (shallow seam)
  const fx = 1 - eL * (1 - smooth01(dL / 0.2)) - eR * (1 - smooth01(dR / 0.2));
  const fz = 1 - 0.5 * (1 - smooth01(dF / 0.25)) - 0.35 * (1 - smooth01(dB / 0.22));
  // Seat pitch: ~1 cm lower at the back, measured from the back (so the long
  // chaise is pitched exactly like the seats and then runs level).
  return SEAT_CROWN * fx * fz - 0.01 * (1 - smooth01(dB / 0.5));
}

function seatShape(L, g) {
  const { k, w, d, h, r, cx, cy, cz } = g;
  const RL = k === 0 ? 0.03 : k === 2 ? 0.05 : 0.015;
  const RR = k === 2 ? 0.05 : 0.015;
  const sl = L.slots[k];
  return (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, d / 2, -1, 1, RL);
    roundPlanCorner(p, rest, w / 2, d / 2, 1, 1, RR);
    const X = Math.min(1, Math.abs(rest.x) / (w / 2));
    const Y = clamp(rest.y / (h / 2), -1, 1);
    const belly = 1 - Y * Y;
    // Softly filled front and side boxing (pressed flat where a neighbour is).
    const wf = smooth01((rest.z - (d / 2 - r)) / r);
    p.z += 0.01 * belly * (1 - X ** 8) * wf;
    const ws = smooth01((Math.abs(rest.x) - (w / 2 - r)) / r);
    const full = 1 - Y ** 4; // full right up to the top seam
    // Back corners filled square: neighbours meet there without a V opening.
    const wb = 1 - smooth01((rest.z + d / 2) / 0.05);
    p.x += Math.sign(rest.x) * (0.006 + 0.008 * wb) * full * ws;
    // In front of the short arm the chaise cushion widens to the full width of
    // the base (a one-sided "T" cushion that wraps the arm end): the open front
    // of the chaise has no ledge or trough beside the cushion.
    const E = k === 2 ? L.xo - EDGE - 0.003 - sl.b : 0; // + the 6 mm side fill = flush with the base
    const Wd = k === 2 ? smooth01((rest.z + cz - (L.armEnd + 0.002)) / WIDEN_RAMP) : 0;
    const wT = smooth01((rest.y - (h / 2 - r - 0.04)) / (r + 0.04));
    let dRight = null;
    if (k === 2) {
      // Distance to the T outline: the arm side behind the step; in front of
      // it the outer side, the step face or the inner corner of the step.
      const xF = rest.x + cx + E * Wd * ((rest.x + w / 2) / w);
      const zF = rest.z + cz;
      const zA = L.armEnd + 0.002;
      const outer = sl.b + E;
      if (zF < zA) dRight = sl.b - xF;
      else if (xF <= sl.b) dRight = Math.min(outer - xF, Math.hypot(sl.b - xF, zF - zA));
      else dRight = Math.min(outer - xF, zF - zA);
      dRight = Math.max(0, dRight);
    }
    p.y += seatCrown(g, rest.x, rest.z, dRight) * wT;
    p.x += E * Wd * ((rest.x + w / 2) / w);
    const yW = p.y + cy;
    const zW = p.z + cz;
    // Next to a leaning arm the side follows it part of the way.
    const fl = FLARE * armFlare(L, yW) * ARM_FILL;
    const armZ = smooth01((L.armEnd + 0.004 - zW) / 0.014); // 1 along the arm, 0 past its end
    if (k === 0) p.x -= fl * smooth01((-rest.x - (w / 2 - 0.12)) / 0.12);
    if (k === 2) p.x += fl * smooth01((rest.x - (w / 2 - 0.12)) / 0.12) * armZ;
    const xMin = k === 0 ? -armInnerX(L, yW) + 0.002 : sl.a;
    const xMax = k === 2 ? (armZ > 0.001 ? armInnerX(L, yW) - 0.002 + 0.2 * (1 - armZ) : Infinity) : sl.b;
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    const z = pressMin(zW, g.zBack, 0.003);
    p.x = x - cx;
    p.z = z - cz;
  };
}

/** Seat top height at local (x, z), matching seatShape (for the back cushions). */
function seatTopAt(L, k, x, z) {
  const g = seatGeom(L, k);
  const rx = clamp(x - g.cx, -g.w / 2, g.w / 2);
  const rz = clamp(z - g.cz, -g.d / 2, g.d / 2);
  let y = g.cy + g.h / 2 + seatCrown(g, rx, rz);
  const r = g.r;
  const roll = (dist) => (dist >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - dist) ** 2)));
  y -= Math.max(roll(z - g.zBack), roll(g.w / 2 - Math.abs(rx)));
  return y;
}

/**
 * Top seam of a boxed cushion (where the top panel meets the boxing), like
 * geometry.js edgeSeam but sampled every ~2 mm, so it follows fine shape
 * details (the chaise step around the arm end) without kinks.
 */
function topSeam(w, h, d, r) {
  const off = r - r * S45;
  const y = h / 2 - off;
  const a = w / 2 - off;
  const b = d / 2 - off;
  const rc = r * S45;
  const pts = [];
  const step = 0.004;
  const line = (x0, z0, x1, z1) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
    for (let i = 0; i < n; i++) pts.push(new THREE.Vector3(x0 + ((x1 - x0) * i) / n, y, z0 + ((z1 - z0) * i) / n));
  };
  const arc = (cxp, czp, a0) => {
    const n = Math.max(2, Math.ceil((rc * Math.PI) / 2 / step));
    for (let i = 0; i < n; i++) {
      const t = a0 + (i / n) * (Math.PI / 2);
      pts.push(new THREE.Vector3(cxp + rc * Math.cos(t), y, czp + rc * Math.sin(t)));
    }
  };
  line(a, -(b - rc), a, b - rc); arc(a - rc, b - rc, 0);
  line(a - rc, b, -(a - rc), b); arc(-(a - rc), b - rc, Math.PI / 2);
  line(-a, b - rc, -a, -(b - rc)); arc(-(a - rc), -(b - rc), Math.PI);
  line(-(a - rc), -b, a - rc, -b); arc(a - rc, -(b - rc), 1.5 * Math.PI);
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0);
  const length = curve.getLength();
  const geo = new THREE.TubeGeometry(curve, pts.length, SEAM_R, 6, true);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * length, uv.getY(i) * Math.PI * 2 * SEAM_R);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(0.95), 3));
  return geo;
}

function buildSeat(put, v, L, mat, k) {
  const g = seatGeom(L, k);
  const { h, d, w, r, cx, cy, cz } = g;
  // Chaise: fine grid rows where the cushion steps out around the arm end.
  const zStep = L.armEnd + 0.002 - cz;
  const extraZ = [];
  if (k === 2) for (let z = zStep - 0.01; z <= zStep + WIDEN_RAMP + 0.03; z += 0.003) extraZ.push(z);
  const geo = upholsteredBlock(w, h, d, {
    radius: r, radiusBottom: 0.012, radiusBottomPlan: 0.016, uv: { wrap: 'y' },
    extraCoords: { z: extraZ },
    flatSegments: k === 2 ? 40 : 28, seamPullTop: 0.003, seamPullWidth: 0.02,
    unevenness: 0.0012, seed: 3.7 + k * 5.1, mottle: 0.03,
    ao: (p, n) => {
      if (n.y < -0.7) return 0.5;
      let a = 1 - 0.3 * (1 - smooth01((p.y + h / 2) / 0.05));
      if (n.z < -0.5) a *= 0.7;
      if (Math.abs(n.x) > 0.5) a *= 0.82;
      if (n.y > 0.5) a *= 1 - 0.16 * (1 - smooth01((p.z + d / 2) / 0.1));
      return a;
    },
  });
  const shape = seatShape(L, g);
  const before = k === 2 ? geo.attributes.position.array.slice() : null;
  const nBefore = k === 2 ? geo.attributes.normal.array.slice() : null;
  reshape(geo, shape);
  if (before) {
    // The chaise widens around the arm end: re-project the top and bottom
    // panels from their final shape, so the weave runs straight across the
    // step instead of being sheared with it (same metre scale as elsewhere).
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(nBefore[i * 3 + 1]) < 0.7) continue;
      if (Math.abs(uv.getX(i) - before[i * 3]) > 0.003 || Math.abs(uv.getY(i) - before[i * 3 + 2]) > 0.003) continue;
      uv.setXY(i, uv.getX(i) + (pos.getX(i) - before[i * 3]), uv.getY(i) + (pos.getZ(i) - before[i * 3 + 2]));
    }
    uv.needsUpdate = true;
  }
  put(v.body, geo, mat, cx, cy, cz, 'seat', k);
  const seam = topSeam(w, h, d, r);
  reshape(seam, shape);
  put(v.body, seam, mat, cx, cy, cz, 'welt');
}

// ---------- back cushions ----------
function buildBackCushion(put, v, L, mat, k) {
  const sl = L.slots[k];
  const y0 = L.deckTop + 0.003;
  const H = L.backTop - 0.004 - y0;
  const Tb = 0.2; // built thickness; the mapping below sets the real profile
  const w = sl.b - sl.a - 2 * INSET;
  const r = BACK_R;
  const geo = upholsteredBlock(w, H, Tb, {
    radius: r, uv: { wrap: 'z' }, bulgeBack: 0.008,
    flatSegments: 30, seamPullFront: 0.004, seamPullWidth: 0.03,
    unevenness: 0.0012, seed: 60 + k * 4.3, mottle: 0.03,
    ao: (p) => 1 - 0.3 * (1 - smooth01((p.y + H / 2) / 0.3)),
  });
  const cx = (sl.a + sl.b) / 2;
  const cy = y0 + H / 2;
  const lean = 0.14; // front face reclines ~8 degrees
  const frontAt = (y) => L.seatBackZ + 0.004 - lean * (y - L.seatTop);
  const pt = L.backPanelTop;
  const backAt = (y) => (y < pt ? L.backFace + 0.002 : L.backFace + 0.002 - 0.25 * (y - pt) ** 1.15);
  const armL = k === 0;
  const armR = k === 2;
  const g = seatGeom(L, k);
  const yb = g.cy + g.h / 2 + seatCrown(g, 0, -g.d / 2 + 0.03) - 0.01; // seat top at its back
  const shape = (p, rest) => {
    roundPlanCorner(p, rest, -w / 2, H / 2, -1, 1, armL ? 0.06 : 0.045, 'x', 'y');
    roundPlanCorner(p, rest, w / 2, H / 2, 1, 1, armR ? 0.06 : 0.045, 'x', 'y');
    const y = rest.y + cy;
    const Xs = clamp(rest.x / (w / 2), -1, 1);
    const Xa = Math.abs(Xs);
    const Y = clamp(rest.y / (H / 2), -1, 1);
    const t = (rest.z + Tb / 2) / Tb;
    const thin = 1 - 0.35 * smooth01((Y - 0.35) / 0.65) ** 2;
    let z = backAt(y) + Math.min(1, t) * (frontAt(y) - backAt(y)) * thin;
    const tc = clamp(t, 0, 1) * 2 - 1;
    p.y -= (tc > 0 ? 0.01 : 0.015) * tc * tc * smooth01((Y - 0.75) / 0.25);
    // Filled front, growing from the seat line upwards (leans onto the seat
    // without a pocket); full right up to the neighbour, a little less at an arm.
    const wf = smooth01((rest.z - (Tb / 2 - r)) / r);
    const ramp = smooth01((y - (yb - 0.005)) / 0.14);
    const fill = 1 + 0.06 * Math.sin(rest.x * 7 + k * 1.9) * Math.sin(rest.y * 5 + 0.7);
    const atArm = (Xs < 0 && armL) || (Xs > 0 && armR);
    z += 0.055 * (1 - (atArm ? 0.3 : 0.12) * Xa ** 6) * (1 - Y * Y) * ramp * wf * fill;
    // Delicate natural folds: two soft, shallow creases towards the upper
    // corners (a couple of millimetres, fixed per cushion).
    z += 0.0016 * Math.sin(Xs * 8.5 + Y * 5.5 + k * 1.3) * smooth01((Xa - 0.35) / 0.5) * smooth01((Y + 0.1) / 0.6) * wf;
    const pressed = pressMax(z, L.seatBackZ - 0.0005, 0.005);
    z = pressed + (z - pressed) * smooth01((y - (yb + 0.004)) / 0.05);
    // Sides: snug against the leaning arm, side by side with the neighbour.
    const fl = FLARE * armFlare(L, y);
    if (armL) p.x -= fl * smooth01((-rest.x - (w / 2 - 0.1)) / 0.1);
    if (armR) p.x += fl * smooth01((rest.x - (w / 2 - 0.1)) / 0.1);
    // Filled sides: the boxing of neighbouring cushions meets along its whole
    // depth (pressed to the slot line below), so no gap shows between them.
    const ws = smooth01((Xa - 0.9) / 0.1);
    if (!atArm) p.x += Math.sign(rest.x) * 0.006 * ws * (1 - Y ** 4);
    const xMin = armL ? -armInnerX(L, y) + 0.002 : sl.a;
    const xMax = armR ? armInnerX(L, y) - 0.002 : sl.b;
    const x = pressMax(pressMin(p.x + cx, xMin, 0.003), xMax, 0.003);
    // Settle onto the seat where the face reaches over it.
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
  put(v.body, geo, mat, cx, cy, 0, 'back', k);
  // Fine seam around the front panel, moved by the same shape.
  const off = r - r * S45;
  const seam = piping(w / 2 - off, H / 2 - off, r * S45, 'x', 'y', 'z', Tb / 2 - off, SEAM_R);
  reshape(seam, shape);
  put(v.body, seam, mat, cx, cy, 0, 'welt');
}

export function buildFormaCorner(v, L, mat) {
  const put = placer(v, L);
  buildBase(put, v, L, mat);
  buildArm(put, v, L, mat, -1);
  buildArm(put, v, L, mat, 1);
  buildBackPanel(put, v, L, mat);
  for (const k of [0, 1, 2]) buildSeat(put, v, L, mat, k);
  for (const k of [0, 1, 2]) buildBackCushion(put, v, L, mat, k);
}

// ---------- dev check (?devshot=1) ----------
/** Real joints after all deformations, in mm (local x: chaise on +x). */
export function measureFormaCorner(v) {
  const L = v.layout;
  const s = L.chaiseSide;
  v.sofa.updateMatrixWorld(true);
  const parts = { seat: [], back: [], arm: {}, base: [], rails: [], blocks: [] };
  v.body.traverse((o) => {
    if (!o.isMesh) return;
    const t = o.userData.formaPart;
    if (t === 'seat') parts.seat[o.userData.index] = o;
    if (t === 'back') parts.back[o.userData.index] = o;
    if (t === 'arm') parts.arm[o.userData.index] = o;
    if (t === 'base') parts.base.push(o);
  });
  v.legs.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.formaPart === 'frame-wood') parts.rails.push(o);
  });
  const ray = new THREE.Raycaster();
  // Local coordinates in, local coordinates out.
  const hit = (mesh, o, d) => {
    const list = Array.isArray(mesh) ? mesh : [mesh];
    ray.set(new THREE.Vector3(s * o[0], o[1], o[2]), new THREE.Vector3(s * d[0], d[1], d[2]).normalize());
    const h = ray.intersectObjects(list, false)[0]?.point;
    return h ? { x: s * h.x, y: h.y, z: h.z } : null;
  };
  const mm = (m) => (m == null || Number.isNaN(m) ? null : Math.round(m * 10000) / 10);
  const out = { seats: {}, seams: {}, arms: {}, backs: {}, contact: {}, legs: {} };
  const zMid = (L.seatBackZ + L.zf) / 2;
  for (const k of [0, 1, 2]) {
    const c = L.slots[k];
    const xc = (c.a + c.b) / 2;
    const top = hit(parts.seat[k], [xc, 5, zMid], [0, -1, 0]);
    const bot = hit(parts.seat[k], [xc, -5, zMid], [0, 1, 0]);
    out.seats[k] = { onBase: mm(bot.y - L.deckTop), topAboveFloor: mm(top.y) };
  }
  out.seats.chaiseMeshes = parts.seat.filter((m, i) => i === 2 && m).length;
  const ch = parts.seat[2];
  const chx = (L.slots[2].a + L.slots[2].b) / 2;
  out.seats.chaiseLength = mm(hit(ch, [chx, L.deckTop + 0.08, 5], [0, 0, -1]).z - hit(ch, [chx, L.deckTop + 0.08, -5], [0, 0, 1]).z);
  out.seats.chaiseTopFrontHalf = mm(hit(ch, [chx, 5, L.zc - 0.4], [0, -1, 0]).y);
  out.seats.chaiseTopAtSeatDepth = mm(hit(ch, [chx, 5, zMid], [0, -1, 0]).y);
  // Seams between seat 0 | 1 and seat 1 | chaise.
  for (const k of [1, 2]) {
    const xs = (L.slots[k - 1].b + L.slots[k].a) / 2;
    const A = parts.seat[k - 1];
    const B = parts.seat[k];
    const res = {};
    for (const [name, y] of [['mid', L.deckTop + 0.08], ['upper', L.deckTop + 0.14]]) {
      const ha = hit(A, [xs - 0.3, y, zMid], [1, 0, 0]);
      const hb = hit(B, [xs + 0.3, y, zMid], [-1, 0, 0]);
      // Rays from inside each cushion outwards would hit its own far side;
      // shoot from the seam outwards instead.
      const ea = hit(A, [xs, y, zMid], [-1, 0, 0]);
      const eb = hit(B, [xs, y, zMid], [1, 0, 0]);
      res[name] = ea && eb ? mm(eb.x - ea.x) : null;
      void ha; void hb;
    }
    // Groove: lowest top surface across the seam vs the crowns 15 cm away.
    let low = Infinity;
    for (let dx = -0.04; dx <= 0.04; dx += 0.002) {
      const m = dx < 0 ? A : B;
      const h = hit([A, B], [xs + dx, 5, zMid], [0, -1, 0]);
      if (h && h.y < low) low = h.y;
      void m;
    }
    const crown = Math.min(hit(A, [xs - 0.15, 5, zMid], [0, -1, 0]).y, hit(B, [xs + 0.15, 5, zMid], [0, -1, 0]).y);
    res.groove = mm(crown - low);
    // Deep opening at the back corners: run of > 6 mm along the seam line.
    let open = 0;
    for (let z = L.seatBackZ + 0.004; z < L.seatBackZ + 0.1; z += 0.002) {
      const ea = hit(A, [xs, L.deckTop + 0.1, z], [-1, 0, 0]);
      const eb = hit(B, [xs, L.deckTop + 0.1, z], [1, 0, 0]);
      if (ea && eb && eb.x - ea.x > 0.006) open += 1;
    }
    res.backCornerOpenSamples = open;
    out.seams[`${k - 1}|${k}`] = res;
  }
  // Seat against the arms (left arm; chaise arm).
  for (const [k, side, z] of [[0, -1, zMid], [2, 1, (L.seatBackZ + L.armEnd) / 2]]) {
    const arm = parts.arm[side];
    const res = {};
    for (const [name, y] of [['mid', L.deckTop + 0.08], ['top', L.seatTop - 0.02]]) {
      // Seat side seen from inside the arm, arm face seen from the seat.
      const ea = hit(parts.seat[k], [side * (L.xIn + 0.03), y, z], [-side, 0, 0]);
      const eb = hit(arm, [side * (L.xIn - 0.2), y, z], [side, 0, 0]);
      res[name] = ea && eb ? mm(side * (eb.x - ea.x)) : null;
    }
    out.arms[k] = res;
  }
  // Back cushions: neighbours, trench, contact with the seat.
  for (const k of [1, 2]) {
    const xs = (L.slots[k - 1].b + L.slots[k].a) / 2;
    const A = parts.back[k - 1];
    const B = parts.back[k];
    const res = {};
    for (const dy of [0.05, 0.15, 0.3]) {
      const y = L.seatTop + dy;
      const zc = hit(A, [xs - 0.2, y, 5], [0, 0, -1])?.z;
      if (zc == null) continue;
      const ea = hit(A, [xs, y, zc - 0.05], [-1, 0, 0]);
      const eb = hit(B, [xs, y, zc - 0.05], [1, 0, 0]);
      res[`gap${Math.round(dy * 100)}cm`] = ea && eb ? mm(eb.x - ea.x) : null;
      // Depth of the V between the two fronts, 3 mm from the seam line.
      const zs = Math.min(hit(A, [xs - 0.003, y, 5], [0, 0, -1])?.z ?? L.backFace, hit(B, [xs + 0.003, y, 5], [0, 0, -1])?.z ?? L.backFace);
      res[`vDepth${Math.round(dy * 100)}cm`] = mm(zc - zs);
    }
    out.backs[`${k - 1}|${k}`] = res;
  }
  for (const k of [0, 1, 2]) {
    const sl = L.slots[k];
    const bk = parts.back[k];
    const seat = parts.seat[k];
    const res = {};
    for (const [name, x] of [['centre', (sl.a + sl.b) / 2], ['side', sl.a + 0.05], ['otherSide', sl.b - 0.05]]) {
      const topBack = hit(seat, [x, 5, L.seatBackZ + 0.004], [0, -1, 0]).y;
      const f = (dy) => hit(bk, [x, topBack + dy, 5], [0, 0, -1])?.z;
      res[name] = {
        seatRearGap: mm(hit(seat, [x, L.deckTop + 0.07, -5], [0, 0, 1]).z - hit(bk, [x, L.deckTop + 0.07, 5], [0, 0, -1]).z),
        faceOverSeatAt1cm: mm(f(0.01) - (L.seatBackZ + 0.002)),
        faceOverSeatAt5cm: mm(f(0.05) - (L.seatBackZ + 0.002)),
      };
    }
    const pos = bk.geometry.attributes.position;
    const pv = new THREE.Vector3();
    let clear = Infinity;
    for (let n = 0; n < pos.count; n += 2) {
      pv.fromBufferAttribute(pos, n).applyMatrix4(bk.matrixWorld);
      const lx = s * pv.x;
      if (pv.z <= L.seatBackZ + 0.0025 || lx < sl.a + 0.004 || lx > sl.b - 0.004) continue;
      const ys = hit(seat, [lx, 5, pv.z], [0, -1, 0])?.y;
      if (ys != null && pv.y < ys + 0.05) clear = Math.min(clear, pv.y - ys);
    }
    res.minClearanceOverSeat = clear === Infinity ? null : mm(clear);
    out.contact[k] = res;
  }
  // Legs: every leg top is covered by the frame (rail or block) right above it.
  const wood = [...parts.rails, ...parts.blocks];
  L.supportsLocal.forEach((p, i) => {
    const probes = [[0, 0], [0.018, 0], [-0.018, 0], [0, 0.018], [0, -0.018]];
    const covered = probes.map(([dx, dz]) => {
      const h = hit(wood, [p.x + dx, L.legHeightM - 0.003, p.z + dz], [0, 1, 0]);
      return h ? mm(h.y - L.legHeightM) : null;
    });
    out.legs[i] = covered;
  });
  out.heights = {
    seatTop: mm(L.seatTop), armTop: mm(L.armTop), backTop: mm(L.backTop), deckTop: mm(L.deckTop),
    frameBottom: mm(L.legHeightM), frameTop: mm(L.frameTop),
  };
  return out;
}
