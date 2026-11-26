// Small shaping helpers for the soft parts of the approved models
// (forma-one.js, forma-slim.js). Pure functions, no state; the older shared
// generator in models.js does not use them.

export function smooth01(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** Soft clamp: values beyond `limit` are pressed back to it (with a short blend). */
export function pressMax(v, limit, soft = 0.004) {
  if (v <= limit - soft) return v;
  const over = v - (limit - soft);
  return limit - soft + soft * (1 - Math.exp(-over / soft));
}
export function pressMin(v, limit, soft = 0.004) {
  return -pressMax(-v, -limit, soft);
}

/**
 * Round a block corner: points of the corner square (edge at (ex, ez), R
 * wide) are pulled radially onto a quarter circle of radius R. The map is
 * continuous (identity on the square's inner edges), so the whole column -
 * boxing, edge roll and welt - follows the same rounded outline.
 * `ax` / `az` name the two axes of the corner's plane.
 */
export function roundPlanCorner(p, rest, ex, ez, sx, sz, R, ax = 'x', az = 'z') {
  const a = (rest[ax] - (ex - sx * R)) * sx;
  const b = (rest[az] - (ez - sz * R)) * sz;
  if (a <= 0 || b <= 0) return;
  const s = Math.max(a, b) / Math.hypot(a, b);
  p[ax] += sx * a * (s - 1);
  p[az] += sz * b * (s - 1);
}
