// Fabric and wood texture sets built from scanned CC0 textures by Poly Haven
// (see docs/assets.md). Files are local; nothing is loaded from a CDN.
//
// Fabrics: the scanned colour map is turned into a neutral "detail" map
// (luminance divided by its average), so the weave/pile/loops stay visible
// while the colour the customer picked is reproduced without a tint from the
// original sample. Normal and roughness maps are used as published.
import * as THREE from 'three';
import { proceduralFabric, PROCEDURAL_TILE_M } from './procedural.js';

const BASE = '/static/assets/polyhaven';

// tileM: real width/height of one texture tile in metres (from Poly Haven's
// published asset dimensions) so the weave is shown at its true size.
export const FABRIC_SOURCES = {
  linen: {
    detail: `${BASE}/rough_linen/rough_linen_diff_1k.jpg`, detailFrom: 'diffuse', contrast: 1.6,
    normal: `${BASE}/rough_linen/rough_linen_nor_gl_1k.jpg`,
    rough: `${BASE}/rough_linen/rough_linen_rough_1k.jpg`,
    tileM: [0.271, 0.271],
  },
  velvet: {
    detail: `${BASE}/velour_velvet/velour_velvet_diff_1k.jpg`, detailFrom: 'diffuse', contrast: 1.4,
    normal: `${BASE}/velour_velvet/velour_velvet_nor_gl_1k.jpg`,
    rough: `${BASE}/velour_velvet/velour_velvet_rough_1k.jpg`,
    tileM: [0.284, 0.273],
  },
  boucle: {
    // The sample's colour map is a check pattern, so the loop detail is taken
    // from the normal map instead (cavities between loops get darker).
    detail: `${BASE}/wool_boucle/wool_boucle_nor_gl_1k.jpg`, detailFrom: 'normal', contrast: 1.0, highpass: 12,
    normal: `${BASE}/wool_boucle/wool_boucle_nor_gl_1k.jpg`,
    rough: null,
    tileM: [0.315, 0.39],
    // Procedural loop layer at real loop size, blended over the scanned normals.
    loops: { normal: 4.5, shade: 0.42 },
  },
  // Generated in the browser (procedural.js): no files, no third-party assets.
  chenille: { procedural: true, tileM: [PROCEDURAL_TILE_M.chenille, PROCEDURAL_TILE_M.chenille] },
  microfiber: { procedural: true, tileM: [PROCEDURAL_TILE_M.microfiber, PROCEDURAL_TILE_M.microfiber] },
  leather: { procedural: true, tileM: [PROCEDURAL_TILE_M.leather, PROCEDURAL_TILE_M.leather] },
};

export const WOOD_SOURCES = {
  oak: {
    color: `${BASE}/oak_veneer_01/oak_veneer_01_diff_1k.jpg`,
    normal: `${BASE}/oak_veneer_01/oak_veneer_01_nor_gl_1k.jpg`,
    rough: `${BASE}/oak_veneer_01/oak_veneer_01_rough_1k.jpg`,
    tileM: [0.6, 0.6], grainVertical: true,
  },
  walnut: {
    color: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_diff_1k.jpg`,
    normal: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_nor_gl_1k.jpg`,
    rough: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_rough_1k.jpg`,
    tileM: [0.5, 0.5], grainVertical: false,
    // The scan is a pale, very even quarter-cut veneer: stained here to a dark
    // walnut tone with its grain strengthened and soft streaks along the grain.
    stain: { color: 0x583b29, contrast: 2.6, streaks: 0.22 },
  },
  // Natural (unstained-look) walnut for the conical legs: the same CC0 scan,
  // toned warmer and lighter than the dark stain, with a softer figure.
  'walnut-natural': {
    color: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_diff_1k.jpg`,
    normal: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_nor_gl_1k.jpg`,
    rough: `${BASE}/european_walnut_veneer_04/european_walnut_veneer_04_rough_1k.jpg`,
    tileM: [0.5, 0.5], grainVertical: false,
    stain: { color: 0x8a5d3d, contrast: 2.0, streaks: 0.18 },
  },
};

// Dark-toned wood for the furniture (v8): the same CC0 oak scan as the light
// oak, toned almost black-brown; the oak figure stays visible.
WOOD_SOURCES.dark = {
  color: WOOD_SOURCES.oak.color, normal: WOOD_SOURCES.oak.normal, rough: WOOD_SOURCES.oak.rough,
  tileM: [0.6, 0.6], grainVertical: true,
  stain: { color: 0x3d2b21, contrast: 2.2, streaks: 0.14 },
};

export const HDRI_URL = `${BASE}/studio_small_09/studio_small_09_1k.hdr`;

let failNextLoad = new URLSearchParams(location.search).get('simulate') === 'texture-error';

// Phones use pre-made 512 px copies (static/assets/polyhaven-512/), which are
// several times smaller to download than the 1K originals.
function sized(url, size) {
  if (size > 512) return url;
  return url.replace('/polyhaven/', '/polyhaven-512/').replace(/^(.*\/)[^/]+\/([^/]+)_1k\.jpg$/, '$1$2_512.jpg');
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`texture failed: ${url}`));
    if (failNextLoad) {
      failNextLoad = false; // test switch: only the first attempt fails
      img.src = `${url}.missing`;
    } else {
      img.src = url;
    }
  });
}

function drawToCanvas(img, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = Math.round(size * (img.naturalHeight / img.naturalWidth));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

// Neutral detail map: value 0.5 = average brightness; the material colour is
// doubled to compensate, so the average colour equals the chosen swatch.
// Separable box blur with wrap-around (the textures tile).
function boxBlur(src, w, h, radius) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[y * w + ((k + w) % w)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / span;
      acc += src[y * w + ((x + radius + 1) % w)] - src[y * w + ((x - radius + w) % w)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[((k + h) % h) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / span;
      acc += tmp[((y + radius + 1) % h) * w + x] - tmp[((y - radius + h) % h) * w + x];
    }
  }
  return out;
}

function makeDetailCanvas(img, size, from, contrast, highpass = 0) {
  const { canvas, ctx } = drawToCanvas(img, size);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const lum = new Float32Array(px.length / 4);
  let sum = 0;
  for (let i = 0; i < lum.length; i++) {
    let v;
    if (from === 'normal') {
      const nz = (px[i * 4 + 2] / 255) * 2 - 1;
      v = Math.max(0.05, nz) ** 6; // cavities between loops are darker
    } else {
      v = 0.2126 * srgbToLinear(px[i * 4] / 255) + 0.7152 * srgbToLinear(px[i * 4 + 1] / 255) + 0.0722 * srgbToLinear(px[i * 4 + 2] / 255);
    }
    lum[i] = v;
    sum += v;
  }
  const mean = sum / lum.length || 1;
  // Optional high-pass: divide by a blurred copy so broad bands of the sample
  // (e.g. the check pattern of the bouclé swatch) disappear and only the
  // small-scale structure (loops) remains.
  const local = highpass ? boxBlur(lum, canvas.width, canvas.height, Math.max(2, Math.round(highpass * canvas.width / 1024))) : null;
  for (let i = 0; i < lum.length; i++) {
    const ratio = local ? lum[i] / Math.max(local[i], 1e-4) : lum[i] / mean;
    const d = 1 + (ratio - 1) * contrast;
    const g = Math.round(THREE.MathUtils.clamp(d * 0.5, 0, 1) * 255);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g;
    px[i * 4 + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

function canvasTexture(canvas, colorSpace) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = colorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic random numbers (same texture on every load).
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

/**
 * Height field of bouclé loops at their real size (2-4 mm), drawn as
 * overlapping yarn loops on a tiling canvas, plus gentle lumps (loop clusters
 * of ~1 cm) so the surface is irregular rather than an even weave.
 */
function boucleLoopHeight(w, h, tileWidthM) {
  const rand = mulberry32(97);
  const pxPerM = w / tileWidthM;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = 'round';
  const loops = Math.round((tileWidthM * (h / w) * tileWidthM) / (0.0026 * 0.0026));
  for (let i = 0; i < loops; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = (0.001 + rand() * 0.0012) * pxPerM; // loop radius 1.0-2.2 mm (2-4.4 mm across)
    const g = Math.round(110 + rand() * 145);
    ctx.strokeStyle = `rgb(${g},${g},${g})`;
    ctx.lineWidth = Math.max(1, (0.0005 + rand() * 0.0004) * pxPerM); // yarn ~0.5-0.9 mm
    const start = rand() * Math.PI * 2;
    const sweep = Math.PI * (1.2 + rand() * 0.8); // open and closed loops
    const ry = r * (0.6 + rand() * 0.4);
    const rot = rand() * Math.PI;
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
      const cx = x + ox;
      const cy = y + oy;
      if (cx < -r * 2 || cy < -r * 2 || cx > w + r * 2 || cy > h + r * 2) continue;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, ry, rot, start, start + sweep);
      ctx.stroke();
    }
  }
  const px = ctx.getImageData(0, 0, w, h).data;
  const height = new Float32Array(w * h);
  for (let i = 0; i < height.length; i++) height[i] = px[i * 4] / 255;
  // Soften slightly (yarn is round, not a hard line) and add loop clusters.
  const soft = boxBlur(height, w, h, Math.max(1, Math.round(0.0004 * pxPerM)));
  const lumps = boxBlur(boxBlur(Float32Array.from(height, () => rand()), w, h, Math.round(0.004 * pxPerM)), w, h, Math.round(0.004 * pxPerM));
  let lmin = Infinity;
  let lmax = -Infinity;
  for (const v of lumps) { if (v < lmin) lmin = v; if (v > lmax) lmax = v; }
  for (let i = 0; i < soft.length; i++) soft[i] = soft[i] * 0.8 + ((lumps[i] - lmin) / (lmax - lmin || 1)) * 0.35;
  return soft;
}

/** Blend a height field (as normals) on top of a scanned normal map (whiteout blend). */
function blendLoopNormals(baseCanvas, height, strength) {
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  const at = (x, y) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ax = (px[i] / 255) * 2 - 1;
      const ay = (px[i + 1] / 255) * 2 - 1;
      const az = (px[i + 2] / 255) * 2 - 1;
      // OpenGL convention (+Y up in texture space): image row y grows downward.
      const bx = -(at(x + 1, y) - at(x - 1, y)) * strength;
      const by = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = ax + bx;
      let ny = ay + by;
      let nz = az * 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      px[i] = Math.round((nx * 0.5 + 0.5) * 255);
      px[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      px[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Darken the detail map in the hollows between loops (raised loops catch light). */
function shadeDetailWithHeight(detailCanvas, height, amount) {
  const w = detailCanvas.width;
  const h = detailCanvas.height;
  const ctx = detailCanvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  let mean = 0;
  for (const v of height) mean += v;
  mean /= height.length;
  for (let i = 0; i < height.length; i++) {
    const k = 1 + (height[i] - mean) * amount;
    const g = Math.round(THREE.MathUtils.clamp((px[i * 4] / 255) * k, 0, 1) * 255);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
}

/** Neutral detail canvas of a fabric (used for the UI swatches too). */
export async function fabricDetailCanvas(kind, size) {
  const src = FABRIC_SOURCES[kind];
  if (src.procedural) return proceduralFabric(kind, size).detail;
  const img = await loadImage(sized(src.detail, size));
  const canvas = makeDetailCanvas(img, size, src.detailFrom, src.contrast, src.highpass || 0);
  if (src.loops) shadeDetailWithHeight(canvas, boucleLoopHeight(canvas.width, canvas.height, src.tileM[0]), src.loops.shade);
  return canvas;
}

/** Returns { detail, normal, rough|null, tileM } textures for a fabric. */
export async function loadFabricSet(kind, size) {
  const src = FABRIC_SOURCES[kind];
  if (!src) throw new Error(`Unknown fabric: ${kind}`);
  if (src.procedural) {
    await new Promise((r) => setTimeout(r, 0)); // let the loading indicator paint
    const maps = proceduralFabric(kind, size);
    return {
      detail: canvasTexture(maps.detail, THREE.NoColorSpace),
      normal: canvasTexture(maps.normal, THREE.NoColorSpace),
      rough: maps.rough ? canvasTexture(maps.rough, THREE.NoColorSpace) : null,
      tileM: src.tileM,
    };
  }
  const [detailImg, normalImg, roughImg] = await Promise.all([
    loadImage(sized(src.detail, size)),
    src.normal === src.detail ? null : loadImage(sized(src.normal, size)),
    src.rough ? loadImage(sized(src.rough, size)) : null,
  ]);
  const detailCanvas = makeDetailCanvas(detailImg, size, src.detailFrom, src.contrast, src.highpass || 0);
  const normalCanvas = drawToCanvas(normalImg || detailImg, size).canvas;
  if (src.loops) {
    await new Promise((r) => setTimeout(r, 0)); // let the loading indicator paint
    const height = boucleLoopHeight(normalCanvas.width, normalCanvas.height, src.tileM[0]);
    blendLoopNormals(normalCanvas, height, src.loops.normal * (size / 1024));
    shadeDetailWithHeight(detailCanvas, height, src.loops.shade);
  }
  const detail = canvasTexture(detailCanvas, THREE.NoColorSpace);
  const normal = canvasTexture(normalCanvas, THREE.NoColorSpace);
  const rough = roughImg ? canvasTexture(drawToCanvas(roughImg, size).canvas, THREE.NoColorSpace) : null;
  return { detail, normal, rough, tileM: src.tileM };
}

/**
 * Stains a pale veneer scan in place (deterministic, stays tileable):
 * - the scan's own grain is kept and its contrast raised (a stain settles in
 *   the pores, so the figure reads stronger on dark wood than on bare veneer);
 * - soft colour streaks run along the grain, as in a real board
 *   (sums of whole-period sines: the tile still repeats seamlessly);
 * - the result is centred on the stain colour (sRGB hex).
 */
function stainWood(canvas, { color, contrast, streaks }, grainVertical) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const lum = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    const l = 0.2126 * srgbToLinear(d[i * 4] / 255) + 0.7152 * srgbToLinear(d[i * 4 + 1] / 255) + 0.0722 * srgbToLinear(d[i * 4 + 2] / 255);
    lum[i] = l;
    sum += l;
  }
  const mean = sum / (w * h);
  const target = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((v) => srgbToLinear(v / 255));
  const rand = mulberry32(7);
  const waves = [2, 3, 5, 8, 13].map((k) => ({ k, a: rand() * 0.6 + 0.4, phi: rand() * Math.PI * 2 }));
  const drift = rand() * Math.PI * 2;
  const norm = waves.reduce((s, wv) => s + wv.a, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Position across the grain (0..1) with a slow wander along it.
      const along = (grainVertical ? y / h : x / w);
      const across = (grainVertical ? x / w : y / h) + 0.015 * Math.sin(2 * Math.PI * along + drift);
      let s = 0;
      for (const wv of waves) s += wv.a * Math.sin(2 * Math.PI * wv.k * across + wv.phi);
      const i = y * w + x;
      const f = Math.max(0.25, 1 + contrast * (lum[i] / mean - 1) + streaks * (s / norm));
      // Darker streaks lean slightly redder, lighter ones warmer and yellower.
      const warm = 1 + 0.06 * (f - 1);
      const lin = [target[0] * f, target[1] * f * warm, target[2] * f * (2 - warm)];
      for (let ch = 0; ch < 3; ch++) {
        const v = Math.min(1, Math.max(0, lin[ch]));
        d[i * 4 + ch] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Returns { color, normal, rough, tileM, grainVertical } textures for a wood. */
export async function loadWoodSet(kind, size) {
  const src = WOOD_SOURCES[kind];
  if (!src) throw new Error(`Unknown wood: ${kind}`);
  const [c, n, r] = await Promise.all([loadImage(sized(src.color, size)), loadImage(sized(src.normal, size)), loadImage(sized(src.rough, size))]);
  const colorCanvas = drawToCanvas(c, size).canvas;
  if (src.stain) stainWood(colorCanvas, src.stain, src.grainVertical);
  return {
    color: canvasTexture(colorCanvas, THREE.SRGBColorSpace),
    normal: canvasTexture(drawToCanvas(n, size).canvas, THREE.NoColorSpace),
    rough: canvasTexture(drawToCanvas(r, size).canvas, THREE.NoColorSpace),
    tileM: src.tileM,
    grainVertical: src.grainVertical,
  };
}
