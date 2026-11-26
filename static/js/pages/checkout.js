import { initShell, el } from '../core/shell.js';
import { t, money, moneyWithCode, number } from '../core/i18n.js';
import { loadCatalog } from '../core/catalog.js';
import { apiFetch, ApiFailure } from '../core/api.js';
import * as cart from '../core/cart.js';
import { configDetails, productName } from '../core/lines.js';

initShell();

const $ = (s) => document.querySelector(s);
const ui = {
  empty: $('[data-empty]'),
  loadError: $('[data-load-error]'),
  loadErrorText: $('[data-load-error-text]'),
  layout: $('[data-checkout-layout]'),
  form: $('[data-form]'),
  fieldset: $('[data-fieldset]'),
  summary: $('[data-summary-lines]'),
  total: $('[data-total]'),
  priceChange: $('[data-price-change]'),
  priceChangeText: $('[data-price-change-text]'),
  acceptPrice: $('[data-accept-price]'),
  submit: $('[data-submit]'),
  submitLabel: $('[data-submit-label]'),
  status: $('[data-status]'),
  retry: $('[data-retry]'),
  success: $('[data-success]'),
  orderNumber: $('[data-order-number]'),
  orderTotal: $('[data-order-total]'),
};

const simulate = new URLSearchParams(location.search).get('simulate');
// "test": public test checkout - no contact fields, the server stores a fictional buyer.
const TEST_MODE = ui.form.dataset.mode === 'test';
const FIELDS = TEST_MODE ? {} : {
  name: { required: true, min: 2, max: 80 },
  email: { required: true, min: 5, max: 120, email: true },
  phone: { required: true, min: 7, max: 20, phone: true },
  city: { required: true, min: 2, max: 80 },
  street: { required: true, min: 3, max: 120 },
  apartment: { required: false, min: 0, max: 20 },
  comment: { required: false, min: 0, max: 500 },
};

const state = {
  catalog: null,
  lines: [],
  quote: null,
  acceptedTotal: null,
  priceChange: null, // { from, to } integer minor units (USD cents)
  attempt: null, // { token, key, payload, status, sends }
  fieldErrors: {},
  status: null, // { code, tone }
  loadError: null, // message code
  result: null,
};

function newToken() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- rendering ----------
function renderSummary() {
  const q = state.quote;
  if (!q) return;
  const cur = q.currency;
  ui.summary.replaceChildren(...q.lines.map((line) =>
    el('li', { class: 'summary-line' },
      el('div', { class: 'summary-line-head' },
        el('strong', { text: productName(state.catalog, line.product) }),
        el('span', { text: money(line.lineTotal, cur) })),
      configDetails(state.catalog, line.product, line.options),
      el('p', { class: 'muted', text: t('co.qtyTimes', { qty: number(line.quantity), unit: money(line.unitPrice, cur) }) }))));
  ui.total.textContent = moneyWithCode(q.total, cur);
  ui.priceChange.hidden = !state.priceChange;
  if (state.priceChange) {
    ui.priceChangeText.textContent = state.priceChange.from === null
      ? t('co.priceChangedNoOld', { to: moneyWithCode(state.priceChange.to, cur) })
      : t('co.priceChanged', { from: moneyWithCode(state.priceChange.from, cur), to: moneyWithCode(state.priceChange.to, cur) });
  }
  ui.submitLabel.textContent = state.acceptedTotal !== null
    ? t('co.placeWithTotal', { total: moneyWithCode(state.acceptedTotal, cur) })
    : t('co.place');
}

function renderFieldErrors() {
  for (const name of Object.keys(FIELDS)) {
    const input = ui.form.elements[name];
    const box = ui.form.querySelector(`[data-error-for="${name}"]`);
    const code = state.fieldErrors[name];
    box.textContent = code ? t(`fieldError.${code}`, { max: FIELDS[name].max, min: FIELDS[name].min }) : '';
    if (code) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function renderStatus() {
  const s = state.status;
  ui.status.replaceChildren();
  ui.status.className = 'submit-status' + (s ? ` is-${s.tone}` : '');
  if (s) {
    ui.status.append(t(s.code));
    if (s.cartLink) ui.status.append(' ', el('a', { href: '/cart', text: t('co.backToCart') }));
  }
  const a = state.attempt;
  const sending = a && a.status === 'sending';
  const uncertain = a && a.status === 'uncertain';
  ui.retry.hidden = !uncertain;
  ui.submit.hidden = uncertain;
  ui.submit.disabled = sending;
  ui.submit.setAttribute('aria-busy', String(!!sending));
  ui.fieldset.disabled = sending || uncertain;
}

function renderAll() {
  if (state.result) {
    ui.layout.hidden = true;
    ui.success.hidden = false;
    ui.orderNumber.textContent = state.result.orderNumber;
    ui.orderTotal.textContent = moneyWithCode(state.result.total, state.result.currency);
    return;
  }
  if (state.loadError) {
    ui.loadError.hidden = false;
    ui.loadErrorText.textContent = t(state.loadError);
    ui.layout.hidden = true;
    return;
  }
  ui.loadError.hidden = true;
  renderSummary();
  renderFieldErrors();
  renderStatus();
}

// ---------- validation ----------
function readCustomer() {
  const out = {};
  for (const name of Object.keys(FIELDS)) out[name] = ui.form.elements[name].value;
  return out;
}

function validate(customer) {
  const errors = {};
  for (const [name, rule] of Object.entries(FIELDS)) {
    const v = customer[name].replace(/\s+/g, ' ').trim();
    if (!v) { if (rule.required) errors[name] = 'required'; continue; }
    if (v.length < rule.min) errors[name] = 'too_short';
    else if (v.length > rule.max) errors[name] = 'too_long';
    else if (rule.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors[name] = 'invalid_format';
    else if (rule.phone) {
      const digits = (v.match(/\d/g) || []).length;
      if (!/^\+?[0-9 ()-]{7,20}$/.test(v) || digits < 7 || digits > 15) errors[name] = 'invalid_format';
    }
  }
  return errors;
}

// ---------- submit ----------
function focusFirstError() {
  const first = Object.keys(FIELDS).find((n) => state.fieldErrors[n]);
  if (first) ui.form.elements[first].focus();
}

async function send() {
  const attempt = state.attempt;
  attempt.status = 'sending';
  attempt.sends += 1;
  state.status = { code: 'co.sending', tone: 'info' };
  renderStatus();
  try {
    const data = await apiFetch('/api/orders', { method: 'POST', body: attempt.payload, timeoutMs: 15000 });
    if (simulate === 'lost-response' && attempt.sends === 1) {
      // Test switch: the order was saved, but we pretend the answer was lost.
      throw new ApiFailure('timeout');
    }
    attempt.status = 'success';
    state.result = { orderNumber: data.orderNumber, total: data.total, currency: data.currency };
    state.status = null;
    cart.clearCart();
    renderAll();
    ui.success.focus();
  } catch (err) {
    if (!(err instanceof ApiFailure)) throw err;
    if (err.uncertain) {
      attempt.status = 'uncertain';
      state.status = { code: 'co.uncertain', tone: 'warning' };
      renderStatus();
      ui.retry.focus();
      return;
    }
    attempt.status = 'failed';
    const code = err.code;
    if (err.status === 409 && code === 'price_changed' && err.body.error.quote) {
      const from = state.acceptedTotal;
      state.quote = err.body.error.quote;
      state.priceChange = { from, to: state.quote.total };
      state.acceptedTotal = null;
      state.status = { code: 'co.confirmPriceFirst', tone: 'warning' };
      renderAll();
      ui.acceptPrice.focus();
      return;
    }
    if (err.status === 409 && code === 'token_conflict') {
      state.attempt = null; // the next submit starts a fresh attempt
      state.status = { code: 'co.tokenConflict', tone: 'error' };
    } else if (err.status === 422 && code === 'invalid_customer') {
      state.fieldErrors = (err.body.error && err.body.error.fields) || {};
      state.status = { code: 'co.fixFields', tone: 'error' };
      renderAll();
      focusFirstError();
      return;
    } else if (err.status === 422) {
      state.status = { code: 'co.itemsInvalid', tone: 'error', cartLink: true };
    } else {
      state.status = { code: 'co.failed', tone: 'error' };
    }
    renderAll();
  }
}

ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const a = state.attempt;
  if (a && (a.status === 'sending' || a.status === 'success')) return;
  if (a && a.status === 'uncertain') { send(); return; }
  if (state.acceptedTotal === null) {
    state.status = { code: 'co.confirmPriceFirst', tone: 'warning' };
    renderStatus();
    ui.acceptPrice.focus();
    return;
  }
  const customer = readCustomer();
  state.fieldErrors = validate(customer);
  renderFieldErrors();
  if (Object.keys(state.fieldErrors).length) {
    state.status = { code: 'co.fixFields', tone: 'error' };
    renderStatus();
    focusFirstError();
    return;
  }
  const items = state.lines.map((l) => ({ product: l.product, options: l.options, quantity: l.quantity }));
  const key = JSON.stringify({ items, customer });
  // Same data -> same attempt -> same token. A new token only for new data.
  if (!a || a.key !== key) state.attempt = { token: newToken(), key, sends: 0, status: 'new' };
  state.attempt.payload = { requestToken: state.attempt.token, items, customer, expectedTotal: state.acceptedTotal };
  send();
});

ui.retry.addEventListener('click', () => {
  if (state.attempt && state.attempt.status === 'uncertain') send();
});

ui.acceptPrice.addEventListener('click', () => {
  state.acceptedTotal = state.quote.total;
  state.priceChange = null;
  state.status = { code: 'co.priceAccepted', tone: 'info' };
  const lines = cart.getLines();
  state.quote.lines.forEach((q, i) => { if (q.ok && lines[i]) cart.setUnitPrice(lines[i].id, q.unitPrice, state.quote.currency); });
  renderAll();
  ui.submit.focus();
});

// ---------- load ----------
async function start() {
  state.loadError = null;
  ui.loadError.hidden = true;
  state.lines = cart.getLines();
  if (!state.lines.length) {
    ui.empty.hidden = false;
    return;
  }
  try {
    state.catalog = await loadCatalog();
  } catch {
    state.loadError = 'error.catalog';
    renderAll();
    return;
  }
  if (state.lines.some((l) => !state.catalog.validate(l.product, l.options).ok)) {
    state.loadError = 'co.itemsInvalid';
    renderAll();
    return;
  }
  try {
    state.quote = await apiFetch('/api/quote', {
      method: 'POST',
      body: { items: state.lines.map((l) => ({ product: l.product, options: l.options, quantity: l.quantity })) },
    });
  } catch {
    state.loadError = 'co.quoteFailed';
    renderAll();
    return;
  }
  if (state.quote.lines.some((l) => !l.ok)) {
    state.loadError = 'co.itemsInvalid';
    renderAll();
    return;
  }
  // Old or foreign-currency prices are never compared as numbers: they count as unknown.
  const known = state.lines.every((l) => Number.isSafeInteger(l.unitPrice) && l.currency === state.quote.currency);
  const cartTotal = known ? state.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0) : null;
  if (cartTotal === state.quote.total) {
    state.acceptedTotal = state.quote.total;
  } else {
    state.priceChange = { from: cartTotal, to: state.quote.total };
  }
  ui.layout.hidden = false;
  renderAll();
}

ui.form.addEventListener('input', (e) => {
  const name = e.target.name;
  if (name && state.fieldErrors[name]) {
    delete state.fieldErrors[name];
    renderFieldErrors();
  }
});

document.querySelector('[data-load-retry]').addEventListener('click', start);
document.addEventListener('unitschange', () => { if (state.quote) renderSummary(); });
document.addEventListener('langchange', () => {
  if (state.catalog || state.result || state.loadError) renderAll();
});
start();
