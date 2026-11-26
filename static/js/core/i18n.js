// Interface language. English is the default whenever no choice is saved,
// regardless of the browser language. Texts are looked up at render time:
// app state keeps codes and raw values only, never translated strings.
import en from '../i18n/en.js';
import uk from '../i18n/uk.js';
import { storage } from './storage.js';

const DICTS = { en, uk };
const LOCALES = { en: 'en-US', uk: 'uk-UA' };
const KEY = 'forma.lang';
const UNITS_KEY = 'forma.units';
let lang = 'en';
let units = 'in'; // display only; dimensions are stored once, in centimetres

export function initLang() {
  const saved = storage.get(KEY);
  lang = saved === 'uk' || saved === 'en' ? saved : 'en';
  const savedUnits = storage.get(UNITS_KEY);
  units = savedUnits === 'cm' ? 'cm' : 'in';
  document.documentElement.lang = lang;
}

export function getLang() {
  return lang;
}

export function setLang(next) {
  if (!DICTS[next] || next === lang) return;
  lang = next;
  storage.set(KEY, next);
  document.documentElement.lang = next;
  applyTranslations(document);
  document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
}

export function t(key, params = {}) {
  let s = DICTS[lang][key];
  if (s === undefined) s = DICTS.en[key];
  if (s === undefined) return key;
  return s.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

export function has(key) {
  return key in DICTS[lang] || key in DICTS.en;
}

export function applyTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const pair of el.dataset.i18nAttr.split(';')) {
      const [attr, key] = pair.split(':').map((s) => s.trim());
      if (attr && key) el.setAttribute(attr, t(key));
    }
  });
}

/** Catalogue texts come as { en, uk } objects. */
export function loc(obj) {
  if (!obj || typeof obj !== 'object') return '';
  return obj[lang] ?? obj.en ?? '';
}

/**
 * Format integer minor units (e.g. USD cents) for display. The currency always
 * comes from the server data, never from the interface language, so switching
 * EN/UA changes only the formatting, not the currency or the amount.
 */
export function money(minor, currency) {
  if (!Number.isSafeInteger(minor) || typeof currency !== 'string' || currency.length !== 3) {
    throw new TypeError('money() needs integer minor units and an ISO currency code');
  }
  // en-US: "$1,499.00"; uk-UA: "1 499,00 USD" (code, so "$" is never ambiguous).
  const display = lang === 'en' ? 'narrowSymbol' : 'code';
  const fmt = new Intl.NumberFormat(LOCALES[lang], { style: 'currency', currency, currencyDisplay: display });
  const digits = fmt.resolvedOptions().maximumFractionDigits;
  // Split into whole units and remainder with integer maths; only the final
  // display string is produced by Intl.
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const scale = 10 ** digits;
  const whole = Math.trunc(abs / scale);
  const frac = abs % scale;
  const parts = fmt.formatToParts(whole).map((p) => (p.type === 'fraction' ? { ...p, value: String(frac).padStart(digits, '0') } : p));
  return (negative ? '−' : '') + parts.map((p) => p.value).join('');
}

/** Amount with an explicit currency code, e.g. "$1,499.00 USD". */
export function moneyWithCode(minor, currency) {
  const s = money(minor, currency);
  return s.includes(currency) ? s : `${s} ${currency}`;
}

export function number(n, options) {
  return new Intl.NumberFormat(LOCALES[lang], options).format(n);
}

export function cm(n) {
  return t('unit.cm', { n: number(n) });
}

export function getUnits() {
  return units;
}

export function setUnits(next) {
  if ((next !== 'in' && next !== 'cm') || next === units) return;
  units = next;
  storage.set(UNITS_KEY, next);
  document.dispatchEvent(new CustomEvent('unitschange', { detail: { units } }));
}

function inches(cmValue) {
  const v = Math.round((cmValue / 2.54) * 10) / 10;
  return t('unit.in', { n: number(v, { maximumFractionDigits: 1 }) });
}

/** A length stored in centimetres, shown in the chosen unit (inches by default). */
export function length(cmValue) {
  return units === 'cm' ? cm(cmValue) : inches(cmValue);
}

/** The same length in the other unit (e.g. "150 cm" next to "59.1 in"). */
export function lengthOther(cmValue) {
  return units === 'cm' ? inches(cmValue) : cm(cmValue);
}
