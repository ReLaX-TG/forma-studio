// Collection: cards built from the server catalogue (no WebGL per card - each
// card shows a prepared render of that exact model in its standard version).
// Filters and sorting live in the URL (?category=&min=&sort=), so a filtered
// list is a stable, shareable link.
import { initShell, el } from '../core/shell.js';
import { t, money } from '../core/i18n.js';
import { loadCatalog } from '../core/catalog.js';
import { productCard } from '../core/cards.js';

initShell();

const $ = (s) => document.querySelector(s);
const ui = {
  form: $('[data-filters]'),
  cats: $('[data-categories]'),
  min: $('[data-min-price]'),
  sort: $('[data-sort]'),
  grid: $('[data-grid]'),
  empty: $('[data-empty]'),
  count: $('[data-count]'),
  error: $('[data-catalog-error]'),
  toggle: $('[data-filters-toggle]'),
  panel: $('[data-filters-panel]'),
  activeCount: $('[data-active-count]'),
};
// Thresholds in USD cents, applied to each product's starting price.
const MIN_PRICES = [0, 50000, 100000, 150000, 200000];
const SORTS = ['default', 'asc', 'desc'];

let catalog = null;
const filters = readUrl();

function readUrl() {
  const q = new URLSearchParams(location.search);
  const min = Number(q.get('min'));
  return {
    category: q.get('category') || 'all',
    min: MIN_PRICES.includes(min) ? min : 0,
    sort: SORTS.includes(q.get('sort')) ? q.get('sort') : 'default',
  };
}

function writeUrl() {
  const q = new URLSearchParams();
  if (filters.category !== 'all') q.set('category', filters.category);
  if (filters.min) q.set('min', String(filters.min));
  if (filters.sort !== 'default') q.set('sort', filters.sort);
  const s = q.toString();
  history.replaceState(null, '', s ? `/collection?${s}` : '/collection');
}

function renderControls() {
  const cats = ['all', ...catalog.categories];
  // A group of categories from the home page (e.g. "straight,corner" = sofas)
  // is kept when every part exists; anything else falls back to "all".
  const parts = filters.category.split(',');
  if (!(parts.length > 1 ? parts.every((c) => catalog.categories.includes(c)) : cats.includes(filters.category))) filters.category = 'all';
  ui.cats.replaceChildren(...cats.map((c) => {
    const id = `cat-${c}`;
    const input = el('input', { type: 'radio', name: 'category', value: c, id, class: 'visually-hidden choice-input', checked: filters.category === c });
    input.addEventListener('change', () => { filters.category = c; update(); });
    return el('span', { class: 'col-cat' }, input,
      el('label', { for: id, class: 'chip', text: c === 'all' ? t('col.catAll') : t(`cat.${c}`) }));
  }));
  ui.min.replaceChildren(...MIN_PRICES.map((v) => el('option', {
    value: String(v), selected: v === filters.min,
    text: v ? `${money(v, catalog.currency)}+` : t('col.anyPrice'),
  })));
  ui.sort.replaceChildren(...SORTS.map((s) => el('option', {
    value: s, selected: s === filters.sort,
    text: t(`col.sort${s[0].toUpperCase()}${s.slice(1)}`),
  })));
}

function activeCount() {
  return (filters.category !== 'all') + (filters.min > 0) + (filters.sort !== 'default');
}

function renderActive() {
  const n = activeCount();
  ui.activeCount.hidden = n === 0;
  ui.activeCount.textContent = String(n);
  // "Clear" works on the active filters only; disabled when there are none.
  document.querySelectorAll('.col-toolbar [data-clear]').forEach((b) => { b.disabled = n === 0; });
}

function render({ controls = true } = {}) {
  if (!catalog) return;
  // Controls are rebuilt only for language/unit changes, so keyboard focus
  // (e.g. arrow keys moving through the category radios) is never lost.
  if (controls) {
    const focusId = document.activeElement?.id;
    renderControls();
    if (focusId) document.getElementById(focusId)?.focus();
  }
  const all = catalog.list();
  const wanted = filters.category.split(',');
  let items = all.filter((p) => (filters.category === 'all' || wanted.includes(p.category))
    && catalog.fromPrice(p) >= filters.min);
  if (filters.sort === 'asc') items = [...items].sort((a, b) => catalog.fromPrice(a) - catalog.fromPrice(b));
  if (filters.sort === 'desc') items = [...items].sort((a, b) => catalog.fromPrice(b) - catalog.fromPrice(a));
  ui.grid.replaceChildren(...items.map((p) => productCard(catalog, p)));
  ui.empty.hidden = items.length > 0;
  ui.grid.hidden = items.length === 0;
  ui.count.textContent = t('col.count', { n: items.length, total: all.length });
  if (wanted.length > 1) {
    // No single chip matches a group: say which categories are shown.
    ui.count.textContent += ` · ${t('col.groupShown', { group: wanted.map((c) => t(`cat.${c}`)).join(', ') })}`;
  }
  renderActive();
}

// Phones: price / sort / clear open in a panel under the "Filters" button.
ui.toggle.addEventListener('click', () => {
  const open = ui.toggle.getAttribute('aria-expanded') !== 'true';
  ui.toggle.setAttribute('aria-expanded', String(open));
  ui.panel.classList.toggle('is-open', open);
  if (open) ui.min.focus();
});
ui.panel.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.toggle.getAttribute('aria-expanded') === 'true') {
    ui.toggle.setAttribute('aria-expanded', 'false');
    ui.panel.classList.remove('is-open');
    ui.toggle.focus();
  }
});

function update({ controls = false } = {}) {
  writeUrl();
  render({ controls });
}

ui.min.addEventListener('change', () => { filters.min = Number(ui.min.value); update(); });
ui.sort.addEventListener('change', () => { filters.sort = ui.sort.value; update(); });
document.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => {
  Object.assign(filters, { category: 'all', min: 0, sort: 'default' });
  update({ controls: true });
  ui.cats.querySelector('input')?.focus();
}));
ui.form.addEventListener('submit', (e) => e.preventDefault());

loadCatalog()
  .then((c) => { catalog = c; render(); })
  .catch(() => { ui.error.hidden = false; });
document.addEventListener('langchange', () => render());
document.addEventListener('unitschange', () => render());
