// Client view of the server catalogue. Prices calculated here are only a
// preview: the server recalculates every amount when quoting and ordering.
import { apiFetch } from './api.js';

let pending = null;

export function loadCatalog() {
  if (!pending) {
    pending = apiFetch('/api/catalog').then((data) => new Catalog(data)).catch((err) => {
      pending = null;
      throw err;
    });
  }
  return pending;
}

export class Catalog {
  constructor(data) {
    this.data = data;
    this.currency = data.currency; // e.g. 'USD' - set by the server, never by the UI language
    this.limits = data.limits;
    this.products = new Map(data.products.map((p) => [p.code, p]));
    this.categories = data.categories || [];
    // Products hidden by the administrator: only code + name, so a cart can say
    // which product is no longer available (they cannot be configured or ordered).
    this.unavailable = new Map((data.unavailable || []).map((p) => [p.code, p]));
  }

  unavailableName(code) {
    const p = this.unavailable.get(code);
    return p ? p.name : null;
  }

  list() {
    return [...this.products.values()];
  }

  product(code) {
    return this.products.get(code) || null;
  }

  group(product, groupCode) {
    return product.groups.find((g) => g.code === groupCode) || null;
  }

  option(product, groupCode, code) {
    const g = this.group(product, groupCode);
    return g ? g.options.find((o) => o.code === code) || null : null;
  }

  defaults(product) {
    const sel = {};
    for (const g of product.groups) {
      sel[g.code] = (g.options.find((o) => o.default) || g.options[0]).code;
    }
    return this.repair(product, sel).selection;
  }

  /** Options of a group that are compatible with the rest of the selection. */
  allowedOptions(product, groupCode, selection) {
    const g = this.group(product, groupCode);
    if (!g) return [];
    return g.options.filter((o) => this.isCompatible(product, { ...selection, [groupCode]: o.code }));
  }

  /**
   * Options to show in the configurator. "Leading" groups (e.g. fabric) always
   * show all their options; dependent groups (e.g. colour) show only what is
   * available for the current leading choice.
   */
  selectableOptions(product, groupCode, selection) {
    const g = this.group(product, groupCode);
    if (!g) return [];
    const rules = product.compat.filter((r) => r.to === groupCode);
    if (!rules.length) return g.options;
    return g.options.filter((o) => rules.every((r) => {
      const lead = selection[r.from];
      return lead === undefined || (r.allowed[lead] || []).includes(o.code);
    }));
  }

  isCompatible(product, selection) {
    for (const rule of product.compat) {
      const a = selection[rule.from];
      const b = selection[rule.to];
      if (a === undefined || b === undefined) continue;
      if (!(rule.allowed[a] || []).includes(b)) return false;
    }
    return true;
  }

  /** Strict check used for cart lines restored from storage. */
  validate(productCode, options) {
    const product = this.product(productCode);
    if (!product) return { ok: false, reason: this.unavailable.has(productCode) ? 'product_unavailable' : 'unknown_product' };
    if (!options || typeof options !== 'object') return { ok: false, reason: 'invalid_options' };
    const keys = Object.keys(options).sort().join('|');
    const groups = product.groups.map((g) => g.code).sort().join('|');
    if (keys !== groups) return { ok: false, reason: 'option_groups_mismatch' };
    for (const g of product.groups) {
      if (!this.option(product, g.code, options[g.code])) return { ok: false, reason: 'unknown_option', group: g.code };
    }
    if (!this.isCompatible(product, options)) return { ok: false, reason: 'incompatible_options' };
    return { ok: true, product };
  }

  /**
   * Make a selection valid after one option changed. Later groups that became
   * incompatible fall back to their default (or first allowed) option.
   * Returns { selection, adjusted: [{ group, from, to }] }.
   */
  repair(product, selection, changedGroup = null) {
    const sel = { ...selection };
    const adjusted = [];
    for (const g of product.groups) {
      if (g.code === changedGroup) continue;
      if (!this.isCompatible(product, sel) || !this.option(product, g.code, sel[g.code])) {
        const allowed = this.allowedOptions(product, g.code, sel);
        if (allowed.length && !allowed.some((o) => o.code === sel[g.code])) {
          const next = allowed.find((o) => o.default) || allowed[0];
          adjusted.push({ group: g.code, from: sel[g.code], to: next.code });
          sel[g.code] = next.code;
        }
      }
    }
    return { selection: sel, adjusted };
  }

  estimate(product, selection) {
    const breakdown = [{ kind: 'base', amount: product.basePrice }];
    let unit = product.basePrice;
    for (const g of product.groups) {
      const o = this.option(product, g.code, selection[g.code]);
      const amount = o ? o.surcharge : 0;
      unit += amount;
      breakdown.push({ kind: 'option', group: g.code, code: selection[g.code], amount });
    }
    return { unitPrice: unit, breakdown };
  }

  /** Attributes of the construction (size or chaise option), or of the product itself. */
  constructionAttrs(product, selection) {
    const cg = product.constructionGroup;
    return cg ? this.option(product, cg, selection[cg]).attrs : product.attrs;
  }

  /** Tables, storage, chairs, poufs: products with their own parameter schema. */
  isFurniture(product) {
    return product.family === 'furniture';
  }

  /** Attributes of every selected option, in group order. */
  selectedAttrs(product, selection) {
    return product.groups.map((g) => (this.option(product, g.code, selection[g.code]) || { attrs: {} }).attrs);
  }

  /**
   * Same rules as app/catalog.py furniture_dimensions / furniture_supports
   * (the server stays the authority; this is the preview).
   */
  furnitureDimensions(product, selection) {
    const a = product.attrs;
    const dims = { widthCm: a.width_cm, depthCm: a.depth_cm, heightCm: product.bodyHeightCm };
    let lift = 0;
    for (const o of this.selectedAttrs(product, selection)) {
      if (o.width_cm !== undefined) dims.widthCm = o.width_cm;
      if (o.depth_cm !== undefined) dims.depthCm = o.depth_cm;
      if (o.height_cm !== undefined) dims.heightCm = o.height_cm;
      lift += o.lift_cm || 0;
    }
    dims.heightCm += lift;
    return dims;
  }

  furnitureSupports(product, selection) {
    const spec = { ...(product.attrs.supports || {}) };
    for (const o of this.selectedAttrs(product, selection)) Object.assign(spec, o.supports || {});
    if (spec.wide_over_cm !== undefined && this.furnitureDimensions(product, selection).widthCm >= spec.wide_over_cm) {
      spec.count = spec.wide_count;
    }
    return { style: spec.style || '', kind: spec.kind || 'legs', count: spec.count || 0, heightCm: spec.heightCm || 0 };
  }

  /** Dimensions in whole centimetres (the one stored unit; inches only for display). */
  dimensions(product, selection) {
    if (this.isFurniture(product)) return this.furnitureDimensions(product, selection);
    const src = this.constructionAttrs(product, selection);
    const legs = this.option(product, 'legs', selection.legs).attrs;
    const dims = {
      widthCm: src.width_cm,
      depthCm: src.depth_cm,
      heightCm: product.bodyHeightCm + legs.height_cm,
    };
    if (src.back_depth_cm) dims.backDepthCm = src.back_depth_cm;
    return dims;
  }

  /** Supports from the server: { style, kind, count, heightCm }. */
  legSpec(product, selection) {
    if (this.isFurniture(product)) return this.furnitureSupports(product, selection);
    const cg = product.constructionGroup;
    return product.legSpecs[`${cg ? selection[cg] : '_'}|${selection.legs}`] || null;
  }

  /** Parameters for the 3D viewer. */
  viewerConfig(product, selection) {
    if (this.isFurniture(product)) {
      // Furniture builders (viewer/furniture.js) read the attrs of each
      // selected option by group: { wood: { wood: 'oak' }, stone: {...}, ... }.
      const opts = {};
      for (const g of product.groups) opts[g.code] = { code: selection[g.code], ...this.option(product, g.code, selection[g.code]).attrs };
      const dims = this.furnitureDimensions(product, selection);
      return {
        product: product.code, family: 'furniture', model: product.model, style: product.style,
        widthCm: dims.widthCm, depthCm: dims.depthCm, heightCm: dims.heightCm,
        bodyHeightCm: product.bodyHeightCm, attrs: product.attrs, opts,
        supports: this.furnitureSupports(product, selection),
      };
    }
    const src = this.constructionAttrs(product, selection);
    const fabric = this.option(product, 'fabric', selection.fabric).attrs;
    const color = this.option(product, 'color', selection.color).attrs;
    const legs = this.option(product, 'legs', selection.legs).attrs;
    const spec = this.legSpec(product, selection);
    return {
      product: product.code,
      model: product.model,
      style: product.style,
      seats: src.seats || 1,
      widthCm: src.width_cm,
      depthCm: src.depth_cm,
      backDepthCm: src.back_depth_cm || src.depth_cm,
      chaiseSide: src.side || null,
      bodyHeightCm: product.bodyHeightCm,
      legHeightCm: legs.height_cm,
      fabric: fabric.material,
      colorHex: color.hex,
      legStyle: legs.style,
      legFinish: legs.finish,
      supports: spec ? spec.count : 4,
    };
  }

  /** Cheapest allowed configuration, calculated by the server. */
  fromPrice(product) {
    return product.fromPrice;
  }

  /**
   * Selection for another product that keeps every value still allowed there
   * (fabric, colour, legs, size...) and repairs the rest.
   * Returns { selection, kept: [group], changed: [{ group, from, to }], dropped: [group] }.
   */
  carryOver(fromProduct, fromSelection, toProduct) {
    const sel = this.defaults(toProduct);
    const kept = [];
    for (const g of toProduct.groups) {
      const v = fromSelection[g.code];
      if (v !== undefined && this.option(toProduct, g.code, v)) sel[g.code] = v;
    }
    // Repair in group order without favouring any group, then compare.
    let repaired = sel;
    if (!this.isCompatible(toProduct, sel)) repaired = this.repair(toProduct, sel).selection;
    const changed = [];
    for (const g of toProduct.groups) {
      const before = fromSelection[g.code];
      if (before === undefined) continue;
      if (before === repaired[g.code]) kept.push(g.code);
      else changed.push({ group: g.code, from: before, to: repaired[g.code] });
    }
    const dropped = fromProduct.groups.map((g) => g.code).filter((c) => !toProduct.groups.some((g) => g.code === c));
    return { selection: repaired, kept, changed, dropped };
  }
}
