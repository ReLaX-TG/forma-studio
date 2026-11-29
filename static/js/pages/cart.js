import { initShell, el } from '../core/shell.js';
import { t, money, moneyWithCode, number } from '../core/i18n.js';
import { loadCatalog } from '../core/catalog.js';
import { apiFetch } from '../core/api.js';
import * as cart from '../core/cart.js';
import { configDetails, productName, unavailableText } from '../core/lines.js';

initShell();

const $ = (s) => document.querySelector(s);
const ui = {
  layout: $('[data-cart-layout]'),
  lines: $('[data-lines]'),
  empty: $('[data-empty]'),
  units: $('[data-units]'),
  total: $('[data-total]'),
  checkout: $('[data-checkout]'),
  blocked: $('[data-checkout-blocked]'),
  messages: $('[data-messages]'),
  catalogError: $('[data-catalog-error]'),
  title: $('#cart-title'),
};

const params = new URLSearchParams(location.search);
const state = {
  catalog: null,
  serverPrices: new Map(), // line id -> unit price confirmed by the server
  messages: [], // [{ code, params, tone }]
};
if (params.get('updated')) {
  const r = params.get('result');
  state.messages.push({ code: r === 'merged' || r === 'capped' ? 'cart.editMerged' : 'cart.editUpdated', tone: 'success' });
  state.highlight = params.get('updated');
  history.replaceState(null, '', '/cart');
}

function renderMessages() {
  ui.messages.replaceChildren(...state.messages.map((m) =>
    el('p', { class: `msg is-${m.tone || 'info'}`, text: t(m.code, m.params || {}) })));
}

function lineValidity(line) {
  return state.catalog.validate(line.product, line.options);
}

/** Editing opens the line's own product (stable link) with its options. */
function editHref(line) {
  return `/configure/${encodeURIComponent(line.product)}?edit=${encodeURIComponent(line.id)}`;
}

/** Re-render without losing keyboard focus inside the list (same line, same control). */
function renderKeepingFocus() {
  const active = document.activeElement;
  const li = active && ui.lines.contains(active) ? active.closest('.cart-line') : null;
  const key = li ? [li.dataset.id, [...li.querySelectorAll('a, button')].indexOf(active)] : null;
  render();
  if (key) {
    const again = ui.lines.querySelector(`[data-id="${CSS.escape(key[0])}"]`);
    const controls = again ? [...again.querySelectorAll('a, button')] : [];
    controls[key[1]]?.focus();
  }
}

function render() {
  if (!state.catalog) return;
  const lines = cart.getLines();
  ui.empty.hidden = lines.length > 0;
  ui.layout.hidden = lines.length === 0;
  renderMessages();
  if (!lines.length) {
    ui.lines.replaceChildren();
    return;
  }

  let total = 0;
  const cur = state.catalog.currency;
  let units = 0;
  let invalid = 0;
  const items = lines.map((line) => {
    const v = lineValidity(line);
    const name = productName(state.catalog, line.product);
    const li = el('li', { class: 'cart-line' + (v.ok ? '' : ' is-invalid') + (state.highlight === line.id ? ' is-highlight' : ''), dataset: { id: line.id } });
    const head = el('div', { class: 'line-head' }, el('h2', { class: 'line-title', text: name }));
    li.append(head, configDetails(state.catalog, line.product, line.options));
    if (!v.ok) {
      // Explained, never replaced silently: the customer decides to edit or remove it.
      invalid += 1;
      li.append(el('p', { class: 'msg is-error', role: 'note', text: `${unavailableText(state.catalog, line, v)} ${t(state.catalog.product(line.product) ? 'cart.unavailableHint' : 'cart.removeHint')}` }));
      li.append(el('div', { class: 'line-actions' },
        state.catalog.product(line.product)
          ? el('a', { class: 'btn btn-ghost', href: editHref(line), text: t('cart.edit') }) : null,
        el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => remove(line.id), text: t('cart.remove') })));
      return li;
    }
    const unit = state.serverPrices.get(line.id) ?? state.catalog.estimate(v.product, line.options).unitPrice;
    const lineTotal = unit * line.quantity;
    total += lineTotal;
    units += line.quantity;

    const qtyId = `qty-${line.id}`;
    const qty = el('div', { class: 'qty', role: 'group', 'aria-label': t('cart.qtyFor', { name }) },
      el('button', {
        type: 'button', class: 'qty-btn', 'aria-label': t('cart.decrease'),
        disabled: line.quantity <= 1, onclick: () => changeQty(line.id, line.quantity - 1, 'dec'),
        dataset: { qty: 'dec' },
      }, '−'),
      el('output', { id: qtyId, class: 'qty-value', 'aria-live': 'polite', text: number(line.quantity) }),
      el('button', {
        type: 'button', class: 'qty-btn', 'aria-label': t('cart.increase'),
        disabled: line.quantity >= cart.MAX_QTY, onclick: () => changeQty(line.id, line.quantity + 1, 'inc'),
        dataset: { qty: 'inc' },
      }, '+'));
    li.append(el('div', { class: 'line-foot' },
      el('div', { class: 'line-qty' }, el('span', { class: 'muted', text: t('cart.quantity') }), qty),
      el('dl', { class: 'line-prices' },
        el('div', {}, el('dt', { text: t('cart.unitPrice') }), el('dd', { text: money(unit, cur) })),
        el('div', {}, el('dt', { text: t('cart.lineTotal') }), el('dd', { class: 'strong', text: money(lineTotal, cur) })))));
    li.append(el('div', { class: 'line-actions' },
      el('a', { class: 'btn btn-ghost', href: editHref(line), text: t('cart.edit') }),
      el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => remove(line.id), text: t('cart.remove') })));
    return li;
  });
  ui.lines.replaceChildren(...items);
  ui.units.textContent = number(units);
  ui.total.textContent = moneyWithCode(total, cur);
  const blocked = invalid > 0 || units === 0;
  ui.blocked.hidden = invalid === 0;
  ui.checkout.classList.toggle('is-disabled', blocked);
  if (blocked) {
    ui.checkout.setAttribute('aria-disabled', 'true');
    ui.checkout.removeAttribute('href');
  } else {
    ui.checkout.removeAttribute('aria-disabled');
    ui.checkout.setAttribute('href', '/checkout');
  }
}

function changeQty(id, qty, which) {
  cart.setQuantity(id, qty);
  render();
  const line = ui.lines.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const btn = line?.querySelector(`[data-qty="${which}"]`);
  const other = line?.querySelector(`[data-qty="${which === 'inc' ? 'dec' : 'inc'}"]`);
  (btn && !btn.disabled ? btn : other)?.focus();
}

function remove(id) {
  const lines = cart.getLines();
  const idx = lines.findIndex((l) => l.id === id);
  cart.removeLine(id);
  state.messages = [{ code: 'cart.removed', tone: 'info' }];
  render();
  const rest = ui.lines.querySelectorAll('.cart-line');
  const next = rest[Math.min(idx, rest.length - 1)];
  const target = next ? next.querySelector('.line-actions a, .line-actions button') : ui.title;
  target?.focus();
}

async function confirmPrices() {
  const lines = cart.getLines().filter((l) => lineValidity(l).ok);
  if (!lines.length) return;
  try {
    const quote = await apiFetch('/api/quote', {
      method: 'POST',
      body: { items: lines.map((l) => ({ product: l.product, options: l.options, quantity: l.quantity })) },
    });
    let changed = false;
    quote.lines.forEach((q, i) => {
      const line = lines[i];
      if (!q.ok) return;
      state.serverPrices.set(line.id, q.unitPrice);
      if (line.unitPrice !== null && (line.unitPrice !== q.unitPrice || line.currency !== quote.currency)) changed = true;
      cart.setUnitPrice(line.id, q.unitPrice, quote.currency);
    });
    if (changed) state.messages.push({ code: 'cart.pricesUpdated', tone: 'info' });
  } catch {
    state.messages.push({ code: 'cart.quoteFailed', tone: 'info' });
  }
  renderKeepingFocus();
}

async function start() {
  ui.catalogError.hidden = true;
  try {
    state.catalog = await loadCatalog();
  } catch {
    ui.catalogError.hidden = false;
    return;
  }
  if (cart.getNotice() === 'currency_migrated') {
    state.messages.push({ code: 'cart.currencyMigrated', tone: 'info' });
    cart.dismissNotice(); // shown here once; the message stays on this page view
  }
  render();
  if (state.highlight) {
    ui.lines.querySelector(`[data-id="${CSS.escape(state.highlight)}"] a`)?.focus();
  }
  confirmPrices();
}

$('[data-catalog-retry]').addEventListener('click', start);
cart.subscribe(() => renderKeepingFocus());
document.addEventListener('langchange', renderKeepingFocus);
document.addEventListener('unitschange', renderKeepingFocus);
start();
