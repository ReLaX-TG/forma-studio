// Home page (layout 02): static markup with three live parts -
//  - "from" prices of the featured pieces come from the server catalogue;
//  - category links whose categories have no products are hidden.
// No 3D scene runs on this page: the hero is a static picture (plain HTML
// and CSS, no script), the cards and material photos are prepared images.
import { initShell } from '../core/shell.js';
import { t, money } from '../core/i18n.js';
import { loadCatalog } from '../core/catalog.js';
import { priceKey } from '../core/cards.js';

initShell();

const error = document.querySelector('[data-catalog-error]');
let catalog = null;

function render() {
  document.querySelectorAll('[data-configure-label]').forEach((a) => {
    a.setAttribute('aria-label', t('col.configureLabel', { product: a.dataset.configureLabel }));
  });
  if (!catalog) return;
  document.querySelectorAll('[data-featured]').forEach((card) => {
    const p = catalog.product(card.dataset.featured);
    // A piece that is not in the catalogue is not shown (never a broken link).
    card.hidden = !p;
    if (p) card.querySelector('[data-price]').textContent = t(priceKey(p), { amount: money(catalog.fromPrice(p), catalog.currency) });
  });
  const present = new Set(catalog.list().map((p) => p.category));
  document.querySelectorAll('[data-cats]').forEach((a) => {
    a.closest('li').hidden = !a.dataset.cats.split(',').some((c) => present.has(c));
  });
}

loadCatalog().then((c) => { catalog = c; render(); }).catch(() => { error.hidden = false; });
render();
document.addEventListener('langchange', render);
