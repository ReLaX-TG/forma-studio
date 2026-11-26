// Procedural upholstery maps (own work, generated in the browser): chenille,
// microfiber and leather. Deterministic (fixed seeds) and seamless (all noise
// is periodic over the tile), at the real size of the structure. Each kind
// returns a neutral detail map (0.5 = the chosen colour), a normal map
// (OpenGL convention, like the Poly Haven maps) and optionally a roughness map.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic value noise: cellsX x cellsY lattice wrapped over a w x h image. */
function valueNoise(w, h, cellsX, cellsY, seed) {
  const rand = mulberry32(seed);
  const grid = new Float32Array(cellsX * cellsY).map(() => rand());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = (y / h) * cellsY;
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const sy = fy * fy * (3 - 2 * fy);
    const r0 = (y0 % cellsY) * cellsX;
    const r1 = ((y0 + 1) % cellsY) * cellsX;
    for (let x = 0; x < w; x++) {
      const gx = (x / w) * cellsX;
      const x0 = Math.floor(gx);
      const fx = gx - x0;
      const sx = fx * fx * (3 - 2 * fx);
      const c0 = x0 % cellsX;
      const c1 = (x0 + 1) % cellsX;
      const a = grid[r0 + c0] + (grid[r0 + c1] - grid[r0 + c0]) * sx;
      const b = grid[r1 + c0] + (grid[r1 + c1] - grid[r1 + c0]) * sx;
      out[y * w + x] = a + (b - a) * sy;
    }
  }
  return out;
}

function addInto(target, src, k) {
  for (let i = 0; i < target.length; i++) target[i] += src[i] * k;
}

function normalize01(a) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo || 1;
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / span;
  return a;
}

/**
 * Tileable cellular (Worley) noise: returns F2 - F1 per pixel (0 on the
 * borders between cells), with `cells` jittered points per side.
 */
function cellular(w, h, cells, seed) {
  const rand = mulberry32(seed);
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = rand();
    pts[i * 2 + 1] = rand();
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = (y / h) * cells;
    const cy = Math.floor(gy);
    for (let x = 0; x < w; x++) {
      const gx = (x / w) * cells;
      const cx = Math.floor(gx);
      let f1 = Infinity;
      let f2 = Infinity;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = cy + oy;
        const wy = ((ny % cells) + cells) % cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = cx + ox;
          const wx = ((nx % cells) + cells) % cells;
          const k = (wy * cells + wx) * 2;
          const dx = nx + pts[k] - gx;
          const dy = ny + pts[k + 1] - gy;
          const d = dx * dx + dy * dy;
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
        }
      }
      out[y * w + x] = Math.sqrt(f2) - Math.sqrt(f1);
    }
  }
  return out;
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Grey canvas from values (0..1). */
function greyCanvas(values, w, h) {
  const c = canvasOf(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < values.length; i++) {
    const g = Math.round(Math.min(1, Math.max(0, values[i])) * 255);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Normal map (OpenGL: +Y up; the image row grows downward) from a height field in metres-ish units. */
function normalCanvas(height, w, h, strength) {
  const c = canvasOf(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(w, h);
  const at = (x, y) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx = -(at(x + 1, y) - at(x - 1, y)) * strength;
      let ny = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * w + x) * 4;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Real tile sizes (metres) - chosen so the structure has its real scale:
// chenille ribs ~2.5 mm, microfiber grain < 0.5 mm, leather pebbles ~1.6 mm.
export const PROCEDURAL_TILE_M = { chenille: 0.1, microfiber: 0.06, leather: 0.15 };

function chenille(n) {
  const rows = 40; // 2.5 mm ribs over 10 cm
  // Rib profile across the rows, slightly wandering along them.
  const wander = valueNoise(n, n, 6, 3, 11);
  const pile = valueNoise(n, n, Math.round(n / 2.5), Math.round(n / 7), 12); // short pile, stretched along the rib
  const fine = valueNoise(n, n, Math.round(n / 1.6), Math.round(n / 1.6), 13);
  const crush = valueNoise(n, n, 5, 5, 14); // pressed / brushed patches of pile
  const height = new Float32Array(n * n);
  const detail = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const phase = (y / n) * rows + (wander[i] - 0.5) * 0.6;
      const rib = 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
      height[i] = rib * 0.3 + pile[i] * 0.45 + fine[i] * 0.25;
      // Raised pile catches light; crushed / brushed areas are a little darker.
      // The ribs stay subtle - chenille is not corduroy.
      detail[i] = 0.5 * (1 + (rib - 0.5) * 0.05 + (pile[i] - 0.5) * 0.16 + (crush[i] - 0.5) * 0.12);
    }
  }
  return { detail, height, normalStrength: 1.3 * (n / 1024), rough: null };
}

function microfiber(n) {
  const fine = valueNoise(n, n, Math.round(n / 2), Math.round(n / 2), 21);
  const mid = valueNoise(n, n, Math.round(n / 9), Math.round(n / 9), 22);
  const nap = valueNoise(n, n, 4, 4, 23); // soft nap marks, very low contrast
  const height = new Float32Array(n * n);
  const detail = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    height[i] = fine[i] * 0.6 + mid[i] * 0.4;
    detail[i] = 0.5 * (1 + (fine[i] - 0.5) * 0.06 + (mid[i] - 0.5) * 0.05 + (nap[i] - 0.5) * 0.08);
  }
  return { detail, height, normalStrength: 0.9 * (n / 1024), rough: null };
}

function leather(n) {
  const cells = 94; // ~1.6 mm pebbles over 15 cm
  const grain = normalize01(cellular(n, n, cells, 31));
  const wrinkle = valueNoise(n, n, 9, 14, 32);
  const tone = valueNoise(n, n, 5, 5, 33);
  const fine = valueNoise(n, n, Math.round(n / 3), Math.round(n / 3), 34);
  const height = new Float32Array(n * n);
  const detail = new Float32Array(n * n);
  const rough = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    // Rounded pebbles with narrow creases between them.
    const g = Math.min(1, grain[i] * 2.4);
    const pebble = 1 - (1 - g) * (1 - g);
    const crease = Math.abs(wrinkle[i] - 0.5) < 0.012 ? 0.35 : 0; // a few longer natural creases
    height[i] = pebble * 0.85 + fine[i] * 0.15 - crease;
    detail[i] = 0.5 * (1 + (pebble - 0.75) * 0.16 + (tone[i] - 0.5) * 0.14 - crease * 0.25);
    // Creases stay matt, the tops of the pebbles get the satin sheen.
    rough[i] = 0.62 + (1 - pebble) * 0.3 + crease * 0.4 + (tone[i] - 0.5) * 0.08;
  }
  return { detail, height, normalStrength: 1.6 * (n / 1024), rough };
}

const KINDS = { chenille, microfiber, leather };

/** { detail, normal, rough|null } canvases of a procedural upholstery. */
export function proceduralFabric(kind, size) {
  const make = KINDS[kind];
  if (!make) throw new Error(`Unknown procedural fabric: ${kind}`);
  const r = make(size);
  return {
    detail: greyCanvas(r.detail, size, size),
    normal: normalCanvas(r.height, size, size, r.normalStrength * 8),
    rough: r.rough ? greyCanvas(r.rough, size, size) : null,
  };
}
