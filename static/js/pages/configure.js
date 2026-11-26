import { initShell, el } from '../core/shell.js';
import { t, loc, money, moneyWithCode, length, applyTranslations } from '../core/i18n.js';
import { loadCatalog } from '../core/catalog.js';
import * as cart from '../core/cart.js';
import { supportsText, optionText, optionTextOther } from '../core/lines.js';
import { createPresentation } from './presentation.js';

initShell();

const section = document.querySelector('[data-product-code]');
const params = new URLSearchParams(location.search);
const simulate = params.get('simulate');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const SVG_NS = 'http://www.w3.org/2000/svg';

const $ = (sel) => document.querySelector(sel);
const ui = {
  stage: $('[data-stage]'),
  loading: $('[data-viewer-loading]'),
  error: $('[data-viewer-error]'),
  retry: $('[data-viewer-retry]'),
  fallback: $('[data-viewer-fallback]'),
  fallbackImg: $('[data-fallback-img]'),
  fallbackDesc: $('[data-fallback-desc]'),
  busy: $('[data-viewer-busy]'),
  controls: $('[data-viewer-controls]'),
  hint: $('[data-viewer-hint]'),
  form: $('[data-cfg-form]'),
  groups: $('[data-groups]'),
  models: $('[data-models]'),
  title: $('[data-product-title]'),
  dims: $('[data-dims]'),
  breakdown: $('[data-breakdown]'),
  total: $('[data-total]'),
  addLabel: $('[data-add-label]'),
  cancelEdit: $('[data-cancel-edit]'),
  editBadge: $('[data-edit-badge]'),
  message: $('[data-message]'),
  summary: $('[data-product-summary]'),
  buy: $('[data-buy]'),
  viewerActions: $('[data-viewer-actions]'),
  buySummary: $('[data-buy-summary]'),
  buyName: $('[data-buy-name]'),
  catalogError: $('[data-catalog-error]'),
};

const state = {
  catalog: null,
  product: null,
  selection: null,
  editId: params.get('edit'),
  message: null, // { code, params, changes } - translated on every render
  viewer: null,
  viewerMode: 'loading', // loading | ready | error | unsupported
  viewerAttempts: 0,
};

// ---------- messages ----------
function optionName(group, code, product = state.product) {
  const o = state.catalog.option(product, group, code);
  return o ? optionText(o) : code;
}

/** "Colour: Sand → Cream" for each automatic change. */
function changeText(c, fromProduct) {
  return t('cfg.changeItem', {
    group: t(`group.${c.group}`),
    from: optionName(c.group, c.from, fromProduct || state.product),
    to: optionName(c.group, c.to),
  });
}

function renderMessage() {
  const m = state.message;
  ui.message.replaceChildren();
  ui.message.className = 'form-message' + (m && m.tone ? ` is-${m.tone}` : '');
  if (!m) return;
  const p = { ...(m.params || {}) };
  if (m.code === 'cfg.modelSwitched') p.product = loc(state.product.name);
  ui.message.append(t(m.code, p));
  if (m.changes && m.changes.length) {
    ui.message.append(' ', m.changes.map((c) => changeText(c, m.fromProduct)).join('; '), '.');
  }
  if (m.link) {
    ui.message.append(' ', el('a', { href: m.link.href, text: t(m.link.label) }));
  }
}

function setMessage(m) {
  state.message = m;
  renderMessage();
}

// ---------- URL state (stable link per product, keeps the choice across reloads) ----------
function productUrl(code) {
  return `/configure/${encodeURIComponent(code)}`;
}

function selectionFromUrl(product) {
  const sel = {};
  for (const g of product.groups) {
    const v = params.get(g.code);
    if (v) sel[g.code] = v;
  }
  return Object.keys(sel).length === product.groups.length ? sel : null;
}

function urlFor(product, selection) {
  const q = new URLSearchParams();
  if (state.editId) q.set('edit', state.editId);
  for (const g of product.groups) q.set(g.code, selection[g.code]);
  if (simulate) q.set('simulate', simulate);
  if (params.get('view')) q.set('view', params.get('view'));
  if (params.has('devshot')) q.set('devshot', '1');
  // ?model=procedural: previous procedural models instead of the approved GLB (viewer/glb-models.js)
  if (params.get('model') === 'procedural') q.set('model', 'procedural');
  // ?look=v11: the previous site look for the procedural models (viewer/sofa3d.js DEFAULT_LOOK)
  if (params.get('look') === 'v11') q.set('look', 'v11');
  return `${productUrl(product.code)}?${q}`;
}

function writeUrl() {
  history.replaceState({ product: state.product.code }, '', urlFor(state.product, state.selection));
}

// ---------- model switcher ----------
function renderModels() {
  const { catalog, product } = state;
  const value = document.querySelector('[data-model-value]');
  if (value) value.textContent = loc(product.name);
  // Chips for the models of the same category; every other model is one
  // choice away in a list grouped by category (18 chips would bury the panel).
  const siblings = catalog.list().filter((p) => p.category === product.category);
  const others = el('select', { class: 'model-select', id: 'cfg-model-other', 'aria-label': t('cfg.otherModels') },
    el('option', { value: '', text: t('cfg.otherModels') }),
    catalog.categories.filter((c) => c !== product.category).map((c) => el('optgroup', { label: t(`cat.${c}`) },
      catalog.list().filter((p) => p.category === c).map((p) => el('option', { value: p.code, text: loc(p.name) })))));
  others.addEventListener('change', () => {
    if (others.value) switchProduct(others.value, { push: true });
  });
  ui.models.replaceChildren(...siblings.map((p) => {
    const a = el('a', {
      class: 'model-chip', href: productUrl(p.code),
      'aria-current': p.code === product.code ? 'page' : null,
      text: loc(p.name),
    });
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc. keep working
      e.preventDefault();
      switchProduct(p.code, { push: true });
    });
    return a;
  }), others);
}

/**
 * Show another product in place (no page reload, so the room photo, the
 * camera framing logic and the cart stay). Compatible choices are kept,
 * the rest is changed and explained.
 */
function switchProduct(code, { push = false, focus = true, urlSelection = null } = {}) {
  const { catalog } = state;
  const next = catalog.product(code);
  if (!next || next === state.product) return;
  const from = state.product;
  let result = catalog.carryOver(from, state.selection, next);
  // Back / forward: the history entry's own options win when they are valid.
  if (urlSelection && catalog.validate(next.code, urlSelection).ok) {
    result = { selection: urlSelection, changed: [] };
  }
  state.product = next;
  state.selection = result.selection;
  const url = urlFor(next, state.selection);
  if (push) history.pushState({ product: next.code }, '', url);
  else history.replaceState({ product: next.code }, '', url);
  setMessage({
    code: 'cfg.modelSwitched', tone: 'info',
    changes: result.changed, fromProduct: from,
  });
  renderProduct();
  // v12: a different product starts from its own default view (the user's
  // angle and zoom of the previous piece are not carried over; within one
  // product - e.g. 2-seat -> 3-seat - they still are).
  if (state.viewer) state.viewer.userMoved = false;
  updateViewer();
  room?.configChanged({ productChanged: true });
  if (focus) (ui.models.querySelector('[aria-current="page"]') || ui.models.querySelector('select'))?.focus();
}

window.addEventListener('popstate', () => {
  if (!state.catalog) return;
  const code = decodeURIComponent(location.pathname.split('/').pop());
  const product = state.catalog.product(code);
  if (!product || code === state.product.code) return;
  const q = new URLSearchParams(location.search);
  const sel = {};
  for (const g of product.groups) if (q.get(g.code)) sel[g.code] = q.get(g.code);
  switchProduct(code, { push: false, focus: false, urlSelection: sel });
});

// ---------- option groups ----------
function chaiseDiagram(side) {
  // Plan view as seen from the front: back at the top, the viewer at the bottom.
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 48');
  svg.setAttribute('class', 'chaise-diagram');
  svg.setAttribute('aria-hidden', 'true');
  const right = side === 'right';
  const rect = (x, y, w, h, cls) => {
    const r = document.createElementNS(SVG_NS, 'rect');
    Object.entries({ x, y, width: w, height: h, rx: 2, class: cls }).forEach(([k, v]) => r.setAttribute(k, v));
    svg.append(r);
  };
  rect(4, 4, 56, 14, 'cd-body');
  rect(right ? 40 : 4, 4, 20, 30, 'cd-chaise');
  const eye = document.createElementNS(SVG_NS, 'path');
  eye.setAttribute('d', 'M26 44 L32 38 L38 44');
  eye.setAttribute('class', 'cd-you');
  svg.append(eye);
  return svg;
}

/** Finish sample for wood / stone / metal / lacquer options (furniture). */
function finishSwatch(o, group) {
  const a = o.attrs;
  let cls = null;
  if (a.wood) cls = `swatch-wood swatch-wood-${a.wood}`;
  else if (a.stone) cls = `swatch-stone swatch-stone-${a.stone}`;
  else if (a.metal) cls = `swatch-metal swatch-metal-${a.metal}`;
  else if (a.paint) cls = 'swatch-paint';
  else if (group === 'fronts') {
    // "Same as body": show the chosen body finish.
    const body = state.catalog.option(state.product, 'carcass', state.selection.carcass);
    return body ? finishSwatch(body, 'carcass') : null;
  }
  if (!cls) return null;
  const sw = el('span', { class: `swatch swatch-finish ${cls}`, 'aria-hidden': 'true' });
  if (a.hex) sw.style.setProperty('--swatch', a.hex);
  return sw;
}

/** One short line under a size-like option: "31.5 in wide · 31.5 in deep". */
function furnitureMeta(o) {
  const a = o.attrs;
  // Sizes named in the chosen unit show the other unit too ("80 cm").
  if (a.label) return optionTextOther(o);
  if (a.width_cm !== undefined && a.depth_cm !== undefined && a.height_cm !== undefined) {
    return t('dim.wdh', { w: length(a.width_cm), d: length(a.depth_cm), h: length(a.height_cm) });
  }
  if (a.width_cm !== undefined && a.depth_cm !== undefined) return t('cfg.sizeDims', { w: length(a.width_cm), d: length(a.depth_cm) });
  if (a.width_cm !== undefined) return t('cfg.widthOnly', { w: length(a.width_cm) });
  if (a.height_cm !== undefined) return t('cfg.legHeight', { h: length(a.height_cm) });
  if (a.lift_cm !== undefined) return t('cfg.liftHeight', { h: length(a.lift_cm) });
  return null;
}

function renderGroups() {
  const focused = document.activeElement;
  const focusKey = focused && focused.name && ui.groups.contains(focused) ? `${focused.name}=${focused.value}` : null;
  ui.groups.replaceChildren();
  const { catalog, product, selection } = state;
  const furniture = catalog.isFurniture(product);

  // Steps: 1 = model (the switcher above), then the product's own groups in
  // the catalogue order (size or chaise side, fabric, colour, legs).
  product.groups.forEach((g, gi) => {
    const allowed = catalog.selectableOptions(product, g.code, selection);
    const fs = el('fieldset', { class: `cfg-group cfg-group-${g.code}` });
    const current = catalog.option(product, g.code, selection[g.code]);
    fs.append(el('legend', { class: 'cfg-block-title' },
      el('span', { class: 'cfg-legend-main' },
        el('span', { class: 'cfg-step', 'aria-hidden': 'true', text: String(gi + 2) }),
        el('span', { text: t(`group.${g.code}`) })),
      el('span', { class: 'legend-value', text: current ? optionText(current) : '' })));
    const list = el('div', { class: `choice-list choice-${g.code}` });
    for (const o of allowed) {
      const id = `opt-${g.code}-${o.code}`;
      const input = el('input', {
        type: 'radio', name: g.code, value: o.code, id,
        checked: selection[g.code] === o.code,
        class: 'visually-hidden choice-input',
      });
      input.addEventListener('change', () => onSelect(g.code, o.code));
      const surcharge = o.surcharge > 0 ? t('price.plus', { amount: money(o.surcharge, catalog.currency) }) : t('price.included');
      let label;
      if (g.code === 'color') {
        const sw = el('span', { class: `swatch swatch-${catalog.option(product, 'fabric', selection.fabric)?.attrs.material}`, 'aria-hidden': 'true' });
        sw.style.setProperty('--swatch', o.attrs.hex); // CSSOM, allowed by the CSP
        label = el('label', { for: id, class: 'choice choice-swatch' },
          sw,
          el('span', { class: 'choice-name', text: loc(o.name) }),
          el('span', { class: 'choice-check', 'aria-hidden': 'true' }));
      } else {
        const desc = loc(o.description);
        let nameEl = el('span', { class: 'choice-name', text: optionText(o) });
        if (g.code === 'fabric') {
          // Texture thumbnail in the colour this material would actually get.
          const sw = el('span', { class: `swatch swatch-${o.attrs.material}`, 'aria-hidden': 'true' });
          const resulting = catalog.repair(product, { ...selection, fabric: o.code }, 'fabric').selection.color;
          const c = catalog.option(product, 'color', resulting);
          sw.style.setProperty('--swatch', c ? c.attrs.hex : '#ccc');
          nameEl = el('span', { class: 'choice-head-name' }, sw, nameEl);
        } else if (g.code === 'legs') {
          const sw = el('span', { class: `leg-icon leg-${o.attrs.style} finish-${o.attrs.finish}`, 'aria-hidden': 'true' });
          nameEl = el('span', { class: 'choice-head-name' }, sw, nameEl);
        } else if (g.code === 'chaise') {
          nameEl = el('span', { class: 'choice-head-name' }, chaiseDiagram(o.attrs.side), nameEl);
        } else if (furniture && finishSwatch(o, g.code)) {
          nameEl = el('span', { class: 'choice-head-name' }, finishSwatch(o, g.code), nameEl);
        }
        let extra = null;
        if (furniture) extra = furnitureMeta(o);
        else if (g.code === 'size') extra = t('cfg.sizeDims', { w: length(o.attrs.width_cm), d: length(o.attrs.depth_cm) });
        if (g.code === 'legs') extra = t('cfg.legHeight', { h: length(o.attrs.height_cm) });
        if (g.code === 'chaise') extra = t('cfg.sizeDims', { w: length(o.attrs.width_cm), d: length(o.attrs.depth_cm) });
        // Tiles keep name, price and one short line (size / height); the
        // long description of the *selected* option is shown under the list.
        label = el('label', { for: id, class: 'choice choice-card' },
          el('span', { class: 'choice-head' },
            nameEl,
            el('span', { class: 'choice-price', text: surcharge })),
          desc ? el('span', { class: 'choice-desc', text: desc }) : null,
          extra ? el('span', { class: 'choice-meta', text: extra }) : null,
          el('span', { class: 'choice-check', 'aria-hidden': 'true' }));
      }
      list.append(el('div', { class: 'choice-item' }, input, label));
    }
    if ((furniture ? g.code !== 'color' : ['fabric', 'legs', 'size'].includes(g.code)) && current && loc(current.description)) {
      list.append(el('p', { class: 'choice-note choice-selected-desc', text: loc(current.description) }));
    }
    if (g.code === 'color') {
      list.append(el('p', { class: 'fine-print choice-note', text: t('cfg.colorsFor', { fabric: optionName('fabric', selection.fabric), n: allowed.length }) }));
    }
    if (g.code === 'chaise') {
      list.append(el('p', { class: 'fine-print choice-note', text: t('cfg.chaiseRule') }));
    }
    if (furniture && g.code !== 'color' && allowed.length < g.options.length) {
      // e.g. "2 of 3 handle options fit Black metal legs."
      const rule = product.compat.find((r) => r.to === g.code);
      if (rule) {
        list.append(el('p', { class: 'fine-print choice-note', text: t('cfg.optionsFor', {
          n: allowed.length, total: g.options.length, group: t(`group.${g.code}`).toLocaleLowerCase(), choice: optionName(rule.from, selection[rule.from]),
        }) }));
      }
    }
    if (!furniture && g.code === 'legs' && allowed.length < g.options.length) {
      const cg = product.constructionGroup;
      list.append(el('p', { class: 'fine-print choice-note', text: t('cfg.legsFor', { construction: optionName(cg, selection[cg]), n: allowed.length }) }));
    }
    fs.append(list);
    ui.groups.append(fs);
  });
  if (focusKey) {
    const [name, value] = focusKey.split('=');
    const again = ui.groups.querySelector(`input[name="${CSS.escape(name)}"][value="${CSS.escape(value)}"]`);
    if (again) again.focus();
  }
}

function onSelect(group, code) {
  const { catalog, product } = state;
  const result = catalog.repair(product, { ...state.selection, [group]: code }, group);
  state.selection = result.selection;
  if (result.adjusted.length) {
    setMessage({ code: 'cfg.adjusted', params: { choice: optionName(group, code) }, changes: result.adjusted, tone: 'info' });
  } else if (state.message) {
    setMessage(null);
  }
  writeUrl();
  renderGroups();
  renderSummary();
  updateViewer();
  room?.configChanged(); // room mode shows the same, updated configuration
}

// ---------- summary ----------
function buyLine() {
  const { product, selection } = state;
  if (state.catalog.isFurniture(product)) {
    const parts = [];
    for (const g of product.groups) {
      if (g.code === 'color') continue;
      parts.push(g.code === 'fabric' ? `${optionName('fabric', selection.fabric)}, ${optionName('color', selection.color)}` : optionName(g.code, selection[g.code]));
    }
    return parts.join(' · ');
  }
  const cg = product.constructionGroup;
  const params = {
    fabric: optionName('fabric', selection.fabric),
    color: optionName('color', selection.color),
    legs: optionName('legs', selection.legs),
  };
  // Armchair / ottoman: no construction choice, so nothing to repeat there.
  if (!cg) return t('cfg.buyLineSimple', params);
  return t('cfg.buyLine', { construction: optionName(cg, selection[cg]), ...params });
}

function renderSummary() {
  const { catalog, product, selection } = state;
  const dims = catalog.dimensions(product, selection);
  const rows = [
    el('div', {}, el('dt', { text: t('dim.width') }), el('dd', { text: length(dims.widthCm) })),
    el('div', {}, el('dt', { text: dims.backDepthCm ? t('dim.depthChaise') : t('dim.depth') }), el('dd', { text: length(dims.depthCm) })),
  ];
  if (dims.backDepthCm) rows.push(el('div', {}, el('dt', { text: t('dim.depthBack') }), el('dd', { text: length(dims.backDepthCm) })));
  rows.push(el('div', {}, el('dt', { text: t('dim.height') }), el('dd', { text: length(dims.heightCm) })));
  if (product.attrs.seat_height_cm) {
    rows.push(el('div', {}, el('dt', { text: t('dim.seatHeight') }), el('dd', { text: length(product.attrs.seat_height_cm) })));
  }
  if (product.attrs.pieces) {
    // Set of tables: each piece's own size.
    rows.push(el('div', { class: 'dims-wide' }, el('dt', { text: t('dim.pieces') }), el('dd', {
      text: product.attrs.pieces.map((p) => t('dim.roundPiece', { d: length(p.diameter_cm), h: length(p.height_cm) })).join(' + '),
    })));
  }
  rows.push(el('div', { class: 'dims-wide' }, el('dt', { text: t('dim.supports') }), el('dd', { text: supportsText(catalog.legSpec(product, selection)) })));
  ui.dims.replaceChildren(...rows);
  const est = catalog.estimate(product, selection);
  const bRows = [el('div', { class: 'breakdown-row' },
    el('dt', { text: t('price.base', { product: loc(product.name) }) }),
    el('dd', { text: money(est.breakdown[0].amount, catalog.currency) }))];
  for (const b of est.breakdown.slice(1)) {
    bRows.push(el('div', { class: 'breakdown-row' },
      el('dt', {}, el('span', { class: 'muted', text: `${t(`group.${b.group}`)}: ` }), optionName(b.group, b.code)),
      el('dd', { text: b.amount > 0 ? `+ ${money(b.amount, catalog.currency)}` : money(0, catalog.currency) })));
  }
  ui.breakdown.replaceChildren(...bRows);
  // Purchase summary (one element for desktop and phone) - same state as above.
  ui.total.textContent = moneyWithCode(est.unitPrice, catalog.currency);
  ui.buyName.textContent = loc(product.name);
  // A chair is priced per chair, the nesting tables as one set: say so.
  const unit = product.attrs.price_unit === 'chair' ? t('cfg.pricePerChair') : product.attrs.set_pieces ? t('cfg.priceForSet') : '';
  ui.buySummary.textContent = unit ? `${buyLine()} · ${unit}` : buyLine();
  if (state.viewerMode === 'unsupported') renderFallbackText();
}

function renderFallbackText() {
  const { selection, product } = state;
  const dims = state.catalog.dimensions(product, selection);
  ui.fallbackDesc.textContent = t('viewer.fallbackDesc', {
    product: loc(product.name),
    config: buyLine(),
    w: length(dims.widthCm), d: length(dims.depthCm), h: length(dims.heightCm),
  });
  ui.fallbackImg.alt = t('viewer.fallbackAlt', { product: loc(product.name) });
}

function renderEditMode() {
  const editing = !!state.editId;
  ui.editBadge.hidden = !editing;
  ui.cancelEdit.hidden = !editing;
  ui.addLabel.dataset.i18n = editing ? 'cfg.updateItem' : 'cfg.addToCart';
  ui.addLabel.textContent = t(ui.addLabel.dataset.i18n);
}

function renderProduct() {
  const { product } = state;
  section.dataset.productCode = product.code;
  ui.title.textContent = loc(product.name);
  ui.summary.textContent = loc(product.summary);
  document.title = t('meta.title.configureProduct', { product: loc(product.name) });
  ui.fallbackImg.src = `/static/img/renders/${product.code}.webp`;
  renderModels();
  renderGroups();
  renderSummary();
  renderMessage();
}

// ---------- 3D viewer ----------
function viewerConfig() {
  return state.catalog.viewerConfig(state.product, state.selection);
}

function setViewerMode(mode) {
  state.viewerMode = mode;
  ui.loading.hidden = mode !== 'loading';
  ui.error.hidden = mode !== 'error';
  ui.fallback.hidden = mode !== 'unsupported';
  ui.controls.hidden = mode !== 'ready';
  ui.hint.hidden = mode !== 'ready';
  // Presentation and "view in my room" need a working 3D view.
  ui.viewerActions.hidden = mode !== 'ready';
  if (mode !== 'ready' && presentation?.isActive()) presentation.exit();
  ui.stage.hidden = mode === 'unsupported';
  if (mode === 'unsupported') renderFallbackText();
}

function viewerFailed(reason) {
  console.warn('3D viewer problem:', reason);
  room?.viewerLost(); // the photo and the cart are kept
  if (reason === 'context_lost' && state.viewer) {
    state.viewer.dispose();
    state.viewer = null;
  }
  setViewerMode('error');
}

async function startViewer() {
  state.viewerAttempts += 1;
  setViewerMode('loading');
  try {
    if (simulate === 'viewer-error' && state.viewerAttempts === 1) throw new Error('simulated load error');
    const mod = await import('../viewer/sofa3d.js');
    if (simulate === 'no-webgl' || !mod.isWebGLAvailable()) {
      setViewerMode('unsupported');
      return;
    }
    if (!state.viewer) {
      state.viewer = new mod.SofaViewer(ui.stage, {
        reducedMotion,
        onBusy: (busy) => { ui.busy.hidden = !busy || state.viewerMode !== 'ready'; },
        onError: viewerFailed,
      });
    }
    await state.viewer.apply(viewerConfig());
    setViewerMode('ready');
    // Test switch: ?view=x,y,z,tx,ty,tz places the camera exactly (metres).
    const view = (params.get('view') || '').split(',').map(Number);
    if (view.length === 6 && view.every(Number.isFinite)) {
      state.viewer.setView(view.slice(0, 3), view.slice(3));
    }
    if (params.has('devshot')) installDevHooks();
  } catch (err) {
    viewerFailed(err && err.message);
  }
}

function installDevHooks() {
  // Dev tooling only (?devshot=1): lets a local script save comparable frames.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = (name, target, dataUrl) => fetch('/dev/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, target, dataUrl }) }).then((r) => r.status);
  const applySel = async (sel) => {
    if (sel.product && sel.product !== state.product.code) switchProduct(sel.product, { focus: false });
    for (const [g, c] of Object.entries(sel)) if (g !== 'product') onSelect(g, c);
    await wait(200);
    await window.formaDevViewer.idle();
  };
  window.formaDevViewer = {
    snapshot: (...a) => state.viewer.snapshot(...a),
    setView: (p, tg) => state.viewer.setView(p, tg),
    select: (group, code) => onSelect(group, code),
    product: (code) => switchProduct(code, { focus: false }),
    state: () => ({ product: state.product.code, selection: { ...state.selection } }),
    // Save neutral fabric swatches (same detail maps as the 3D material).
    async makeSwatches() {
      const { fabricDetailCanvas, FABRIC_SOURCES } = await import('../viewer/textures.js');
      const out = [];
      for (const kind of Object.keys(FABRIC_SOURCES)) {
        const src = await fabricDetailCanvas(kind, 1024);
        const realW = 0.06; // 6 cm of fabric across the swatch
        const crop = Math.round(src.width * (realW / FABRIC_SOURCES[kind].tileM[0]));
        const c = document.createElement('canvas');
        c.width = c.height = 160;
        const ctx = c.getContext('2d');
        ctx.drawImage(src, 0, 0, crop, crop, 0, 0, 160, 160);
        // Detail map averages 0.5 (= colour unchanged). Map it around 0.9 so
        // "multiply" keeps the swatch colour while the texture stays visible.
        const img = ctx.getImageData(0, 0, 160, 160);
        for (let i = 0; i < img.data.length; i += 4) {
          const m = img.data[i] / 127.5; // 1.0 = average
          const v = Math.round(Math.min(1, Math.max(0.3, 0.9 + (m - 1) * 0.65)) * 255);
          img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        }
        ctx.putImageData(img, 0, 0);
        out.push(`${kind}:${await post(kind, 'swatches', c.toDataURL('image/jpeg', 0.9))}`);
      }
      return out;
    },
    // Finish samples for the option tiles: the same wood scans and stone
    // textures as the 3D materials (about 12 cm of the surface across).
    async makeFinishSwatches() {
      const { loadWoodSet, WOOD_SOURCES } = await import('../viewer/textures.js');
      const { stoneCanvases, STONE_TILE_M } = await import('../viewer/finishes.js');
      const out = [];
      const save = async (name, src, tileM) => {
        const c = document.createElement('canvas');
        c.width = 240;
        c.height = 180;
        const crop = Math.round(src.width * (0.12 / tileM));
        c.getContext('2d').drawImage(src, src.width * 0.2, src.height * 0.3, crop, crop * 0.75, 0, 0, 240, 180);
        out.push(`${name}:${await post(name, 'swatches', c.toDataURL('image/jpeg', 0.88))}`);
      };
      for (const kind of ['oak', 'walnut-natural', 'dark']) {
        const set = await loadWoodSet(kind, 1024);
        await save(`wood-${kind}`, set.color.image, WOOD_SOURCES[kind].tileM[0]);
      }
      for (const kind of ['travertine', 'marble', 'dark-stone']) {
        await save(`stone-${kind}`, stoneCanvases(kind, 1024).color, STONE_TILE_M[kind]);
      }
      return out;
    },
    measureFurniture: () => import('../viewer/furniture.js').then((m) => m.measureFurniture(state.viewer)),
    viewer: () => state.viewer,
    // Geometry check only: one matte grey material, no textures / bump maps,
    // decorative welts hidden. Re-run after every rebuild; reload to undo.
    async diag() {
      const THREE = await import('three');
      const grey = new THREE.MeshStandardMaterial({ color: 0x9c9c9c, roughness: 1, metalness: 0 });
      const v = state.viewer;
      for (const g of [v.body, v.legs]) {
        g.traverse((o) => {
          if (!o.isMesh) return;
          o.material = grey;
          if (o.userData.formaPart === 'welt') o.visible = false;
        });
      }
      return 'grey';
    },
    // Measure the Forma One cushion joints (metres, world space).
    measure: () => {
      const code = state.product.code;
      if (code === 'forma-slim') return import('../viewer/forma-slim.js').then((m) => m.measureFormaSlim(state.viewer));
      if (code === 'forma-lounge') return import('../viewer/forma-lounge.js').then((m) => m.measureFormaLounge(state.viewer));
      if (code === 'forma-armchair') return import('../viewer/forma-armchair.js').then((m) => m.measureFormaArmchair(state.viewer));
      if (code === 'forma-corner') return import('../viewer/forma-corner.js').then((m) => m.measureFormaCorner(state.viewer));
      return import('../viewer/forma-one.js').then((m) => m.measureFormaOne(state.viewer));
    },
    gpu: () => ({ ...state.viewer.renderer.info.memory, programs: state.viewer.renderer.info.programs?.length }),
    // Render the *default* view of the current model for a given aspect.
    async shootHome(name, sel, size, { target = 'screenshots', background = '#efe6d9', type = 'image/png' } = {}) {
      await applySel(sel);
      const v = state.viewer;
      v.camera.aspect = size[0] / size[1];
      v.camera.updateProjectionMatrix();
      const home = v.homeView(v.layout);
      v.setView(home.position.toArray(), home.target.toArray());
      await wait(200);
      return post(name, target, v.snapshot(size[0], size[1], { background, type }));
    },
    idle: () => new Promise((r) => { const tick = () => (ui.busy.hidden ? r() : setTimeout(tick, 50)); tick(); }),
    // Select options, place the camera, render 1200x800 and save via /dev/snapshot.
    async shoot(name, sel, view, { target = 'screenshots', size = [1200, 800], background = '#efe6d9', type = 'image/png' } = {}) {
      await applySel(sel);
      await wait(300);
      state.viewer.setView(view.slice(0, 3), view.slice(3));
      await wait(200);
      return post(name, target, state.viewer.snapshot(size[0], size[1], { background, type }));
    },
  };
}

function updateViewer() {
  if (!state.viewer || state.viewerMode === 'unsupported') return;
  // apply() keeps only the latest call: a slow, superseded model or texture
  // never replaces the newest choice.
  state.viewer.apply(viewerConfig())
    .then((applied) => { if (applied && state.viewerMode === 'loading') setViewerMode('ready'); })
    .catch((err) => viewerFailed(err && err.message));
}

ui.retry.addEventListener('click', () => startViewer());

// ---------- view in my room (module loaded on first use) ----------
let room = null;
const roomBtn = document.querySelector('[data-room-open]');
roomBtn.addEventListener('click', async () => {
  if (!room) {
    const { createRoom } = await import('../room/room.js');
    room = createRoom({
      dialog: document.querySelector('[data-room]'),
      openBtn: roomBtn,
      api: {
        getViewer: () => (state.viewerMode === 'ready' ? state.viewer : null),
        snapshot: () => ({ catalog: state.catalog, product: state.product, selection: state.selection }),
        select: (group, code) => onSelect(group, code), // the one configuration
        selectProduct: (code) => switchProduct(code, { push: true, focus: false }),
        priceText: () => ui.total.textContent,
        configText: () => `${loc(state.product.name)} · ${ui.buySummary.textContent}`,
        // Automatic changes of the last choice, so the room dialog can explain them too.
        changesText: () => {
          const m = state.message;
          if (!m || !m.changes || !m.changes.length) return '';
          return `${t('cfg.changed')} ${m.changes.map((c) => changeText(c, m.fromProduct)).join('; ')}.`;
        },
      },
    });
    if (params.has('devshot')) window.formaDevRoom = room;
  }
  room.open();
});

// ---------- presentation mode ----------
const presentation = createPresentation({
  viewerEl: document.querySelector('[data-viewer]'),
  openBtn: document.querySelector('[data-present-open]'),
  getViewer: () => (state.viewerMode === 'ready' ? state.viewer : null),
  reducedMotion,
  caption: () => (state.product
    ? `${loc(state.product.name)} · ${ui.buySummary.textContent}`
    : ''),
});
ui.controls.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (!btn || !state.viewer) return;
  const step = Math.PI / 8;
  switch (btn.dataset.view) {
    case 'left': state.viewer.orbit(-step); break;
    case 'right': state.viewer.orbit(step); break;
    case 'in': state.viewer.zoom(0.85); break;
    case 'out': state.viewer.zoom(1 / 0.85); break;
    case 'reset': state.viewer.resetView(); break;
    default: break;
  }
});

// ---------- add / update ----------
ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const { catalog, product, selection } = state;
  const check = catalog.validate(product.code, selection);
  if (!check.ok) {
    setMessage({ code: 'cfg.invalid', tone: 'error' });
    return;
  }
  const unitPrice = catalog.estimate(product, selection).unitPrice;
  if (state.editId) {
    const res = cart.replaceLine(state.editId, product.code, selection, unitPrice, catalog.currency);
    if (res.status === 'missing') {
      state.editId = null;
      renderEditMode();
      writeUrl();
      setMessage({ code: 'cfg.editMissing', tone: 'error' });
      return;
    }
    location.href = `/cart?updated=${encodeURIComponent(res.id)}&result=${res.status}`;
    return;
  }
  const res = cart.addLine(product.code, selection, 1, unitPrice, catalog.currency);
  const line = res.id ? cart.getLine(res.id) : null;
  const codes = { added: 'cfg.added', merged: 'cfg.merged', capped: 'cfg.capped', too_many_lines: 'cfg.tooManyLines' };
  setMessage({
    code: codes[res.status],
    params: { n: line ? line.quantity : 0, max: cart.MAX_QTY },
    tone: res.status === 'too_many_lines' ? 'error' : 'success',
    link: res.id ? { href: '/cart', label: 'cfg.viewCart' } : null,
  });
});

// ---------- start ----------
async function start() {
  ui.catalogError.hidden = true;
  try {
    state.catalog = await loadCatalog();
  } catch {
    ui.catalogError.hidden = false;
    setViewerMode('error');
    ui.error.hidden = true;
    ui.loading.hidden = true;
    return;
  }
  const { catalog } = state;
  // The product comes from the page URL (/configure/<code>) - never a fallback to another one.
  state.product = catalog.product(section.dataset.productCode);
  if (!state.product) {
    ui.catalogError.hidden = false;
    return;
  }
  const product = state.product;
  let selection = null;
  if (state.editId) {
    const line = cart.getLine(state.editId);
    if (!line) {
      state.editId = null;
      state.message = { code: 'cfg.editMissing', tone: 'error' };
    } else if (line.product !== product.code) {
      // An edit link for another product: open that product instead.
      location.replace(`${productUrl(line.product)}?edit=${encodeURIComponent(line.id)}`);
      return;
    } else if (!catalog.validate(line.product, line.options).ok) {
      state.message = { code: 'cfg.editInvalid', tone: 'error' };
    } else {
      selection = line.options;
    }
  }
  const fromUrl = selectionFromUrl(product);
  if (fromUrl && catalog.validate(product.code, fromUrl).ok && (!state.editId || selection)) {
    selection = fromUrl; // URL wins after a reload while editing too
  }
  state.selection = selection || catalog.defaults(product);

  ui.form.hidden = false;
  renderEditMode();
  renderProduct();
  writeUrl();
  startViewer();
}

$('[data-catalog-retry]').addEventListener('click', () => start());

document.addEventListener('langchange', () => {
  if (!state.product) return;
  renderEditMode();
  renderProduct();
  applyTranslations(ui.form);
});

document.addEventListener('unitschange', () => {
  if (!state.product) return;
  renderGroups();
  renderSummary();
});

// ---------- purchase bar on phones ----------
// On narrow screens the summary is a fixed bottom bar. Its real height is
// published as --buy-h so the page reserves that space (nothing is hidden
// behind it, and focused elements scroll clear of it).
function syncBuyBar() {
  const fixed = getComputedStyle(ui.buy).position === 'fixed';
  if (fixed && !ui.buy.closest('[hidden]')) {
    document.documentElement.style.setProperty('--buy-h', `${Math.ceil(ui.buy.getBoundingClientRect().height) + 8}px`);
  } else {
    document.documentElement.style.removeProperty('--buy-h');
  }
}
new ResizeObserver(syncBuyBar).observe(ui.buy);
window.addEventListener('resize', syncBuyBar);
if (window.visualViewport) {
  // Hide the bar while an on-screen keyboard takes up the bottom of the screen.
  window.visualViewport.addEventListener('resize', () => {
    ui.buy.classList.toggle('is-keyboard', window.innerHeight - window.visualViewport.height > 150);
  });
}

start();
