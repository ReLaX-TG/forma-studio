// Shared rendering of a configured line (cart and checkout).
import { el } from './shell.js';
import { t, loc, length, lengthOther } from './i18n.js';

export function optionLabel(catalog, product, group, code) {
  const o = product ? catalog.option(product, group, code) : null;
  return o ? optionText(o) : code;
}

/**
 * Name of an option for display. Size options of the furniture (attrs.label)
 * are written from their stored centimetres in the chosen unit, so the US
 * version reads "Ø 31.5 in" and the centimetre view "Ø 80 cm".
 */
export function optionText(o) {
  const a = o.attrs || {};
  switch (a.label) {
    case 'd': return `Ø ${length(a.width_cm)}`;
    case 'w': return length(a.width_cm);
    case 'h': return length(a.height_cm);
    case 'wd': return t('dim.wdShort', { w: length(a.width_cm), d: length(a.depth_cm) });
    default: return loc(o.name);
  }
}

/** The same size in the other unit, for the option tile ("80 cm" under "31.5 in"). */
export function optionTextOther(o) {
  const a = o.attrs || {};
  switch (a.label) {
    case 'd': return `Ø ${lengthOther(a.width_cm)}`;
    case 'w': return lengthOther(a.width_cm);
    case 'h': return lengthOther(a.height_cm);
    case 'wd': return t('dim.wdShort', { w: lengthOther(a.width_cm), d: lengthOther(a.depth_cm) });
    default: return null;
  }
}

/** Text for the supports of a configuration, e.g. "6 legs, 12 cm". */
export function supportsText(spec) {
  if (!spec) return '';
  // Furniture supports (tables, storage, chairs, poufs).
  if (['pedestal', 'bases', 'nest', 'glides', 'hiddenFeet', 'base'].includes(spec.kind)) {
    return t(`supports.${spec.kind}`, { n: spec.count, h: length(spec.heightCm) });
  }
  if (spec.kind === 'plinth') return t('supports.plinth', { h: length(spec.heightCm) });
  if (spec.kind === 'frames') {
    return spec.count > 2 ? t('supports.framesGlide', { h: length(spec.heightCm) }) : t('supports.frames', { h: length(spec.heightCm) });
  }
  return t('supports.legs', { n: spec.count, h: length(spec.heightCm) });
}

/** Definition list: construction, upholstery & colour, legs, dimensions. */
export function configDetails(catalog, productCode, options) {
  const product = catalog.product(productCode);
  const name = (g) => optionLabel(catalog, product, g, options[g]);
  const rows = [];
  const hidden = !product && catalog.unavailable ? catalog.unavailable.get(productCode) : null;
  if (hidden && hidden.groups) {
    // Hidden by the shop: its own groups, with the option names the server sent.
    for (const g of hidden.groups) {
      if (options[g.code] === undefined) continue;
      const o = g.options[options[g.code]];
      rows.push([t(`group.${g.code}`), o ? loc(o) : options[g.code]]);
    }
    return el('dl', { class: 'line-details' },
      rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
  }
  if (product && catalog.isFurniture(product)) {
    // Own parameter schema: one row per group, in the catalogue order
    // (upholstery and colour stay together, as for the sofas).
    for (const g of product.groups) {
      if (g.code === 'color') continue;
      if (g.code === 'fabric') rows.push([t('cart.fabricColor'), `${name('fabric')}, ${name('color')}`]);
      else rows.push([t(`group.${g.code}`), name(g.code)]);
    }
    if (catalog.validate(productCode, options).ok) {
      const d = catalog.dimensions(product, options);
      rows.push([t('cfg.dimensions'), t('dim.wdh', { w: length(d.widthCm), d: length(d.depthCm), h: length(d.heightCm) })]);
    }
    return el('dl', { class: 'line-details' },
      rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
  }
  const cg = product ? product.constructionGroup : (options.size ? 'size' : options.chaise ? 'chaise' : null);
  if (cg && options[cg] !== undefined) rows.push([t(`group.${cg}`), name(cg)]);
  rows.push([t('cart.fabricColor'), `${name('fabric')}, ${name('color')}`]);
  rows.push([t('group.legs'), name('legs')]);
  if (product && catalog.validate(productCode, options).ok) {
    const d = catalog.dimensions(product, options);
    rows.push([t('cfg.dimensions'), t('dim.wdh', { w: length(d.widthCm), d: length(d.depthCm), h: length(d.heightCm) })]);
  }
  return el('dl', { class: 'line-details' },
    rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))));
}

export function productName(catalog, productCode) {
  const p = catalog.product(productCode);
  if (p) return loc(p.name);
  const hidden = catalog.unavailableName ? catalog.unavailableName(productCode) : null;
  return hidden ? loc(hidden) : productCode;
}

/** Why a stored line cannot be ordered (from Catalog.validate). */
export function unavailableText(catalog, line, check) {
  const product = catalog.product(line.product);
  if (check.reason === 'unknown_product') return t('cart.unavailableProduct');
  if (check.reason === 'product_unavailable') return t('cart.productHidden');
  if (check.reason === 'unknown_option' && product) {
    // The option may still exist on other products: show its name, not its code.
    const code = line.options[check.group];
    let value = code;
    for (const p of catalog.list()) {
      const o = catalog.option(p, check.group, code);
      if (o) { value = loc(o.name); break; }
    }
    return t('cart.unavailableOption', { group: t(`group.${check.group}`).toLocaleLowerCase(), value });
  }
  if (check.reason === 'incompatible_options') return t('cart.unavailableCombo');
  return t('cart.unavailable');
}
