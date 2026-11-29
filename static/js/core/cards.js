// Product card (collection page and home page): a prepared static render of
// the model in its standard version - never a live 3D scene per card.
// Short text only: name, a two-line summary, the "from" price in USD, a few
// colour swatches of the standard fabric and the Configure button. Full
// dimensions and technical notes live in the configurator.
import { el } from './shell.js';
import { t, loc, money } from './i18n.js';
import { optionText } from './lines.js';

const MAX_SWATCHES = 5;
// Bumped when the prepared renders are regenerated (browser cache).
const RENDER_V = '9'; // dark showroom catalogue previews (v8: plain beige; rollback copies in artifacts/previews_v12)

function configText(catalog, p, sel) {
  const name = (g) => {
    const o = catalog.option(p, g, sel[g]);
    return o ? optionText(o) : '';
  };
  const parts = [];
  if (catalog.isFurniture(p)) {
    for (const g of p.groups) {
      if (g.code === 'color') continue;
      parts.push(g.code === 'fabric' ? `${name('fabric')}, ${name('color')}` : name(g.code));
    }
    return parts.join(' · ');
  }
  if (p.constructionGroup) parts.push(name(p.constructionGroup));
  parts.push(`${name('fabric')}, ${name('color')}`, name('legs'));
  return parts.join(' · ');
}

/** Colour swatches that really exist for the product's standard fabric. */
function swatches(catalog, p) {
  const sel = p.defaultSelection;
  const fabric = catalog.option(p, 'fabric', sel.fabric);
  const colors = catalog.selectableOptions(p, 'color', sel);
  if (!fabric || !colors.length) return finishSwatches(catalog, p);
  const shown = colors.slice(0, MAX_SWATCHES);
  const row = el('p', {
    class: 'tile-swatches',
    // One accessible sentence instead of a list of unlabeled dots.
    'aria-label': t('col.colors', { n: colors.length, fabric: loc(fabric.name) }),
    role: 'img',
  });
  for (const c of shown) {
    const dot = el('span', { class: `tile-swatch${c.code === sel.color ? ' is-default' : ''}`, 'aria-hidden': 'true' });
    dot.style.setProperty('--swatch', c.attrs.hex);
    row.append(dot);
  }
  if (colors.length > shown.length) {
    row.append(el('span', { class: 'tile-swatch-more', 'aria-hidden': 'true', text: t('col.moreColors', { n: colors.length - shown.length }) }));
  }
  return row;
}

/** "From $249 per chair" / "From $499 for the set of two" - never ambiguous. */
export function priceKey(p) {
  if (p.attrs.price_unit === 'chair') return 'price.fromPerChair';
  if (p.attrs.set_pieces) return 'price.fromSet';
  return 'price.from';
}

/** Furniture without upholstery: the finishes of its main surface (top, body...). */
function finishSwatches(catalog, p) {
  const group = p.groups.find((g) => g.options.length > 1 && g.options.every((o) => o.attrs.hex));
  if (!group) return null;
  const sel = p.defaultSelection;
  const shown = group.options.slice(0, MAX_SWATCHES);
  const row = el('p', {
    class: 'tile-swatches', role: 'img',
    'aria-label': t('col.finishes', { n: group.options.length, group: t(`group.${group.code}`).toLocaleLowerCase() }),
  });
  for (const o of shown) {
    const dot = el('span', { class: `tile-swatch${o.code === sel[group.code] ? ' is-default' : ''}`, 'aria-hidden': 'true' });
    dot.style.setProperty('--swatch', o.attrs.hex);
    row.append(dot);
  }
  if (group.options.length > shown.length) {
    row.append(el('span', { class: 'tile-swatch-more', 'aria-hidden': 'true', text: t('col.moreColors', { n: group.options.length - shown.length }) }));
  }
  return row;
}

export function productCard(catalog, p, { heading = 'h2' } = {}) {
  const sel = p.defaultSelection;
  const config = configText(catalog, p, sel);
  const href = `/configure/${encodeURIComponent(p.code)}`;
  return el('li', { class: 'product-tile', dataset: { code: p.code } },
    el('a', { class: 'tile-media', href, tabindex: '-1', 'aria-hidden': 'true' },
      el('img', {
        src: `/static/img/renders/${p.code}.webp?v=${RENDER_V}`, width: '1600', height: '1000', loading: 'lazy', decoding: 'async',
        alt: t('col.imgAlt', { product: loc(p.name), config }),
      })),
    el('div', { class: 'tile-body' },
      el('p', { class: 'tile-cat', text: t(`cat.${p.category}`) }),
      el(heading, { class: 'tile-name' }, el('a', { href, text: loc(p.name) })),
      el('p', { class: 'tile-summary', text: loc(p.summary) }),
      el('div', { class: 'tile-foot' },
        el('div', { class: 'tile-meta' },
          el('p', { class: 'price-from', text: t(priceKey(p), { amount: money(catalog.fromPrice(p), catalog.currency) }) }),
          swatches(catalog, p)),
        el('a', { class: 'btn btn-primary btn-sm', href, 'aria-label': t('col.configureLabel', { product: loc(p.name) }) },
          el('span', { text: t('col.configure') }),
          arrow()))));
}

export function arrow() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'icon-arrow');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M5 12h14M13 6l6 6-6 6');
  svg.append(path);
  return svg;
}
