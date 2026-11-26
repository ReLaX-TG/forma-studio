// Cart of concrete sofa configurations, kept in localStorage (or the safe
// fallback). Contains only product/option codes, quantities and the last
// seen unit price with its currency - never customer data.
//
// Format v2: { version: 2, lines: [{ id, product, options, quantity, unitPrice, currency }], notice }
// The old v1 cart (prices in PLN, no currency field) is migrated on load: the
// configurations are kept, but old amounts are dropped (unitPrice = null), so
// a PLN number can never be shown or sent as the same number of US dollars.
import { storage } from './storage.js';

const KEY = 'forma.cart.v2';
const LEGACY_KEY_V1 = 'forma.cart.v1';
export const MAX_QTY = 10;
export const MAX_LINES = 20;
const CODE_RE = /^[a-z0-9-]{1,40}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

let lines = [];
let notice = null; // 'currency_migrated' until the user has seen the cart
let loadProblem = null; // 'corrupted' when stored data had to be discarded
const listeners = new Set();

function newId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function configKey(product, options) {
  return product + '|' + Object.keys(options).sort().map((k) => `${k}=${options[k]}`).join('|');
}

function sanitizeLine(raw, { keepPrice }) {
  if (!raw || typeof raw !== 'object') return null;
  const { id, product, options, quantity, unitPrice, currency } = raw;
  if (typeof id !== 'string' || id.length > 64) return null;
  if (typeof product !== 'string' || !CODE_RE.test(product)) return null;
  if (!options || typeof options !== 'object' || Array.isArray(options)) return null;
  const cleanOptions = {};
  const keys = Object.keys(options);
  if (keys.length === 0 || keys.length > 10) return null;
  for (const k of keys) {
    if (!CODE_RE.test(k) || typeof options[k] !== 'string' || !CODE_RE.test(options[k])) return null;
    cleanOptions[k] = options[k];
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) return null;
  const priceOk = keepPrice && Number.isSafeInteger(unitPrice) && unitPrice >= 0
    && typeof currency === 'string' && CURRENCY_RE.test(currency);
  return {
    id, product, options: cleanOptions, quantity,
    unitPrice: priceOk ? unitPrice : null,
    currency: priceOk ? currency : null,
  };
}

function parseLines(rawLines, keepPrice) {
  const out = [];
  for (const l of rawLines.slice(0, MAX_LINES)) {
    const clean = sanitizeLine(l, { keepPrice });
    if (clean) out.push(clean);
    else loadProblem = 'corrupted';
  }
  return out;
}

/** Pure migration step, exported for tests: v1 data -> v2 data. */
export function migrateV1(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.lines)) throw new Error('shape');
  const migrated = parseLines(data.lines, false); // drop old PLN amounts
  return { version: 2, lines: migrated, notice: migrated.length ? 'currency_migrated' : null };
}

function read() {
  loadProblem = null;
  notice = null;
  const raw = storage.get(KEY);
  if (raw === null) {
    const legacy = storage.get(LEGACY_KEY_V1);
    if (legacy === null) return [];
    try {
      const v2 = migrateV1(JSON.parse(legacy));
      notice = v2.notice;
      storage.set(KEY, JSON.stringify(v2));
      storage.remove(LEGACY_KEY_V1);
      return v2.lines;
    } catch {
      loadProblem = 'corrupted';
      storage.remove(LEGACY_KEY_V1);
      return [];
    }
  }
  try {
    const data = JSON.parse(raw);
    if (!data || data.version !== 2 || !Array.isArray(data.lines)) throw new Error('shape');
    notice = data.notice === 'currency_migrated' ? data.notice : null;
    return parseLines(data.lines, true);
  } catch {
    loadProblem = 'corrupted';
    storage.remove(KEY);
    return [];
  }
}

function persist() {
  if (!lines.length) notice = null;
  storage.set(KEY, JSON.stringify({ version: 2, lines, notice }));
  for (const fn of listeners) fn(lines);
}

export function initCart() {
  lines = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      lines = read();
      for (const fn of listeners) fn(lines);
    }
  });
}

export function getLines() {
  return lines.map((l) => ({ ...l, options: { ...l.options } }));
}

export function getLine(id) {
  const l = lines.find((x) => x.id === id);
  return l ? { ...l, options: { ...l.options } } : null;
}

export function getLoadProblem() {
  return loadProblem;
}

export function getNotice() {
  return notice;
}

export function dismissNotice() {
  if (notice) {
    notice = null;
    persist();
  }
}

export function unitCount() {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Returns { status: 'added' | 'merged' | 'capped' | 'too_many_lines', id } */
export function addLine(product, options, quantity, unitPrice, currency) {
  const key = configKey(product, options);
  const existing = lines.find((l) => configKey(l.product, l.options) === key);
  if (existing) {
    const capped = existing.quantity + quantity > MAX_QTY;
    existing.quantity = Math.min(MAX_QTY, existing.quantity + quantity);
    existing.unitPrice = unitPrice;
    existing.currency = currency;
    persist();
    return { status: capped ? 'capped' : 'merged', id: existing.id };
  }
  if (lines.length >= MAX_LINES) return { status: 'too_many_lines', id: null };
  const line = { id: newId(), product, options: { ...options }, quantity: Math.min(MAX_QTY, quantity), unitPrice, currency };
  lines.push(line);
  persist();
  return { status: 'added', id: line.id };
}

/**
 * Replace the configuration of one line (editing from the configurator).
 * If the new configuration equals another line, the two are merged.
 * Returns { status: 'updated' | 'merged' | 'capped' | 'missing', id }.
 */
export function replaceLine(id, product, options, unitPrice, currency) {
  const line = lines.find((l) => l.id === id);
  if (!line) return { status: 'missing', id: null };
  const key = configKey(product, options);
  const twin = lines.find((l) => l.id !== id && configKey(l.product, l.options) === key);
  if (twin) {
    const capped = twin.quantity + line.quantity > MAX_QTY;
    twin.quantity = Math.min(MAX_QTY, twin.quantity + line.quantity);
    twin.unitPrice = unitPrice;
    twin.currency = currency;
    lines = lines.filter((l) => l.id !== id);
    persist();
    return { status: capped ? 'capped' : 'merged', id: twin.id };
  }
  line.product = product;
  line.options = { ...options };
  line.unitPrice = unitPrice;
  line.currency = currency;
  persist();
  return { status: 'updated', id: line.id };
}

export function setQuantity(id, quantity) {
  const line = lines.find((l) => l.id === id);
  if (!line || !Number.isInteger(quantity)) return;
  line.quantity = Math.max(1, Math.min(MAX_QTY, quantity));
  persist();
}

export function setUnitPrice(id, unitPrice, currency) {
  const line = lines.find((l) => l.id === id);
  if (line && (line.unitPrice !== unitPrice || line.currency !== currency)) {
    line.unitPrice = unitPrice;
    line.currency = currency;
    persist();
  }
}

export function removeLine(id) {
  lines = lines.filter((l) => l.id !== id);
  persist();
}

export function clearCart() {
  lines = [];
  persist();
}
