// Dev tooling (not shipped): catalogue screenshots with fixed cameras.
// On a configurator page opened with ?devshot=1, run in the console / via the
// browser tools:  const m = await import('/dev/tests/catalog_shots.js'); await m.shootAll('after', m.CODES)
// Cameras: docs/screenshots/catalog_views.json (the default view of each
// product and a close view at 0.42 of its distance), so before/after match.
export const CODES = ['forma-one', 'forma-slim', 'forma-lounge', 'forma-corner', 'forma-armchair', 'forma-ottoman',
  'forma-table-round', 'forma-table-oval', 'forma-table-nest', 'forma-media', 'forma-shelf', 'forma-dining',
  'forma-chair-wood', 'forma-chair-soft', 'forma-chair-wrap', 'forma-pouf-round', 'forma-pouf-square', 'forma-bench'];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(name, dataUrl) {
  const r = await fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, target: 'screenshots', dataUrl }) });
  return r.status;
}

export async function views() {
  const r = await fetch('/dev/fixtures/catalog-views.txt');
  return r.ok ? r.json() : {};
}

/** sel: optional { code: selection } to shoot other options than the defaults. */
export async function shootAll(tag, codes = CODES, { sel = {}, kinds = ['overall', 'close'], vw = null } = {}) {
  const V = window.formaDevViewer;
  const v = V.viewer();
  const cams = vw || window.__views || await views();
  const out = [];
  for (const code of codes) {
    await V.product(code);
    await V.idle();
    for (const [g, c] of Object.entries(sel[code] || {})) { await V.select(g, c); await V.idle(); }
    await wait(700);
    const cam = cams[code];
    for (const k of kinds) {
      const c = cam[k];
      v.setView(c.slice(0, 3), c.slice(3));
      await wait(300);
      out.push(await post(`catalog_${tag}_${code}_${k}`, v.snapshot(1200, 800, { background: '#efe6d9', type: 'image/jpeg', quality: 0.9 })));
    }
  }
  return out;
}
