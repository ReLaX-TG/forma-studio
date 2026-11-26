// Stone finishes for tables, generated in the browser (no image files, no
// third-party assets): light travertine, light marble and a dark honed stone.
// Each texture tiles seamlessly (every noise and band function is periodic
// over the tile) and has a real size in metres (tileM), so a 1.4 m top shows
// the pattern at the same scale as a 0.5 m one. Colour, roughness and normal
// maps come from the same height field.
//
// These are visual finishes only: the catalogue never claims natural stone.
import * as THREE from 'three';

// Real size of one tile (metres). Large enough that a dining top shows at
// most ~2.5 repeats; stone is laid with a per-part offset (see furniture.js).
export const STONE_TILE_M = { travertine: 0.9, marble: 1.2, 'dark-stone': 0.6 };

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

/** Value noise that repeats every `period` cells over [0, 1). */
function periodicNoise(seed, period) {
  const rand = mulberry32(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rand() * 2 - 1;
  return (u, v) => {
    const x = u * period;
    const y = v * period;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf);
    const sy = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0];
    const b = g[y0 * period + x1];
    const c = g[y1 * period + x0];
    const d = g[y1 * period + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function fbm(seed, basePeriod, octaves) {
  const layers = [];
  for (let k = 0; k < octaves; k++) layers.push({ n: periodicNoise(seed + k * 101, basePeriod * 2 ** k), a: 0.5 ** k });
  const norm = layers.reduce((s, l) => s + l.a, 0);
  return (u, v) => {
    let s = 0;
    for (const l of layers) s += l.a * l.n(u, v);
    return s / norm;
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function hexRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

/**
 * Height (0..1), albedo (sRGB 0..255) and roughness (0..1) per pixel.
 * u runs along the long axis of the top: bands and veins follow it.
 */
const STONES = {
  travertine(size) {
    const turb = fbm(11, 4, 5);
    const fine = fbm(23, 32, 3);
    const vary = fbm(17, 6, 4);
    const base = hexRgb(0xd8c9ae);
    const light = hexRgb(0xe3d7c1);
    const dark = hexRgb(0xc4b08f);
    const n = size * size;
    const albedo = new Float32Array(n * 3);
    const height = new Float32Array(n).fill(1);
    const rough = new Float32Array(n);
    const band = new Float32Array(n);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        // Parallel layers (vein-cut travertine), slightly wavy; integer
        // frequencies over the tile keep it seamless.
        // Irregular layer widths: the phase of each band family wanders.
        const t = v + 0.06 * turb(u, v);
        const b = (0.45 * Math.sin(2 * Math.PI * 4 * t + 2.2 * vary(u, v))
          + 0.35 * Math.sin(2 * Math.PI * 11 * t + 1.3 + 1.6 * turb(u + 0.37, v))
          + 0.2 * Math.sin(2 * Math.PI * 29 * t + 0.4)) * (0.65 + 0.35 * vary(u + 0.5, v + 0.2));
        const i = y * size + x;
        band[i] = b;
        const f = 0.5 + 0.5 * b;
        const m = 0.06 * fine(u, v);
        for (let c = 0; c < 3; c++) {
          const mid = f > 0.5 ? base[c] + (light[c] - base[c]) * (f - 0.5) * 1.4 : dark[c] + (base[c] - dark[c]) * (f * 2);
          albedo[i * 3 + c] = mid * (1 + m);
        }
        rough[i] = 0.6 + 0.06 * fine(u + 0.3, v);
      }
    }
    // Pores: small cavities stretched along the layers, more in the darker bands.
    const rand = mulberry32(5);
    const pores = Math.round(n / 420);
    for (let k = 0; k < pores; k++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const i0 = (Math.floor(cy) % size) * size + (Math.floor(cx) % size);
      if (rand() > 0.25 + 0.5 * (0.5 - 0.5 * band[i0])) continue;
      const rx = (0.9 + rand() * 3.2 * rand()) * (size / 1024);
      const ry = (0.35 + rand() * 0.7) * (size / 1024);
      for (let dy = -Math.ceil(ry) - 1; dy <= Math.ceil(ry) + 1; dy++) {
        for (let dx = -Math.ceil(rx) - 1; dx <= Math.ceil(rx) + 1; dx++) {
          const e = (dx / rx) ** 2 + (dy / ry) ** 2;
          if (e > 1.6) continue;
          const px = (((Math.floor(cx) + dx) % size) + size) % size;
          const py = (((Math.floor(cy) + dy) % size) + size) % size;
          const i = py * size + px;
          const depth = Math.max(0, 1 - e / 1.6);
          height[i] = Math.min(height[i], 1 - depth);
          for (let c = 0; c < 3; c++) albedo[i * 3 + c] *= 1 - 0.12 * depth; // v12: softer (was 0.2)
          rough[i] = Math.max(rough[i], 0.6 + 0.3 * depth);
        }
      }
    }
    // v12: honed, filled pores - shallow relief (was 2.2: on the eased edge the
    // pores read as raised specks)
    return { albedo, height, rough, normalStrength: 1.1 };
  },

  marble(size) {
    const turb = fbm(31, 3, 6);
    const turb2 = fbm(47, 5, 5);
    const cloud = fbm(53, 4, 4);
    const ground = hexRgb(0xece8e1);
    const vein = hexRgb(0x8d8a86);
    const warm = hexRgb(0xd9d2c6);
    const n = size * size;
    const albedo = new Float32Array(n * 3);
    const height = new Float32Array(n).fill(1);
    const rough = new Float32Array(n);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        // Two vein systems running mostly along the top (integer k: seamless).
        const p1 = Math.sin(2 * Math.PI * (1 * u + 2 * v) + 7.5 * turb(u, v));
        const p2 = Math.sin(2 * Math.PI * (2 * u - 3 * v) + 6.0 * turb2(u, v) + 1.7);
        const v1 = 1 - smooth(0.0, 0.07, Math.abs(p1));
        const v2 = (1 - smooth(0.0, 0.035, Math.abs(p2))) * 0.55;
        const veinAmt = Math.min(1, v1 * 0.85 + v2);
        const cl = 0.5 + 0.5 * cloud(u, v);
        const i = y * size + x;
        for (let c = 0; c < 3; c++) {
          const g = ground[c] + (warm[c] - ground[c]) * cl * 0.55;
          albedo[i * 3 + c] = g + (vein[c] - g) * veinAmt * 0.75;
        }
        height[i] = 1 - 0.15 * veinAmt;
        rough[i] = 0.22 + 0.08 * veinAmt;
      }
    }
    return { albedo, height, rough, normalStrength: 0.35 };
  },

  'dark-stone'(size) {
    const grain = fbm(71, 16, 4);
    const broad = fbm(79, 3, 3);
    const base = hexRgb(0x3b3a37);
    const n = size * size;
    const albedo = new Float32Array(n * 3);
    const height = new Float32Array(n).fill(1);
    const rough = new Float32Array(n);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const i = y * size + x;
        const m = 0.07 * grain(u, v) + 0.05 * broad(u, v);
        for (let c = 0; c < 3; c++) albedo[i * 3 + c] = base[c] * (1 + m);
        height[i] = 0.5 + 0.5 * grain(u, v);
        rough[i] = 0.5 + 0.08 * grain(u + 0.5, v);
      }
    }
    // Fine light flecks (honed stone with small mineral grains).
    const rand = mulberry32(83);
    const flecks = Math.round(n / 90);
    for (let k = 0; k < flecks; k++) {
      const i = Math.floor(rand() * size) * size + Math.floor(rand() * size);
      const s = 0.25 + rand() * 0.6;
      for (let c = 0; c < 3; c++) albedo[i * 3 + c] += (150 - albedo[i * 3 + c]) * s;
      rough[i] = 0.35;
    }
    return { albedo, height, rough, normalStrength: 0.8 };
  },
};

function toCanvas(size, fill) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  fill(img.data);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function texture(canvas, colorSpace) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = colorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** { color, rough, normal } canvases of a stone (used for the UI swatches too). */
export function stoneCanvases(kind, size) {
  const make = STONES[kind];
  if (!make) throw new Error(`Unknown stone: ${kind}`);
  const { albedo, height, rough, normalStrength } = make(size);
  const color = toCanvas(size, (d) => {
    for (let i = 0; i < size * size; i++) {
      d[i * 4] = Math.min(255, albedo[i * 3]);
      d[i * 4 + 1] = Math.min(255, albedo[i * 3 + 1]);
      d[i * 4 + 2] = Math.min(255, albedo[i * 3 + 2]);
      d[i * 4 + 3] = 255;
    }
  });
  const roughC = toCanvas(size, (d) => {
    for (let i = 0; i < size * size; i++) {
      const g = Math.round(Math.min(1, Math.max(0, rough[i])) * 255);
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g;
      d[i * 4 + 3] = 255;
    }
  });
  const at = (x, y) => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  const k = normalStrength * (size / 1024);
  const normal = toCanvas(size, (d) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = -(at(x + 1, y) - at(x - 1, y)) * k;
        const ny = (at(x, y + 1) - at(x, y - 1)) * k;
        const len = Math.hypot(nx, ny, 1);
        const i = (y * size + x) * 4;
        d[i] = Math.round((nx / len * 0.5 + 0.5) * 255);
        d[i + 1] = Math.round((ny / len * 0.5 + 0.5) * 255);
        d[i + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
        d[i + 3] = 255;
      }
    }
  });
  return { color, rough: roughC, normal };
}

export async function loadStoneSet(kind, size) {
  await new Promise((r) => setTimeout(r, 0)); // let the loading indicator paint
  const c = stoneCanvases(kind, size);
  return {
    color: texture(c.color, THREE.SRGBColorSpace),
    rough: texture(c.rough, THREE.NoColorSpace),
    normal: texture(c.normal, THREE.NoColorSpace),
    tileM: [STONE_TILE_M[kind], STONE_TILE_M[kind]],
  };
}

// Physical look per stone: honed travertine, polished marble, honed dark stone.
export const STONE_LOOK = {
  travertine: { roughness: 1, normal: 0.6, coat: 0.05, coatRough: 0.6 },
  marble: { roughness: 1, normal: 0.25, coat: 0.45, coatRough: 0.18 },
  'dark-stone': { roughness: 1, normal: 0.4, coat: 0.12, coatRough: 0.45 },
};
