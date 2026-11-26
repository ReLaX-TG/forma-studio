// Dev tooling (not shipped): layout check of the current page at the current
// viewport size. Reports horizontal overflow, small tap targets, small text,
// and whether any fixed / sticky element covers the 3D viewer's controls.
//   const m = await import('/dev/tests/layout_check.js'); m.check()
export function check() {
  const vw = document.documentElement.clientWidth;
  const out = { width: innerWidth, height: innerHeight, hscroll: document.documentElement.scrollWidth > vw + 1 };
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  // tap targets (buttons, links, inputs that are visible), WCAG 2.2 minimum 24 x 24 CSS px
  const small = [];
  for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, [role=button], label')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox')) continue; // their labels are the targets
    if (el.tagName === 'A' && el.closest('p, li') && getComputedStyle(el).display === 'inline') continue; // links inside text
    if (r.width < 24 || r.height < 24) small.push(`${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  out.smallTargets = small.slice(0, 12);
  out.smallTargetCount = small.length;
  // readable text: visible text nodes under 12 px
  const tiny = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (!n.textContent.trim() || !n.parentElement || !visible(n.parentElement)) continue;
    const fs = parseFloat(getComputedStyle(n.parentElement).fontSize);
    if (fs < 12) tiny.add(`${Math.round(fs)}px "${n.textContent.trim().slice(0, 24)}"`);
  }
  out.tinyText = [...tiny].slice(0, 8);
  // viewer controls covered by fixed / sticky elements?
  const controls = [...document.querySelectorAll('[data-view], [aria-label="Presentation mode"], [data-present]')].filter(visible);
  const overlays = [...document.querySelectorAll('body *')].filter((el) => { const p = getComputedStyle(el).position; return (p === 'fixed' || p === 'sticky') && visible(el); });
  const covered = [];
  for (const c of controls) {
    const r = c.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    if (top && !c.contains(top) && !top.contains(c)) covered.push(`${c.dataset.view || c.getAttribute('aria-label')} under ${top.tagName.toLowerCase()}.${String(top.className).split(' ')[0]}`);
  }
  out.viewerControls = controls.length;
  out.coveredControls = covered;
  out.fixedOrSticky = overlays.map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`).slice(0, 6);
  return out;
}
