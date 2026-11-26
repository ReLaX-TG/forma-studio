// Dev tooling (not shipped): end-to-end check of one product on the real
// configurator page (?devshot=1). Step 1 (configure): every option group is
// changed through the page's own selection handler to another compatible
// option, the price shown is compared with the server quote, and the item is
// added with the page's own "Add to cart" button. Step 2 (reopen): on the page
// opened from the cart's "Edit configuration" link, the restored selection,
// price and 3D model are read back. Results are kept in sessionStorage
// ("catalogE2E") so they survive the page changes.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const store = () => JSON.parse(sessionStorage.getItem('catalogE2E') || '{}');
const save = (s) => sessionStorage.setItem('catalogE2E', JSON.stringify(s));
const applied = () => Object.fromEntries((document.querySelector('[data-applied]')?.dataset.applied || '').split(';').map((x) => x.split('=')));
const priceShown = () => document.querySelector('.buy-bar, [data-buy]')?.innerText.match(/\$[\d,.]+/)?.[0];
const money = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

async function quote(code, options) {
  const r = await fetch('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ product: code, options, quantity: 1 }] }) });
  return (await r.json()).total;
}

async function ready() {
  for (let i = 0; i < 60 && !window.formaDevViewer; i++) await wait(100);
  await window.formaDevViewer.idle();
  await wait(300);
}

export async function configure(code) {
  await ready();
  const V = window.formaDevViewer;
  const cat = await (await fetch('/api/catalog')).json();
  const p = cat.products.find((x) => x.code === code);
  const start = { ...V.state().selection };
  // Change every group to its next option; the page repairs incompatible choices itself.
  for (const g of p.groups) {
    const cur = V.state().selection[g.code];
    const i = g.options.findIndex((o) => o.code === cur);
    const next = g.options[(i + 1) % g.options.length].code;
    await V.select(g.code, next);
    await V.idle();
  }
  await wait(300);
  const sel = { ...V.state().selection };
  const q = await quote(code, sel);
  const row = { code, start, sel, price: priceShown(), quote: money(q), body: applied().body || applied().family, changed: Object.keys(sel).filter((k) => sel[k] !== start[k]) };
  const btn = document.querySelector('form [type="submit"]');
  btn.click();
  await wait(600);
  const s = store();
  s[code] = { ...(s[code] || {}), configure: row };
  save(s);
  return row;
}

export async function reopen(code) {
  await ready();
  const V = window.formaDevViewer;
  const sel = { ...V.state().selection };
  const s = store();
  const want = s[code]?.configure;
  const row = { sel, price: priceShown(), editing: /edit=/.test(location.search), applied: applied(),
    sameSelection: !!want && JSON.stringify(sel) === JSON.stringify(want.sel), samePrice: !!want && priceShown() === want.price };
  s[code] = { ...(s[code] || {}), reopen: row };
  save(s);
  return row;
}

export const results = () => store();
export const reset = () => sessionStorage.removeItem('catalogE2E');
