// Shared page shell: language switch, cart badge, current nav item, notices.
import { initLang, setLang, getLang, applyTranslations, t, getUnits, setUnits } from './i18n.js';
import { initCart, unitCount, subscribe, getLoadProblem, getNotice } from './cart.js';
import { storage } from './storage.js';

// Units toggle: <div data-units-toggle></div> anywhere on a page.
function renderUnitToggles() {
  document.querySelectorAll('[data-units-toggle]').forEach((box) => {
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.setAttribute('role', 'group');
      box.classList.add('units-switch');
      for (const u of ['in', 'cm']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.unit = u;
        b.addEventListener('click', () => setUnits(u));
        box.append(b);
      }
    }
    box.setAttribute('aria-label', t('units.label'));
    box.querySelectorAll('[data-unit]').forEach((b) => {
      b.textContent = t(`units.${b.dataset.unit}`);
      b.setAttribute('aria-pressed', String(b.dataset.unit === getUnits()));
    });
  });
}

function renderLangButtons() {
  document.querySelectorAll('[data-lang]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === getLang()));
  });
}

function renderCartCount() {
  const n = unitCount();
  document.querySelectorAll('[data-cart-count]').forEach((el) => {
    el.textContent = String(n);
    el.classList.toggle('is-empty', n === 0);
  });
  document.querySelectorAll('[data-cart-count-label]').forEach((el) => {
    el.textContent = t('cart.countLabel', { n });
  });
}

function renderNotice() {
  const bar = document.querySelector('[data-storage-notice]');
  if (!bar) return;
  const msgs = [];
  if (!storage.isPersistent()) msgs.push(t('notice.noStorage'));
  if (getLoadProblem() === 'corrupted') msgs.push(t('notice.cartCorrupted'));
  if (getNotice() === 'currency_migrated') msgs.push(t('notice.currencyMigrated'));
  bar.textContent = msgs.join(' ');
  bar.hidden = msgs.length === 0;
}

// Phones / small tablets: the main navigation is a panel opened by a button.
// Closes on Escape (focus back on the button), a link, a click outside, or
// when the window becomes wide enough for the inline navigation.
function initMenu() {
  const btn = document.querySelector('[data-menu-toggle]');
  const nav = document.querySelector('[data-site-nav]');
  if (!btn || !nav) return;
  const header = btn.closest('.site-header');
  const wide = window.matchMedia('(min-width: 901px)');
  const setOpen = (open, { focus = false } = {}) => {
    btn.setAttribute('aria-expanded', String(open));
    btn.dataset.i18nAttr = `aria-label:${open ? 'nav.menuClose' : 'nav.menuOpen'}`;
    btn.setAttribute('aria-label', t(open ? 'nav.menuClose' : 'nav.menuOpen'));
    header?.classList.toggle('menu-open', open);
    if (open && focus) nav.querySelector('a')?.focus();
  };
  btn.addEventListener('click', () => setOpen(btn.getAttribute('aria-expanded') !== 'true', { focus: true }));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      btn.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (btn.getAttribute('aria-expanded') === 'true' && !header.contains(e.target)) setOpen(false);
  });
  wide.addEventListener('change', () => setOpen(false));
}

export function initShell() {
  initLang();
  initCart();
  applyTranslations(document);
  const page = document.body.dataset.page;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
  });
  document.querySelectorAll('[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => setLang(btn.dataset.lang));
  });
  renderLangButtons();
  renderCartCount();
  renderNotice();
  renderUnitToggles();
  initMenu();
  subscribe(() => { renderCartCount(); renderNotice(); });
  document.addEventListener('unitschange', renderUnitToggles);
  document.addEventListener('langchange', () => {
    renderLangButtons();
    renderCartCount();
    renderNotice();
    renderUnitToggles();
  });
  document.documentElement.classList.add('js-ready');
}

/** Helper: create an element with text content (never innerHTML). */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}
