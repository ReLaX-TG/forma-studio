// Procedural geometry for the Forma One sofa (all sizes in metres).
//
// Construction follows a real modern track-arm sofa: an upholstered deck, two
// track arms with a piped front panel, an upholstered back frame, boxed seat
// cushions with piping on the top and bottom seams and knife-edge back
// pillows with a seam around the middle. Every part is rebuilt at its real
// size (meshes are never scaled), so a 3-seat sofa gets three cushions of the
// right width while arms, legs, piping and fabric scale stay the same.
//
// UVs are in metres and follow the upholstery panels: a material with
// repeat = 1 / tileSize shows the fabric at its true size on every part, and
// texture seams fall on the piping lines where real fabric panels meet.
import * as THREE from 'three';

const AXES = ['x', 'y', 'z'];
const S45 = Math.SQRT1_2;

function axisCoords(half, r, arcSegments, flatSegments) {
  const coords = [];
  for (let i = 0; i <= arcSegments; i++) {
    const theta = (Math.PI / 4) * (1 - i / arcSegments);
    coords.push(-half + r * (1 - Math.tan(theta)));
  }
  // Flat part: cosine spacing, denser next to the edges where the crown rolls
  // over and the seams pull the fabric in (no visible facets there).
  for (let i = 1; i < flatSegments; i++) {
    const t = 0.5 - 0.5 * Math.cos((Math.PI * i) / flatSegments);
    coords.push(-half + r + 2 * (half - r) * t);
  }
  for (let i = arcSegments; i >= 0; i--) {
    const theta = (Math.PI / 4) * (1 - i / arcSegments);
    coords.push(half - r * (1 - Math.tan(theta)));
  }
  return coords;
}

// Arc-length position along the outline of a rounded rectangle (half sizes
// h1/h2, corner radius r), starting at (h1, -b) and running counter-clockwise.
function perimeterParam(p1, p2, h1, h2, r) {
  const a = Math.max(h1 - r, 0);
  const b = Math.max(h2 - r, 0);
  const arc = (Math.PI * r) / 2;
  const L1 = 2 * b;
  const L2 = 2 * a;
  const inA = Math.abs(p1) <= a;
  const inB = Math.abs(p2) <= b;
  if (!inA && !inB) {
    const c1 = Math.sign(p1) * a;
    const c2 = Math.sign(p2) * b;
    let phi = Math.atan2(p2 - c2, p1 - c1);
    if (phi < 0) phi += Math.PI * 2;
    if (p1 > 0 && p2 > 0) return L1 + r * phi;
    if (p1 < 0 && p2 > 0) return L1 + arc + L2 + r * (phi - Math.PI / 2);
    if (p1 < 0 && p2 < 0) return 2 * L1 + 2 * arc + L2 + r * (phi - Math.PI);
    return 2 * L1 + 3 * arc + 2 * L2 + r * (phi - 1.5 * Math.PI);
  }
  if (!inA) {
    return p1 > 0 ? p2 + b : L1 + 2 * arc + L2 + (b - p2);
  }
  return p2 > 0 ? L1 + arc + (a - p1) : 2 * L1 + 3 * arc + L2 + (p1 + a);
}

function smooth01(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

// Small deterministic 3D value noise for subtle, natural unevenness.
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise3(x, y, z) {
  const xi = Math.floor(x); const yi = Math.floor(y); const zi = Math.floor(z);
  const xf = x - xi; const yf = y - yi; const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf); const v = yf * yf * (3 - 2 * yf); const w = zf * zf * (3 - 2 * zf);
  let total = 0;
  for (let dx = 0; dx <= 1; dx++) for (let dy = 0; dy <= 1; dy++) for (let dz = 0; dz <= 1; dz++) {
    const weight = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
    total += weight * hash3(xi + dx, yi + dy, zi + dz);
  }
  return total * 2 - 1;
}

/**
 * Deformation of the lower half of a rounded block (edge radius r) into one
 * whose bottom edges have radius rb: each coordinate gets a piecewise-linear
 * remap (the r-wide edge band shrinks to rb, the rest stretches to match), so
 * a circular edge becomes an rb-sized one. Horizontally the remap fades out
 * between the top of the edge band and mid-height; normals are transformed
 * with the inverse transpose of the map's Jacobian (smooth, no seams).
 */
function pressBottom(half, r, rb, rh = rb) {
  // rh: horizontal (plan) size of the pressed roll; rb: its height.
  const remap = (v, h) => {
    const a = Math.abs(v);
    const inner = h - r;
    if (a <= inner) return [v * (h - rh) / inner, (h - rh) / inner];
    return [Math.sign(v) * (h - rh + (a - inner) * (rh / r)), rh / r];
  };
  const band = r; // height of the bottom edge band
  return (p, n) => {
    const yUp = p.y + half.y; // height above the bottom face
    const t = Math.min(1, Math.max(0, (yUp - band) / (half.y - band)));
    const w = 1 - t * t * (3 - 2 * t);
    const dw = t > 0 && t < 1 ? -(6 * t - 6 * t * t) / (half.y - band) : 0;
    const [gx, gxp] = remap(p.x, half.x);
    const [gz, gzp] = remap(p.z, half.z);
    const Jxx = 1 + w * (gxp - 1);
    const Jzz = 1 + w * (gzp - 1);
    const Jxy = dw * (gx - p.x);
    const Jzy = dw * (gz - p.z);
    let Y;
    let Jyy;
    if (yUp <= band) { Y = -half.y + yUp * (rb / r); Jyy = rb / r; } else {
      Jyy = (half.y - rb) / (half.y - r);
      Y = -half.y + rb + (yUp - band) * Jyy;
    }
    const nx = n.x / Jxx;
    const nz = n.z / Jzz;
    const ny = (n.y - Jxy * nx - Jzy * nz) / Jyy;
    p.set(p.x + w * (gx - p.x), Y, p.z + w * (gz - p.z));
    n.set(nx, ny, nz).normalize();
  };
}

/**
 * Softly rounded upholstered block.
 * options:
 *   radius        edge radius
 *   bulgeTop      crown of the top (+Y) panel
 *   bulgeFront / bulgeBack  pillow fullness of the +Z / -Z panels
 *   crownPower    shape of the crown (2 = dome, 3-4 = fuller, softer)
 *   sideBulge     fullness of the boxing band (sides) of a cushion
 *   uv            { wrap: 'y' | 'z' } panels on that axis are flat-projected,
 *                 the band around it is unwrapped continuously; or 'planarZ'
 *   unevenness    amplitude (m) of a gentle low-frequency surface variation
 *   seed          noise seed
 *   ao(p, n)      returns a 0..1 occlusion factor stored as vertex colour
 */
export function upholsteredBlock(width, height, depth, options = {}) {
  const half = { x: width / 2, y: height / 2, z: depth / 2 };
  const r = Math.min(options.radius ?? 0.04, half.x * 0.95, half.y * 0.95, half.z * 0.95);
  // A loose cushion is pressed flat where it rests on the deck: its bottom
  // edges roll over with a much smaller radius (rb) than the top, so the
  // boxing runs almost straight down to the bottom seam. The change fades out
  // smoothly towards mid-height, where the block is untouched.
  const rb = Math.min(options.radiusBottom ?? r, r);
  const rh = Math.min(options.radiusBottomPlan ?? rb, r);
  const press = rb < r ? pressBottom(half, r, rb, rh) : null;
  const bulgeTop = options.bulgeTop ?? 0;
  const bulgeFront = options.bulgeFront ?? 0;
  const bulgeBack = options.bulgeBack ?? 0;
  const crownPow = options.crownPower ?? 2;
  const sideBulge = options.sideBulge ?? 0;
  const uneven = options.unevenness ?? 0;
  const seed = options.seed ?? 0;
  // Seam pull: right inside a seam the fabric is drawn in, then rises into the
  // filled panel - the soft "tucked" look of real upholstery.
  const pullTop = options.seamPullTop ?? 0;
  const pullFront = options.seamPullFront ?? 0;
  const pullWidth = options.seamPullWidth ?? 0.018;
  // Very low-frequency tonal variation (a real fabric panel is never perfectly
  // even): a few percent, stored in the vertex colour together with occlusion.
  const mottle = options.mottle ?? 0.03;
  const arc = options.arcSegments ?? 7;
  const flat = options.flatSegments ?? 16;
  const uvMode = options.uv ?? { wrap: 'z' };
  const aoFn = options.ao ?? null;
  const coords = {
    x: axisCoords(half.x, r, arc, flat),
    y: axisCoords(half.y, r, arc, flat),
    z: axisCoords(half.z, r, arc, flat),
  };
  // Optional extra grid lines inside the flat part of an axis, e.g. where a
  // later reshape needs a fine transition. Absent = the usual grid.
  for (const axis of AXES) {
    const extra = options.extraCoords?.[axis];
    if (!extra || !extra.length) continue;
    const inner = extra.filter((v) => v > -half[axis] + r + 1e-4 && v < half[axis] - r - 1e-4);
    coords[axis] = [...new Set([...coords[axis], ...inner])].sort((a, b) => a - b);
  }

  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const s = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (const axisN of AXES) {
    for (const sign of [-1, 1]) {
      const [axisU, axisV] = AXES.filter((a) => a !== axisN);
      const us = coords[axisU];
      const vs = coords[axisV];
      const base = positions.length / 3;
      for (let j = 0; j < vs.length; j++) {
        for (let i = 0; i < us.length; i++) {
          s.set(0, 0, 0);
          s[axisU] = us[i];
          s[axisV] = vs[j];
          s[axisN] = sign * half[axisN];
          c.set(
            THREE.MathUtils.clamp(s.x, -half.x + r, half.x - r),
            THREE.MathUtils.clamp(s.y, -half.y + r, half.y - r),
            THREE.MathUtils.clamp(s.z, -half.z + r, half.z - r),
          );
          n.subVectors(s, c).normalize();
          p.copy(c).addScaledVector(n, r);
          if (press && p.y < 0) press(p, n);
          const n0 = n.clone(); // undeformed normal, used for UV panel choice
          const p0 = p.clone();

          const X = THREE.MathUtils.clamp(p.x / half.x, -1, 1);
          const Y = THREE.MathUtils.clamp(p.y / half.y, -1, 1);
          const Z = THREE.MathUtils.clamp(p.z / half.z, -1, 1);
          // Crown profile 1 - |t|^k: k = 2 is a simple dome, larger k gives a
          // fuller, softer cushion that only rolls down close to the seams.
          const prof = (t) => 1 - Math.abs(t) ** crownPow;
          const dprof = (t) => -crownPow * Math.abs(t) ** (crownPow - 1) * Math.sign(t);
          if (bulgeTop && n.y > 0) {
            const w = n.y * n.y;
            p.y += bulgeTop * prof(X) * prof(Z) * w;
            n.x -= bulgeTop * w * (dprof(X) / half.x) * prof(Z);
            n.z -= bulgeTop * w * (dprof(Z) / half.z) * prof(X);
            n.normalize();
          }
          for (const [amount, dir] of [[bulgeFront, 1], [bulgeBack, -1]]) {
            const nz = n.z * dir;
            if (amount && nz > 0) {
              const w = nz * nz;
              p.z += dir * amount * prof(X) * prof(Y) * w;
              n.x -= amount * w * (dprof(X) / half.x) * prof(Y);
              n.y -= amount * w * (dprof(Y) / half.y) * prof(X);
              n.normalize();
            }
          }
          if (sideBulge && Math.abs(n0.y) < 0.95) {
            // Boxing of a filled cushion: slightly full in the middle of its
            // height, pulled in towards the top and bottom seams.
            const w = 1 - n0.y * n0.y;
            const along = Math.abs(n0.x) >= Math.abs(n0.z) ? Z : X;
            const fAlong = 1 - along ** 4;
            const d = sideBulge * (1 - Y * Y) * fAlong * w;
            const hx = n0.x;
            const hz = n0.z;
            const hl = Math.hypot(hx, hz) || 1;
            p.x += (hx / hl) * d;
            p.z += (hz / hl) * d;
            n.y += sideBulge * w * fAlong * (2 * Y / half.y);
            n.normalize();
          }
          // Seam pull on the top / front panel (see options above).
          const tuck = (d) => (d / pullWidth) * Math.exp(1 - d / pullWidth); // 0 at the seam, 1 at pullWidth, then fades
          const dtuck = (d) => (1 / pullWidth) * Math.exp(1 - d / pullWidth) * (1 - d / pullWidth);
          if (pullTop && n0.y > S45) {
            const dx = half.x - Math.abs(p0.x);
            const dz = half.z - Math.abs(p0.z);
            const d = Math.min(dx, dz);
            const w = smooth01((n0.y - S45) / (0.985 - S45)); // fades to 0 at the panel edge: no step
            p.y -= pullTop * tuck(d) * w;
            const slope = pullTop * dtuck(d) * w; // d(depth)/d(distance from seam)
            if (dx < dz) n.x -= slope * Math.sign(p0.x);
            else n.z -= slope * Math.sign(p0.z);
            n.normalize();
          }
          if (pullFront && n0.z > S45) {
            const dx = half.x - Math.abs(p0.x);
            const dy = half.y - Math.abs(p0.y);
            const d = Math.min(dx, dy);
            const w = smooth01((n0.z - S45) / (0.985 - S45));
            p.z -= pullFront * tuck(d) * w;
            const slope = pullFront * dtuck(d) * w;
            if (dx < dy) n.x -= slope * Math.sign(p0.x);
            else n.y -= slope * Math.sign(p0.y);
            n.normalize();
          }
          if (uneven) {
            // Fades out towards the edges so seams and piping stay clean.
            const edge = (1 - X * X) * (1 - Y * Y) * (1 - Z * Z);
            const d = uneven * noise3(p0.x * 7 + seed, p0.y * 7, p0.z * 7 - seed) * Math.min(1, edge * 4);
            p.addScaledVector(n, d);
          }
          positions.push(p.x, p.y, p.z);
          normals.push(n.x, n.y, n.z);

          // UVs in metres following the upholstery panels.
          let u;
          let v;
          if (uvMode === 'planarZ') {
            u = p0.x; v = p0.y;
          } else {
            const wrap = uvMode.wrap;
            const [a1, a2] = AXES.filter((a) => a !== wrap);
            if (Math.abs(n0[wrap]) > S45) {
              u = n0[wrap] > 0 ? p0[a1] : -p0[a1];
              v = p0[a2];
              if (wrap === 'y') { v = p0.z; u = p0.x; }
            } else {
              u = perimeterParam(p0[a1], p0[a2], half[a1], half[a2], r);
              v = p0[wrap];
            }
          }
          uvs.push(u, v);
          let ao = aoFn ? THREE.MathUtils.clamp(aoFn(p0, n0), 0, 1) : 1;
          if (mottle) ao *= 1 + mottle * noise3(p0.x * 2.2 + seed * 0.37, p0.y * 2.2 + 3.1, p0.z * 2.2 - seed * 0.21);
          colors.push(ao, ao, ao);
        }
      }
      const rowLen = us.length;
      const du = new THREE.Vector3();
      const dv = new THREE.Vector3();
      du[axisU] = 1;
      dv[axisV] = 1;
      const outward = new THREE.Vector3().crossVectors(du, dv)[axisN] * sign > 0;
      for (let j = 0; j < vs.length - 1; j++) {
        for (let i = 0; i < us.length - 1; i++) {
          const a = base + j * rowLen + i;
          const b = a + 1;
          const d = a + rowLen;
          const e = d + 1;
          if (outward) indices.push(a, b, e, a, e, d);
          else indices.push(a, e, b, a, d, e);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Reshape an upholstered block with a smooth deformation field (taper, lean,
 * flare, settled crown...), then rebuild the normals from the new surface.
 * `fn(p, rest)` moves p in place; `rest` is the vertex before reshaping.
 * Used by the Forma One v2 prototype; existing models do not call it.
 */
export function reshape(geo, fn) {
  const pos = geo.attributes.position;
  const p = new THREE.Vector3();
  const rest = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    rest.copy(p);
    fn(p, rest);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
  smoothNormals(geo);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Area-weighted vertex normals shared by every vertex at the same position:
 * the six panels of a block are separate grids (their UVs differ), but the
 * shading across their borders stays continuous - no visible facets or creases.
 */
export function smoothNormals(geo) {
  const pos = geo.attributes.position;
  const idx = geo.index.array;
  const key = (i) => `${Math.round(pos.getX(i) * 2e4)},${Math.round(pos.getY(i) * 2e4)},${Math.round(pos.getZ(i) * 2e4)}`;
  const acc = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const keys = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) keys[i] = key(i);
  for (let t = 0; t < idx.length; t += 3) {
    a.fromBufferAttribute(pos, idx[t]);
    b.fromBufferAttribute(pos, idx[t + 1]);
    c.fromBufferAttribute(pos, idx[t + 2]);
    n.subVectors(c, b).cross(a.clone().sub(b)); // length = 2 x area
    for (const v of [idx[t], idx[t + 1], idx[t + 2]]) {
      const k = keys[v];
      const s = acc.get(k);
      if (s) s.add(n); else acc.set(k, n.clone());
    }
  }
  const normals = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const s = acc.get(keys[i]);
    n.copy(s).normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }
  normals.needsUpdate = true;
}

/** Closed rounded-rectangle path (for piping), in a plane given by two axes. */
function roundedRectPath(h1, h2, r, axis1, axis2, fixedAxis, fixedValue, segmentsPerCorner = 8) {
  const pts = [];
  const a = h1 - r;
  const b = h2 - r;
  const corners = [[a, b, 0], [-a, b, Math.PI / 2], [-a, -b, Math.PI], [a, -b, 1.5 * Math.PI]];
  for (const [c1, c2, start] of corners) {
    for (let i = 0; i <= segmentsPerCorner; i++) {
      const t = start + (i / segmentsPerCorner) * (Math.PI / 2);
      const v = new THREE.Vector3();
      v[axis1] = c1 + r * Math.cos(t);
      v[axis2] = c2 + r * Math.sin(t);
      v[fixedAxis] = fixedValue;
      pts.push(v);
    }
  }
  return new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.0);
}

/** Welt / piping cord along a rounded-rectangle seam line. */
export function piping(h1, h2, r, axis1, axis2, fixedAxis, fixedValue, cordRadius = 0.0032) {
  const path = roundedRectPath(h1, h2, Math.max(r, 0.004), axis1, axis2, fixedAxis, fixedValue);
  const length = path.getLength();
  const tubular = Math.max(64, Math.round(length / 0.01));
  const geo = new THREE.TubeGeometry(path, tubular, cordRadius, 10, true);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * length, uv.getY(i) * Math.PI * 2 * cordRadius);
  }
  // Almost the panel tone: a seam should read as a fine ridge, not a dark outline.
  const colors = new Float32Array(geo.attributes.position.count * 3).fill(0.95);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Seam line of a boxed cushion edge (where the panel meets the boxing). */
export function edgeSeam(width, height, depth, r, side, cordRadius, rVertical = r) {
  // The rounded edge is cut at 45 degrees: that is where the top panel ends.
  // For a pressed bottom pass its plan size as r and its height as rVertical.
  const off = r - r * S45;
  const y = side * (height / 2 - (rVertical - rVertical * S45));
  const planR = r * S45;
  return piping(width / 2 - off, depth / 2 - off, planR, 'x', 'z', 'y', y, cordRadius);
}

/** Turned leg with a gentle taper; UVs in metres with the grain along the leg. */
export function taperedLeg(height, topRadius, bottomRadius) {
  const pts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(bottomRadius - 0.002, 0),
    new THREE.Vector2(bottomRadius, 0.002),
    new THREE.Vector2(topRadius, height - 0.001),
    new THREE.Vector2(topRadius - 0.001, height),
    new THREE.Vector2(0, height),
  ];
  const geo = new THREE.LatheGeometry(pts, 32);
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const circumference = Math.PI * (topRadius + bottomRadius);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * circumference, pos.getY(i));
  }
  geo.translate(0, -height / 2, 0);
  return geo;
}

/**
 * Turned / lathed leg from a profile of [radius, height] points (bottom to
 * top). UVs in metres with the grain along the leg.
 */
export function turnedLeg(profile) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const height = profile[profile.length - 1][1];
  const geo = new THREE.LatheGeometry(pts, 28);
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const rMax = Math.max(...profile.map((p) => p[0]));
  const circumference = Math.PI * 2 * rMax;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circumference, pos.getY(i));
  geo.translate(0, -height / 2, 0);
  return geo;
}

/**
 * Layout of the sofa for a configuration. Fixed parts (arm width, cushion
 * heights, back thickness) are absolute; only the seat span changes between
 * the 2- and 3-seat versions.
 */
export function sofaLayout({ seats, widthM, depthM, bodyHeightM, legHeightM }) {
  const arm = 0.165;
  const baseHeight = 0.17;
  const backThickness = 0.15;
  const seatCushionHeight = 0.16;
  const innerWidth = widthM - 2 * arm;
  // Seat cushions have full sides (sideBulge 11 mm): the gaps leave room for
  // that fullness so neighbouring cushions and the arms just touch.
  const sideBulge = 0.011;
  const gap = 2 * sideBulge + 0.001;
  const edgeGap = sideBulge + 0.003;
  const cushionWidth = (innerWidth - 2 * edgeGap - gap * (seats - 1)) / seats;
  // Seat cushions run from 6 mm in front of the back frame to 2 mm proud of
  // the deck front: they cover the deck, no exposed ledge under the seam.
  const seatDepth = depthM - backThickness - 0.004;
  const floorToBase = legHeightM;
  const baseTop = floorToBase + baseHeight;
  const seatTop = baseTop + seatCushionHeight;
  const backTop = legHeightM + bodyHeightM;
  return {
    seats, widthM, depthM, legHeightM, arm, baseHeight, backThickness,
    seatCushionHeight, innerWidth, gap, edgeGap, sideBulge, cushionWidth, seatDepth,
    floorToBase, baseTop, seatTop, backTop,
    armTop: legHeightM + bodyHeightM - 0.105,
  };
}
