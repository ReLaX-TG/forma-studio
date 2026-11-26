// Living and dining furniture of the Forma collection (catalogue v8):
// coffee tables, storage, a dining table, three chairs and three poufs.
//
// Every piece is built from parts at their real size (metres) from the
// catalogue dimensions of the chosen configuration. Nothing is made by scaling
// another model: a longer bench gets a longer cushion and longer rails, while
// leg sections, panel and top thicknesses, seams and texture scale stay true.
// UVs are in metres; wood grain runs along each member (v), stone continues
// over the edge of a top as on a cut slab ("fold" projection).
import * as THREE from 'three';
import { upholsteredBlock, edgeSeam, turnedLeg, taperedLeg, smoothNormals } from './geometry.js';

const PIPING_R = 0.002; // v12: thin welt (was 3.2 mm), as on Forma Corner

function smoothstep(a, b, x) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------- outlines (closed, in the x-z plane) ----------
export function circle(r, n = 120) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

/** |x/a|^p + |z/b|^p = 1: p = 2 ellipse, larger p = softer, fuller oval. */
export function superellipse(a, b, p, n = 160) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    pts.push([a * Math.sign(c) * Math.abs(c) ** (2 / p), b * Math.sign(s) * Math.abs(s) ** (2 / p)]);
  }
  return pts;
}

export function roundedRect(w, d, r, perCorner = 12) {
  const pts = [];
  const hx = w / 2 - r;
  const hz = d / 2 - r;
  const corners = [[hx, hz, 0], [-hx, hz, Math.PI / 2], [-hx, -hz, Math.PI], [hx, -hz, 1.5 * Math.PI]];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= perCorner; i++) {
      const a = a0 + (i / perCorner) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  }
  return pts;
}

// ---------- slab: a top or panel with a real thickness and eased edges ----------
/**
 * Extruded outline from y = 0 to y = t. The edge is eased with a quarter
 * round of radius rTop at the top and rBottom at the bottom. UVs ("fold"):
 * the top is projected flat (x, z) and the pattern continues over the edge
 * and down the side, so stone veins and wood grain run on round the edge.
 * uvSwap: (z, x) instead (grain along x for wood, see sofa3d legMaterial).
 * planks: width (m) of glued strips across the grain; each strip samples a
 * different part of the texture (no visible repetition on long tops).
 */
export function slab(outline, t, { rTop = 0.008, rBottom = 0.003, arc = 6, uvSwap = false, planks = 0, seed = 0 } = {}) {
  const n = outline.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x1, z1] = outline[i];
    const [x2, z2] = outline[(i + 1) % n];
    area += x1 * z2 - x2 * z1;
  }
  const sgn = area > 0 ? 1 : -1;
  const N = outline.map((_, i) => {
    const [ax, az] = outline[(i - 1 + n) % n];
    const [bx, bz] = outline[(i + 1) % n];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    return [sgn * dz / len, -sgn * dx / len];
  });
  // Edge profile, top to bottom: [offset along N, y, normal-h, normal-y].
  const prof = [];
  for (let k = 0; k <= arc; k++) {
    const phi = (Math.PI / 2) * (1 - k / arc);
    prof.push([-rTop + rTop * Math.cos(phi), t - rTop + rTop * Math.sin(phi), Math.cos(phi), Math.sin(phi)]);
  }
  for (let k = 0; k <= arc; k++) {
    const phi = -(Math.PI / 2) * (k / arc);
    prof.push([-rBottom + rBottom * Math.cos(phi), rBottom + rBottom * Math.sin(phi), Math.cos(phi), Math.sin(phi)]);
  }
  const sArc = [0];
  for (let j = 1; j < prof.length; j++) sArc.push(sArc[j - 1] + Math.hypot(prof[j][0] - prof[j - 1][0], prof[j][1] - prof[j - 1][1]));
  const sTotal = sArc[sArc.length - 1];

  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const rand = (k) => {
    const s = Math.sin(k * 91.7 + seed * 13.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const pushUV = (x, z) => {
    let u = uvSwap ? z : x;
    let v = uvSwap ? x : z;
    if (planks > 0) {
      const strip = Math.floor(((uvSwap ? z : x) + 50) / planks);
      u += rand(strip) * 0.37;
      v += rand(strip + 17) * 0.61;
    }
    uv.push(u + seed * 0.131, v + seed * 0.297);
  };
  const capStart = (y, offset, up, sExtra) => {
    const base = pos.length / 3;
    const contour = [];
    for (let i = 0; i < n; i++) {
      const x = outline[i][0] + N[i][0] * offset;
      const z = outline[i][1] + N[i][1] * offset;
      contour.push(new THREE.Vector2(x, z));
      pos.push(x, y, z);
      nor.push(0, up ? 1 : -1, 0);
      if (up) pushUV(x, z);
      else pushUV(x + sExtra * 2, -z);
    }
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [a, b, c] of tris) {
      // Winding so the face normal points up (top) or down (bottom).
      const ax = contour[a].x; const az = contour[a].y;
      const cross = (contour[b].x - ax) * (contour[c].y - az) - (contour[b].y - az) * (contour[c].x - ax);
      const faceUp = cross < 0; // (x, z) plane: right-handed with y up
      if (faceUp === up) idx.push(base + a, base + b, base + c);
      else idx.push(base + a, base + c, base + b);
    }
  };
  capStart(t, -rTop, true, 0);
  // Edge band.
  const bandBase = pos.length / 3;
  for (let i = 0; i < n; i++) {
    const [ox, oz] = outline[i];
    const [nx, nz] = N[i];
    for (let j = 0; j < prof.length; j++) {
      const [o, y, nh, ny] = prof[j];
      pos.push(ox + nx * o, y, oz + nz * o);
      const l = Math.hypot(nh, ny) || 1;
      nor.push(nx * nh / l, ny / l, nz * nh / l);
      // Fold: continue the top projection over the edge.
      pushUV(ox - nx * rTop + nx * sArc[j], oz - nz * rTop + nz * sArc[j]);
    }
  }
  const rows = prof.length;
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    for (let j = 0; j < rows - 1; j++) {
      const a = bandBase + i * rows + j;
      const b = bandBase + i2 * rows + j;
      const c = bandBase + i2 * rows + j + 1;
      const d = bandBase + i * rows + j + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  capStart(0, -rBottom, false, sTotal);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  orientBand(geo, bandBase, n * rows);
  geo.computeBoundingSphere();
  return geo;
}

/** Make the band triangles face along their stored normals (outline direction may vary). */
function orientBand(geo, start, count) {
  const p = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const index = geo.index.array;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const f = new THREE.Vector3();
  const vn = new THREE.Vector3();
  for (let k = 0; k < index.length; k += 3) {
    const i0 = index[k];
    if (i0 < start || i0 >= start + count) continue;
    a.fromBufferAttribute(p, index[k]);
    b.fromBufferAttribute(p, index[k + 1]);
    c.fromBufferAttribute(p, index[k + 2]);
    f.subVectors(b, a).cross(c.clone().sub(a));
    vn.fromBufferAttribute(nrm, i0);
    if (f.dot(vn) < 0) {
      const tmp = index[k + 1];
      index[k + 1] = index[k + 2];
      index[k + 2] = tmp;
    }
  }
}

/** Cyclic axis change: local (x, y, z) -> world (y, z, x). Keeps handedness. */
function cycleAxes(geo) {
  for (const name of ['position', 'normal']) {
    const a = geo.attributes[name];
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i);
      const y = a.getY(i);
      const z = a.getZ(i);
      a.setXYZ(i, y, z, x);
    }
    a.needsUpdate = true;
  }
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Vertical panel in the z-y plane, `th` thick along x, standing on y = 0:
 * a rounded-rectangle outline `w` wide (z) and `h` high, eased edges.
 * Wood grain runs vertically.
 */
function panelZY(w, h, th, corner, seed) {
  const geo = slab(roundedRect(w, h, corner), th, { rTop: Math.min(0.012, th * 0.3), rBottom: Math.min(0.012, th * 0.3), seed });
  geo.translate(0, -th / 2, h / 2); // outline x -> z, outline z -> y (after cycling): bottom at 0
  return cycleAxes(geo);
}

/** Rounded bar (box) with metric UVs and the grain along `grain`. */
function bar(w, h, d, { r = 0.003, grain = 'x', seed = 0, segs = 2 } = {}) {
  const geo = upholsteredBlock(w, h, d, { radius: r, uv: { wrap: grain }, mottle: 0, arcSegments: 3, flatSegments: segs });
  shiftUV(geo, seed);
  return geo;
}

function shiftUV(geo, seed) {
  if (!seed) return geo;
  const uv = geo.attributes.uv;
  const du = (Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const dv = (Math.sin(seed * 78.233) * 12543.123) % 1;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + du * 0.5, uv.getY(i) + dv * 0.7);
  return geo;
}

/** Move vertices (fn(p) in place), then rebuild smooth normals. */
function deform(geo, fn) {
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    fn(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  p.needsUpdate = true;
  smoothNormals(geo);
  geo.computeBoundingSphere();
  return geo;
}

/** Plan of a seat or base that fits into a curved back: behind cz, the outline follows a circle of radius rIn. */
function fitIntoCurve(geo, cz, rIn) {
  return deform(geo, (p) => {
    if (p.z >= cz) return;
    const dz = p.z - cz;
    const r = Math.hypot(p.x, dz);
    if (r > rIn) {
      const k = rIn / r;
      p.x *= k;
      p.z = cz + dz * k;
    }
  });
}

/** Thin round metal rod / leg with a small foot cap (height h, radius r). */
function rod(h, r) {
  return turnedLeg([[0, 0], [r + 0.0012, 0], [r + 0.0016, 0.0014], [r + 0.0016, 0.008], [r, 0.0105], [r, h], [0, h]]);
}

// ---------- layout ----------
export function furnitureLayout(c) {
  const W = c.widthCm / 100;
  const D = c.depthCm / 100;
  const H = c.heightCm / 100;
  return {
    family: 'furniture', model: c.model, style: c.model, c, W, D, H,
    backTop: H,
    // Low pieces are aimed a little above their middle, tall ones at mid-height.
    viewTargetY: H * (H > 1 ? 0.5 : 0.45),
    bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2, top: H },
    // Wide, shallow pieces must fit at every angle of the presentation turn.
    turntableFit: true,
  };
}

// ---------- builders ----------
const BUILDERS = {
  'table-round'(add, L, M) {
    const R = L.W / 2;
    const t = 0.04;
    const H = L.H;
    add(slab(circle(R), t, { rTop: 0.014, rBottom: 0.006, uvSwap: true, planks: 0.12, seed: 1 }), M.wood, 0, H - t, 0);
    // One solid pedestal: a wider foot disc, a column and a mounting collar.
    const rc = R >= 0.45 ? 0.19 : 0.165;
    const rf = rc + 0.07;
    const yTop = H - t + 0.002;
    add(turnedLeg([[0, 0], [rf - 0.006, 0], [rf, 0.005], [rf, 0.018], [rf - 0.008, 0.026], [rc + 0.006, 0.032], [rc, 0.045],
      [rc, yTop - 0.03], [rc + 0.01, yTop - 0.014], [rc + 0.01, yTop], [0, yTop]]), M.wood, 0, yTop / 2, 0);
  },

  'table-oval'(add, L, M) {
    const t = 0.03;
    const H = L.H;
    add(slab(superellipse(L.W / 2, L.D / 2, 2.3), t, { rTop: 0.008, rBottom: 0.004, seed: 2 }), M.stone, 0, H - t, 0);
    // Two sculpted wooden supports with generously rounded corners, set in
    // from the ends of the top; each carries the top along its whole width.
    const w = L.D * 0.62;
    const h = H - t + 0.002;
    for (const side of [-1, 1]) {
      add(panelZY(w, h, 0.06, 0.11, side + 3), M.wood, side * L.W * 0.27, 0, 0);
    }
  },

  'table-nest'(add, L, M) {
    // Two tables: big (Ø 70, 42 high, 4 legs) and small (Ø 50, 36 high, 3 legs)
    // that slides 20 cm under it. Leg angles are chosen so the small top
    // never meets a leg of the big table (checked in the browser tests).
    const pieces = [
      { cx: -0.18, R: 0.35, H: 0.42, legR: 0.27, angles: [45, 135, 225, 315] },
      { cx: 0.22, R: 0.25, H: 0.36, legR: 0.19, angles: [60, 180, 300] },
    ];
    const t = 0.02;
    const wood = M.topKind === 'wood';
    pieces.forEach((p, k) => {
      add(slab(circle(p.R), t, { rTop: 0.006, rBottom: 0.003, uvSwap: wood, planks: wood ? 0.1 : 0, seed: 5 + k }), M.top, p.cx, p.H - t, 0);
      const yUnder = p.H - t;
      // A ring under the top joins the legs (and is what the top is fixed to).
      const ring = new THREE.TorusGeometry(p.legR, 0.0065, 10, 120);
      ring.rotateX(Math.PI / 2);
      add(ring, M.metal, p.cx, yUnder - 0.0065, 0);
      for (const deg of p.angles) {
        const a = THREE.MathUtils.degToRad(deg);
        add(rod(yUnder + 0.001, 0.008), M.metal, p.cx + p.legR * Math.cos(a), (yUnder + 0.001) / 2, p.legR * Math.sin(a));
      }
    });
  },

  media(add, L, M, c) {
    const W = L.W;
    const D = L.D;
    const lift = c.opts.base.lift_cm / 100;
    const h = 0.42;
    const t = 0.018;
    const y0 = lift;
    const g = 0.003; // shadow gap around doors
    const wood = M.wood;
    add(bar(W, t, D, { grain: 'x', seed: 11 }), wood, 0, y0 + h - t / 2, 0);
    add(bar(W, t, D, { grain: 'x', seed: 12 }), wood, 0, y0 + t / 2, 0);
    for (const s of [-1, 1]) add(bar(t, h - 2 * t, D, { grain: 'y', seed: 13 + s }), wood, s * (W / 2 - t / 2), y0 + h / 2, 0);
    add(bar(W - 2 * t, h - 2 * t, 0.008, { grain: 'y', r: 0.001, seed: 15 }), wood, 0, y0 + h / 2, -D / 2 + 0.016);
    // Open centre bay with one shelf; doors on both sides.
    const bay = W >= 1.8 ? 0.56 : 0.48;
    for (const s of [-1, 1]) add(bar(t, h - 2 * t, D - 0.022, { grain: 'y', seed: 16 + s }), wood, s * (bay / 2 + t / 2), y0 + h / 2, 0.011);
    add(bar(bay, t, D - 0.04, { grain: 'x', seed: 18 }), wood, 0, y0 + h / 2, 0.012);
    const zone = W / 2 - t - (bay / 2 + t);
    const perSide = c.opts.width.doors / 2;
    const dw = (zone - (perSide + 1) * g) / perSide;
    const dh = h - 2 * t - 2 * g;
    const front = M.paint || wood;
    const handle = c.opts.handles.handle;
    for (const s of [-1, 1]) {
      for (let k = 0; k < perSide; k++) {
        const xIn = bay / 2 + t + g + k * (dw + g); // inner edge of this door (towards the centre)
        const xc = s * (xIn + dw / 2);
        add(bar(dw, dh, 0.018, { grain: 'x', r: 0.0015, seed: 20 + k + (s > 0 ? 5 : 0) }), front, xc, y0 + h / 2, D / 2 - 0.0095);
        // Handle at the opening edge: next to the bay (one door per side) or
        // where a pair of doors meets.
        const openInner = perSide === 1 || k === 0;
        const xh = s * (openInner ? xIn + 0.035 : xIn + dw - 0.035);
        if (handle === 'wood-pull') {
          add(bar(0.022, 0.07, 0.02, { grain: 'y', r: 0.008, seed: 30 + k }), wood, xh, y0 + h / 2, D / 2 + 0.01);
        } else if (handle === 'metal-bar') {
          add(bar(0.011, 0.16, 0.011, { r: 0.004 }), M.black, xh, y0 + h / 2, D / 2 + 0.017);
          for (const dy of [-0.065, 0.065]) {
            const post = new THREE.CylinderGeometry(0.0035, 0.0035, 0.014, 12);
            post.rotateX(Math.PI / 2);
            add(post, M.black, xh, y0 + h / 2 + dy, D / 2 + 0.006);
          }
        }
      }
    }
    // Base.
    const base = c.opts.base.base;
    if (base === 'plinth') {
      add(bar(W - 0.08, lift + 0.002, D - 0.08, { grain: 'x', r: 0.002, seed: 40 }), wood, 0, (lift + 0.002) / 2, 0);
    } else {
      const pts = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      if (c.supports.count >= 6) pts.push([0, -1], [0, 1]);
      for (const [sx, sz] of pts) {
        const hh = lift + 0.004;
        const leg = base === 'metal-legs'
          ? turnedLeg([[0, 0], [0.0094, 0], [0.0099, 0.0014], [0.0099, 0.0105], [0.0086, 0.0122], [0.0086, hh - 0.006], [0.019, hh - 0.004], [0.019, hh], [0, hh]])
          : taperedLeg(hh, 0.021, 0.013);
        add(leg, base === 'metal-legs' ? M.black : wood, sx * (W / 2 - 0.07), hh / 2, sz * (D / 2 - 0.07));
      }
    }
  },

  shelf(add, L, M, c) {
    const W = L.W;
    const H = L.H;
    const D = L.D;
    const n = c.opts.sections.bays;
    const t = 0.018;
    const ts = 0.024;
    const glide = 0.01;
    const bw = (W - (n + 1) * t) / n;
    const levels = H < 1.3 ? 3 : H < 2 ? 5 : 6;
    for (let i = 0; i <= n; i++) {
      const x = -W / 2 + t / 2 + i * (bw + t);
      add(bar(t, H - glide, D, { grain: 'y', r: 0.002, seed: 50 + i, segs: 3 }), M.wood, x, glide + (H - glide) / 2, 0);
      for (const sz of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.0085, 0.009, glide + 0.001, 20), M.black, x, (glide + 0.001) / 2, sz * (D / 2 - 0.04));
      }
    }
    const yBottom = glide + 0.06; // underside of the bottom shelf (kick rail below)
    const yTopShelf = H - ts; // underside of the top shelf
    const step = (yTopShelf - (yBottom + ts)) / levels;
    for (let j = 0; j < n; j++) {
      const x = -W / 2 + t + bw / 2 + j * (bw + t);
      const sw = bw + 0.001;
      const shelfYs = [yBottom + ts / 2, yTopShelf + ts / 2];
      for (let k = 1; k < levels; k++) shelfYs.push(yBottom + ts + k * step - ts / 2);
      shelfYs.forEach((y, k) => add(bar(sw, ts, D, { grain: 'x', r: 0.002, seed: 60 + j * 9 + k }), M.wood, x, y, 0));
      add(bar(sw, 0.06, t, { grain: 'x', r: 0.0015, seed: 70 + j }), M.wood, x, glide + 0.03, D / 2 - t / 2 - 0.015);
      add(bar(sw, 0.08, 0.016, { grain: 'x', r: 0.0015, seed: 80 + j }), M.wood, x, yTopShelf - 0.04, -D / 2 + 0.008);
      if (c.opts.layout.closed) {
        // Closed bottom module: back panel and two doors with 3 mm gaps.
        const y1 = yBottom + ts;
        const y2 = yBottom + ts + step - ts;
        const mh = y2 - y1;
        const g = 0.003;
        add(bar(sw, mh, 0.006, { grain: 'y', r: 0.001, seed: 90 + j }), M.wood, x, y1 + mh / 2, -D / 2 + 0.003);
        const dw = (bw - 3 * g) / 2;
        for (const s of [-1, 1]) {
          add(bar(dw, mh - 2 * g, 0.018, { grain: 'y', r: 0.0015, seed: 95 + j * 2 + s }), M.wood, x + s * (g / 2 + dw / 2), y1 + mh / 2, D / 2 - 0.0095);
        }
      }
    }
  },

  dining(add, L, M, c) {
    const W = L.W;
    const D = L.D;
    const H = L.H;
    const t = 0.03;
    const wood = M.topKind === 'wood';
    const outline = c.opts.shape.shape === 'oval' ? superellipse(W / 2, D / 2, 2.8, 200) : roundedRect(W, D, 0.05);
    add(slab(outline, t, { rTop: 0.01, rBottom: 0.005, uvSwap: wood, planks: wood ? 0.15 : 0, seed: 4 }), M.top, 0, H - t, 0);
    const yUnder = H - t;
    if (c.opts.base.base === 'four-legs') {
      const lx = W / 2 - 0.12;
      const lz = D / 2 - 0.09;
      const lh = yUnder + 0.002;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        // Square leg, slightly tapered towards the floor.
        const leg = deform(bar(0.06, lh, 0.06, { grain: 'y', r: 0.004, seed: 100 + sx + 3 * sz, segs: 4 }), (p) => {
          const k = 0.75 + 0.25 * (p.y + lh / 2) / lh;
          p.x *= k;
          p.z *= k;
        });
        add(leg, M.wood, sx * lx, lh / 2, sz * lz);
      }
      // Apron: 8 cm rails set 1 cm in from the leg faces; 64 cm clear below.
      for (const sz of [-1, 1]) add(bar(2 * lx - 0.05, 0.08, 0.02, { grain: 'x', seed: 110 + sz }), M.wood, 0, yUnder - 0.04, sz * (lz + 0.01));
      for (const sx of [-1, 1]) add(bar(0.02, 0.08, 2 * lz - 0.05, { grain: 'z', seed: 112 + sx }), M.wood, sx * (lx + 0.01), yUnder - 0.04, 0);
    } else {
      // Two panel supports well in from the ends, on wide feet, under cleats,
      // joined by a beam under the middle of the top.
      const px = W / 2 - 0.38;
      const footL = D * 0.72;
      for (const s of [-1, 1]) {
        add(bar(0.09, 0.05, footL, { grain: 'z', r: 0.012, seed: 120 + s }), M.wood, s * px, 0.025, 0);
        add(bar(0.08, 0.05, footL, { grain: 'z', r: 0.01, seed: 122 + s }), M.wood, s * px, yUnder - 0.025, 0);
        add(panelZY(D * 0.42, yUnder - 0.1 + 0.004, 0.07, 0.05, 124 + s), M.wood, s * px, 0.048, 0);
      }
      add(bar(2 * px, 0.07, 0.05, { grain: 'x', seed: 126 }), M.wood, 0, yUnder - 0.035, 0);
    }
  },

  'chair-wood'(add, L, M) {
    // Front legs, raked back posts, seat frame, padded seat, curved back rail.
    const fz = 0.2;
    const bz = -0.185;
    const fx = 0.2125; // front legs
    const bx = 0.205; // back posts
    const sx = (fx + bx) / 2; // side rails and stretchers (their ends sit in the legs)
    const lean = 0.045; // the back posts lean 4.5 cm back over their height
    const postH = 0.787;
    for (const s of [-1, 1]) {
      add(turnedLeg([[0, 0], [0.0118, 0], [0.0122, 0.002], [0.0168, 0.405], [0.0164, 0.41], [0, 0.41]]), M.wood, s * fx, 0.205, fz);
      const len = Math.hypot(postH, lean);
      const post = turnedLeg([[0, 0], [0.0118, 0], [0.0122, 0.002], [0.0165, 0.4], [0.0125, len - 0.003], [0.012, len], [0, len]]);
      const m = add(post, M.wood, s * bx, postH / 2 + 0.0008, bz - lean / 2);
      m.rotation.x = -Math.atan2(lean, postH);
      // Side stretcher between the legs.
      const stLen = fz - bz - 0.004;
      const st = metricCylinderUV(new THREE.CylinderGeometry(0.0085, 0.0085, stLen, 16), 0.0085, stLen);
      st.rotateX(Math.PI / 2);
      add(st, M.wood, s * sx, 0.16, (fz + bz) / 2 - 0.002);
    }
    const postZ = (y) => bz - lean * (y / postH);
    // Seat frame (apron) and seat board.
    add(bar(2 * fx - 0.02, 0.05, 0.02, { grain: 'x', seed: 131 }), M.wood, 0, 0.38, fz);
    add(bar(2 * bx - 0.02, 0.05, 0.02, { grain: 'x', seed: 132 }), M.wood, 0, 0.38, postZ(0.38));
    for (const s of [-1, 1]) add(bar(0.02, 0.05, fz - postZ(0.38), { grain: 'z', seed: 133 + s }), M.wood, s * sx, 0.38, (fz + postZ(0.38)) / 2);
    add(bar(0.42, 0.012, 0.41, { grain: 'z', r: 0.002, seed: 136 }), M.wood, 0, 0.411, (fz + postZ(0.411)) / 2);
    // Padded seat (sits on the board, slightly over its edges).
    const seat = upholsteredBlock(0.45, 0.045, 0.44, {
      // v12: a firm, dense chair pad - only a little fuller (was 8 mm), not a sofa cushion
      radius: 0.02, radiusBottom: 0.008, radiusBottomPlan: 0.012, bulgeTop: 0.010, crownPower: 2.6, sideBulge: 0.003,
      seamPullTop: 0.003, uv: { wrap: 'y' }, unevenness: 0.0006, seed: 3,
      ao: (p, nn) => (nn.y < -0.7 ? 0.55 : 1 - 0.2 * (1 - smoothstep(-0.0225, 0.0, p.y))),
    });
    const seatZ = (fz + postZ(0.411)) / 2 + 0.008;
    add(seat, M.fabric, 0, 0.417 + 0.0225 + 0.0005, seatZ);
    add(edgeSeam(0.45, 0.045, 0.44, 0.02, 1, PIPING_R * 0.9), M.fabric, 0, 0.417 + 0.0225 + 0.0005, seatZ);
    // Curved back rail through which the posts pass.
    const R = 0.34;
    const rail = bendAroundY(bar(0.46, 0.075, 0.022, { grain: 'x', r: 0.006, seed: 140, segs: 24 }), R);
    const yRail = 0.75;
    const zc = postZ(yRail) - R * (1 - Math.cos(Math.asin(bx / R)));
    const m = add(rail, M.wood, 0, yRail, zc);
    m.rotation.x = -0.1;
  },

  'chair-soft'(add, L, M) {
    // Four slim metal legs, an upholstered seat fitted into a compact,
    // curved upholstered back (one soft body).
    const legH = 0.375;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(rod(legH + 0.004, 0.0095), M.metal, sx * 0.19, (legH + 0.004) / 2, sz * 0.19 + 0.02);
    }
    // Mounting plate under the seat (the legs are fixed to it).
    add(bar(0.42, 0.012, 0.42, { r: 0.004 }), M.metal, 0, legH + 0.003, 0.02);
    const R = 0.3;
    const tb = 0.065;
    const backZ = -0.205; // world z of the back centre line (at its bottom)
    const seatZ = 0.03;
    const cz = backZ + R - seatZ; // centre of the back curve, in the seat's own frame
    const seat = fitIntoCurve(upholsteredBlock(0.48, 0.1, 0.47, {
      // v12: softer edge and fuller top (was 35 / 12 mm)
      radius: 0.04, radiusBottom: 0.02, radiusBottomPlan: 0.025, bulgeTop: 0.016, sideBulge: 0.005, crownPower: 2.6,
      seamPullTop: 0.004, uv: { wrap: 'y' }, unevenness: 0.0008, seed: 9, flatSegments: 20,
      ao: (p, nn) => (nn.y < -0.7 ? 0.5 : 1 - 0.25 * (1 - smoothstep(-0.05, -0.01, p.y))),
    }), cz, R - tb / 2 - 0.002);
    add(seat, M.fabric, 0, legH + 0.009 + 0.05, seatZ);
    // Back: built 0..h from the seat plate up (it closes the rear of the
    // seat), arched at the top, bent, leaned back about its bottom edge.
    const yBack = legH + 0.004;
    const bh = 0.8 - yBack - 0.004;
    const hw = 0.27;
    const back = upholsteredBlock(2 * hw, bh, tb, {
      radius: 0.03, bulgeFront: 0.01, bulgeBack: 0.004, crownPower: 2.4, uv: { wrap: 'z' }, flatSegments: 24,
      seamPullFront: 0.003, unevenness: 0.0008, seed: 4,
      ao: (p, nn) => (nn.z > 0.5 ? 1 - 0.3 * (1 - smoothstep(-bh / 2 + 0.1, -bh / 2 + 0.2, p.y)) : 1),
    });
    back.translate(0, bh / 2, 0);
    // Compact rounded silhouette: the top edge falls softly towards the sides.
    deform(back, (p) => { p.y *= 1 - 0.17 * Math.min(1, Math.abs(p.x) / hw) ** 4; });
    bendAroundY(back, R);
    back.rotateX(-0.12);
    add(back, M.fabric, 0, yBack, backZ);
  },

  'chair-wrap'(add, L, M) {
    // One curved upholstered shell (back sweeping into short arms), a firm
    // upholstered base inside it, a fitted seat cushion, four wooden legs.
    const t = 0.07;
    const R = 0.255; // centre line of the shell
    const zc = 0.005; // centre of the back curve
    const legH = 0.3;
    const a = R * Math.PI / 2;
    const arm = 0.195;
    const S = 2 * (a + arm);
    const hBack = 0.48;
    const hArm = 0.34;
    const shell = upholsteredBlock(S, hBack, t, {
      radius: 0.03, bulgeFront: 0.006, uv: { wrap: 'z' }, flatSegments: 40, unevenness: 0.0007, seed: 6,
      ao: (p, nn) => (nn.z > 0.5 ? 1 - 0.32 * (1 - smoothstep(-hBack / 2, -hBack / 2 + 0.16, p.y)) : 1 - 0.18 * (1 - smoothstep(-hBack / 2, -hBack / 2 + 0.05, p.y))),
    });
    // Height profile: full back, falling smoothly to the arm height.
    deform(shell, (p) => {
      const k = hArm / hBack + (1 - hArm / hBack) * (1 - smoothstep(a * 0.5, a * 1.08, Math.abs(p.x)));
      p.y = -hBack / 2 + (p.y + hBack / 2) * k;
    });
    shell.translate(0, hBack / 2, 0);
    bendU(shell, R, a);
    add(shell, M.fabric, 0, legH, zc);
    const rIn = R - t / 2;
    const base = fitIntoCurve(upholsteredBlock(2 * rIn - 0.004, 0.085, 0.5, {
      radius: 0.02, uv: { wrap: 'y' }, flatSegments: 20,
      ao: (p, nn) => (nn.y > 0.7 ? 0.6 : 1 - 0.25 * (1 - smoothstep(-0.04, 0.0, p.y))),
    }), zc - 0.035, rIn - 0.002);
    // (fitIntoCurve works in the block's own frame: the curve centre zc
    // is at zc - 0.035 there, as the base is placed at z = 0.035.)
    add(base, M.fabric, 0, legH + 0.0425, 0.035);
    const cushion = fitIntoCurve(upholsteredBlock(2 * rIn - 0.01, 0.075, 0.495, {
      // v12: fuller top (was 12 mm)
      radius: 0.03, radiusBottom: 0.012, radiusBottomPlan: 0.02, bulgeTop: 0.016, crownPower: 2.5, sideBulge: 0.005,
      seamPullTop: 0.004, uv: { wrap: 'y' }, flatSegments: 20, unevenness: 0.0008, seed: 8,
      ao: (p, nn) => (nn.y < -0.7 ? 0.5 : 1 - 0.3 * (1 - smoothstep(-0.0375, 0.0, p.y))),
    }), zc - 0.0375, rIn - 0.006);
    add(cushion, M.fabric, 0, legH + 0.085 + 0.0375 + 0.001, 0.0375);
    for (const [x, z] of [[-0.17, 0.22], [0.17, 0.22], [-0.15, -0.12], [0.15, -0.12]]) {
      add(taperedLeg(legH + 0.004, 0.019, 0.012), M.wood, x, (legH + 0.004) / 2, z);
    }
  },

  'pouf-round'(add, L, M) {
    const R = L.W / 2;
    const H = L.H;
    const feet = 0.02;
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      add(new THREE.CylinderGeometry(0.018, 0.02, feet + 0.004, 20), M.black, R * 0.55 * Math.cos(a), (feet + 0.004) / 2, R * 0.55 * Math.sin(a));
    }
    const ys = H - 0.035; // top seam
    // The side band is 7 mm full in the middle: the body radius leaves room
    // for it, so the widest point is the catalogue diameter.
    const parts = roundPouf(R - 0.007, feet, ys, H);
    for (const g of parts.fabric) add(g, M.fabric, 0, 0, 0);
  },

  'pouf-square'(add, L, M) {
    const S = L.W;
    const H = L.H;
    const fh = 0.08; // open wooden base frame
    const fo = S - 0.03; // frame outer size
    const lw = 0.04;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(bar(lw, fh, lw, { grain: 'y', r: 0.004, seed: 150 + sx + 2 * sz }), M.wood, sx * (fo / 2 - lw / 2), fh / 2, sz * (fo / 2 - lw / 2));
    }
    for (const s of [-1, 1]) {
      add(bar(fo - 2 * lw, 0.04, 0.02, { grain: 'x', r: 0.003, seed: 155 + s }), M.wood, 0, fh - 0.02, s * (fo / 2 - 0.01));
      add(bar(0.02, 0.04, fo - 2 * lw, { grain: 'z', r: 0.003, seed: 157 + s }), M.wood, s * (fo / 2 - 0.01), fh - 0.02, 0);
    }
    // Body set 6 mm in under the cushion with tight top edges, and a cushion
    // with a small pressed bottom roll: they meet in a fine seam line, not a
    // deep groove.
    const bodyH = 0.2;
    const w = S - 0.014; // cushion (its sides are 7 mm full: S overall)
    const bw = w - 0.012;
    const body = upholsteredBlock(bw, bodyH, bw, {
      radius: 0.02, uv: { wrap: 'y' }, sideBulge: 0.005, // v12: padded sides
      ao: (p, nn) => (nn.y > 0.7 ? 0.55 : 1 - 0.3 * (1 - smoothstep(-bodyH / 2, -bodyH / 2 + 0.05, p.y))),
    });
    add(body, M.fabric, 0, fh + bodyH / 2 + 0.001, 0);
    const ch = H - fh - bodyH - 0.018; // cushion height below its crown
    const geo = upholsteredBlock(w, ch, w, {
      radius: 0.045, radiusBottom: 0.008, radiusBottomPlan: 0.016, uv: { wrap: 'y' },
      bulgeTop: 0.022, crownPower: 2.6, sideBulge: 0.008, seamPullTop: 0.005, seamPullWidth: 0.02, unevenness: 0.001, seed: 7.1, // v12: fuller (was 16 mm)
      ao: (p, nn) => (nn.y < -0.7 ? 0.5 : 1 - 0.25 * (1 - smoothstep(-ch / 2, -ch / 2 + 0.05, p.y))),
    });
    const y = fh + bodyH + ch / 2 + 0.002;
    add(geo, M.fabric, 0, y, 0);
    add(edgeSeam(w, ch, w, 0.045, 1, PIPING_R), M.fabric, 0, y, 0);
    add(edgeSeam(w, ch, w, 0.016, -1, PIPING_R, 0.008), M.fabric, 0, y, 0);
  },

  bench(add, L, M) {
    const W = L.W;
    const D = L.D;
    const H = L.H;
    const legH = 0.36;
    const lw = 0.045;
    const lx = W / 2 - 0.05;
    const lz = D / 2 - 0.045;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(bar(lw, legH, lw, { grain: 'y', r: 0.004, seed: 160 + sx + 2 * sz }), M.wood, sx * lx, legH / 2, sz * lz);
    }
    // Open frame: long and short rails at the top of the legs, a board for the cushion.
    for (const s of [-1, 1]) {
      add(bar(2 * lx - lw, 0.07, 0.022, { grain: 'x', seed: 165 + s }), M.wood, 0, legH - 0.035, s * lz);
      add(bar(0.022, 0.07, 2 * lz - lw, { grain: 'z', seed: 167 + s }), M.wood, s * lx, legH - 0.035, 0);
    }
    add(bar(2 * lx - lw, 0.012, 2 * lz - lw, { grain: 'x', r: 0.002, seed: 169 }), M.wood, 0, legH - 0.012, 0);
    const ch = H - legH - 0.012;
    const w = W - 0.01;
    const d = D - 0.01;
    const geo = upholsteredBlock(w, ch, d, {
      radius: 0.035, radiusBottom: 0.012, radiusBottomPlan: 0.022, uv: { wrap: 'y' },
      bulgeTop: 0.016, crownPower: 2.8, sideBulge: 0.007, seamPullTop: 0.005, unevenness: 0.001, seed: 4.4, // v12: fuller (was 12 mm)
      ao: (p, nn) => (nn.y < -0.7 ? 0.5 : 1 - 0.25 * (1 - smoothstep(-ch / 2, -ch / 2 + 0.04, p.y))),
    });
    const y = legH + ch / 2 + 0.001;
    add(geo, M.fabric, 0, y, 0);
    add(edgeSeam(w, ch, d, 0.035, 1, PIPING_R), M.fabric, 0, y, 0);
    add(edgeSeam(w, ch, d, 0.022, -1, PIPING_R, 0.012), M.fabric, 0, y, 0);
  },
};

/** Cylinder UVs in metres: around (u) and along the axis (v = grain). */
function metricCylinderUV(geo, r, len) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * r, uv.getY(i) * len);
  return geo;
}

/** Bend a part around a vertical axis: x becomes arc length, ends come forward (+z). */
function bendAroundY(geo, R) {
  return deform(geo, (p) => {
    const th = p.x / R;
    const r = R - p.z;
    p.x = r * Math.sin(th);
    p.z = R - r * Math.cos(th);
  });
}

/**
 * U-shaped bend: a half circle of radius R behind (|x| < a = R·π/2) and
 * straight arms forward beyond it. Local +z (the front of the block) faces
 * inwards. The curve centre is at z = 0.
 */
function bendU(geo, R, a) {
  return deform(geo, (p) => {
    const s = p.x;
    const z = p.z;
    let cx;
    let cz;
    let nx;
    let nz;
    if (Math.abs(s) <= a) {
      const th = s / R;
      cx = R * Math.sin(th);
      cz = -R * Math.cos(th);
      nx = -Math.sin(th);
      nz = Math.cos(th);
    } else {
      const sg = Math.sign(s);
      cx = sg * R;
      cz = Math.abs(s) - a;
      nx = -sg;
      nz = 0;
    }
    p.x = cx + nx * z;
    p.z = cz + nz * z;
  });
}

/**
 * Round pouf body: a side band (soft roll at the bottom, slightly full
 * sides) and a domed top panel joined at a welt; a flat bottom panel.
 * Lathe meshes with metric UVs (band: around x height, top/bottom: plan).
 */
function roundPouf(R, y0, ys, H) {
  const seg = 128;
  const rb = 0.03;
  const band = [];
  for (let k = 0; k <= 8; k++) {
    const phi = -Math.PI / 2 + (k / 8) * (Math.PI / 2);
    band.push([R - rb + rb * Math.cos(phi), y0 + rb + rb * Math.sin(phi)]);
  }
  const rows = 14;
  for (let k = 1; k <= rows; k++) {
    const f = k / rows;
    const y = y0 + rb + (ys - y0 - rb) * f;
    // Full in the middle, drawn in at the top seam.
    band.push([R + 0.007 * Math.sin(Math.PI * f) - 0.004 * smoothstep(0.85, 1, f), y]);
  }
  const top = [];
  const steps = 26;
  const crown = H - ys;
  for (let k = 0; k <= steps; k++) {
    const f = k / steps; // 0 at the seam, 1 at the centre
    const r = (R - 0.004) * (1 - f) ** 1.15;
    const edge = 1 - (1 - Math.min(1, f / 0.16)) ** 2; // rolls up from the seam
    const dome = 1 - (r / R) ** 2.6;
    top.push([Math.max(r, 0), ys + crown * (0.62 * edge + 0.38 * dome)]);
  }
  const lathe = (profile, uvMode, ao) => {
    const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (uvMode === 'band') uv.setXY(i, uv.getX(i) * 2 * Math.PI * R, y);
      else uv.setXY(i, x, z);
      const a = ao(y);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = a;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  };
  const bandGeo = lathe(band, 'band', (y) => 1 - 0.3 * (1 - smoothstep(y0, y0 + 0.06, y)));
  const topGeo = lathe(top, 'plan', () => 1);
  const bottom = new THREE.CircleGeometry(R - rb + 0.0005, seg);
  bottom.rotateX(Math.PI / 2);
  bottom.translate(0, y0, 0);
  const bc = new Float32Array(bottom.attributes.position.count * 3).fill(0.5);
  bottom.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const bu = bottom.attributes.uv;
  const bp = bottom.attributes.position;
  for (let i = 0; i < bu.count; i++) bu.setXY(i, bp.getX(i), bp.getZ(i));
  const weltGeo = new THREE.TorusGeometry(R - 0.0028, PIPING_R, 10, seg);
  weltGeo.rotateX(Math.PI / 2);
  weltGeo.translate(0, ys + 0.0015, 0);
  const wc = new Float32Array(weltGeo.attributes.position.count * 3).fill(0.95);
  weltGeo.setAttribute('color', new THREE.BufferAttribute(wc, 3));
  const wu = weltGeo.attributes.uv;
  for (let i = 0; i < wu.count; i++) wu.setXY(i, wu.getX(i) * 2 * Math.PI * R, wu.getY(i) * 0.02);
  return { fabric: [bandGeo, topGeo, bottom, weltGeo] };
}

/**
 * Build the piece into the viewer's body group. `M`: materials by role
 * (wood, stone, top, topKind, metal, black, paint, fabric).
 */
export function buildFurniture(v, L, M) {
  const add = (geo, mat, x, y, z) => v.addPart(v.body, geo, mat, x, y, z);
  const build = BUILDERS[L.style];
  if (!build) throw new Error(`Unknown furniture model: ${L.style}`);
  build(add, L, M, L.c);
  // The catalogue footprint is centred on the origin; the real geometry is
  // measured afterwards so the camera frames exactly what is built.
  const box = new THREE.Box3().setFromObject(v.body);
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  for (const child of v.body.children) {
    child.position.x -= cx;
    child.position.z -= cz;
  }
  L.bounds = { minX: box.min.x - cx, maxX: box.max.x - cx, minZ: box.min.z - cz, maxZ: box.max.z - cz, top: box.max.y };
}

/** Geometry check for the dev tools and browser tests (metres, world space). */
export function measureFurniture(viewer) {
  viewer.body.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(viewer.body);
  let meshes = 0;
  viewer.body.traverse((o) => { if (o.isMesh) meshes += 1; });
  return {
    width: +(box.max.x - box.min.x).toFixed(4),
    depth: +(box.max.z - box.min.z).toFixed(4),
    height: +box.max.y.toFixed(4),
    minY: +box.min.y.toFixed(4),
    meshes,
  };
}

/** Which materials a configuration needs: { role: key } (keys resolved by the viewer). */
export function furnitureMaterialKeys(c) {
  const o = c.opts;
  const keys = { black: 'metal:matte-black' };
  const woodOf = (opt) => (opt && opt.wood ? `wood:${opt.wood}` : null);
  keys.wood = woodOf(o.wood) || woodOf(o.carcass) || 'wood:oak';
  if (o.stone) keys.stone = `stone:${o.stone.stone}`;
  if (o.top) {
    keys.top = o.top.wood ? `wood:${o.top.wood}` : `stone:${o.top.stone}`;
    keys.topKind = o.top.wood ? 'wood' : 'stone';
  }
  if (o.metal) keys.metal = `metal:${o.metal.metal}`;
  if (o.fronts && o.fronts.paint) keys.paint = `paint:${o.fronts.paint}`;
  if (o.fabric) keys.fabric = `fabric:${o.fabric.material}`;
  return keys;
}
