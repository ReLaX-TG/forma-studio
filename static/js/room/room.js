// "View in my room": manual, local-only placement of the configured sofa over
// a photo of the user's room.
//
// Privacy: the photo is decoded and drawn into a <canvas> in this page only.
// It is never sent to the server or anywhere else, never written to
// localStorage and never added to the order. Removing it frees the pixels.
//
// One configuration: fabric/colour changes go through the configurator's own
// select function (same state, same price, same 3D viewer instance).
import { t, loc } from '../core/i18n.js';
import { el } from '../core/shell.js';

const MAX_BYTES = 25 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PERCENT = new Set(['scale', 'brightness', 'shadow']);

/** A complete JPEG ends with the EOI marker (FF D9), possibly followed by a little trailing data. */
async function hasJpegEnd(file) {
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65536)).arrayBuffer());
  for (let i = tail.length - 2; i >= 0; i--) {
    if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
  }
  return false;
}

export function createRoom({ dialog, openBtn, api }) {
  const $ = (s) => dialog.querySelector(s);
  const ui = {
    close: $('[data-room-close]'),
    empty: $('[data-room-empty]'),
    wrap: $('[data-room-stage-wrap]'),
    stage: $('[data-room-stage]'),
    photo: $('[data-room-photo]'),
    three: $('[data-room-3d]'),
    divider: $('[data-room-divider]'),
    tags: dialog.querySelectorAll('[data-room-tags]'),
    help: $('[data-room-help]'),
    msg: $('[data-room-msg]'),
    options: $('[data-room-options]'),
    price: $('[data-room-price]'),
    config: $('[data-room-config]'),
    controls: $('[data-room-controls]'),
    compareGroup: $('[data-room-compare-group]'),
    compareOn: $('[data-room-compare-on]'),
    compare: $('[data-room-compare]'),
    photoActions: $('[data-room-photo-actions]'),
    remove: $('[data-room-remove]'),
    reset: $('[data-room-reset]'),
    files: dialog.querySelectorAll('[data-room-file]'),
    params: dialog.querySelectorAll('[data-room-param]'),
  };
  const state = {
    open: false,
    photo: null, // { width, height } - pixels live only in the canvas
    attached: false, // the 3D viewer is inside the stage
    message: null, // { code, tone }
    drag: null,
    compare: false,
    comparePos: 50,
    inerted: [],
  };

  // ---------- messages ----------
  function messageText(m) {
    if (!m) return '';
    const parts = [];
    if (m.code) parts.push(t(m.code, m.params ? m.params() : {}));
    if (m.extra) parts.push(m.extra());
    return parts.filter(Boolean).join(' ');
  }

  function setMessage(m) {
    state.message = m;
    ui.msg.textContent = messageText(m);
    ui.msg.className = `room-msg${m ? ` is-${m.tone || 'info'}` : ''}`;
  }

  // ---------- open / close ----------
  function outsideNodes() {
    return [...document.body.children].filter((n) => !n.contains(dialog) && n.tagName !== 'SCRIPT');
  }

  function open() {
    if (state.open) return;
    state.open = true;
    state.inerted = outsideNodes().filter((n) => !n.inert);
    // The dialog lives inside <main>; make main's other content inert too.
    const main = dialog.parentElement;
    for (const sib of main.children) if (sib !== dialog && !sib.inert) state.inerted.push(sib);
    for (const n of state.inerted) n.inert = true;
    document.body.classList.add('room-open');
    dialog.hidden = false;
    renderAll();
    if (state.photo) attachViewer();
    (state.photo ? ui.stage : dialog.querySelector('[data-room-file]')).focus({ preventScroll: true });
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    detachViewer();
    dialog.hidden = true;
    document.body.classList.remove('room-open');
    for (const n of state.inerted) n.inert = false;
    state.inerted = [];
    openBtn.focus({ preventScroll: true });
  }

  // ---------- viewer ----------
  function attachViewer() {
    const viewer = api.getViewer();
    if (!viewer) {
      setMessage({ code: 'room.err.viewer', tone: 'error' });
      return false;
    }
    if (!state.attached) {
      viewer.enterRoom(ui.three);
      state.attached = true;
      if (state.savedRoom) viewer.setRoom(state.savedRoom);
      else placeDefault();
    }
    syncSliders();
    return true;
  }

  function detachViewer() {
    const viewer = api.getViewer();
    if (state.attached && viewer) {
      state.savedRoom = viewer.getRoom(); // keep placement for the next opening
      viewer.exitRoom();
    }
    state.attached = false;
  }

  /** Called when the 3D view is lost (e.g. graphics context): keep the photo and the cart. */
  function viewerLost() {
    state.attached = false;
    if (state.open) setMessage({ code: 'room.err.viewerLost', tone: 'error' });
  }

  function placeDefault() {
    const viewer = api.getViewer();
    if (!viewer) return;
    viewer.setRoom({ yawDeg: -25, scale: 1, pitchDeg: 12, fovDeg: 50, brightness: 1, shadow: 1 });
    const p = viewer.roomFloorPoint(0, -0.35) || { x: 0, z: -4 };
    viewer.setRoom({ x: p.x, z: p.z });
    syncSliders();
  }

  // ---------- photo ----------
  async function decode(file) {
    if (window.createImageBitmap) {
      try {
        // Applies the EXIF orientation of phone photos.
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch { /* fall back to <img> */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url); // the object URL is not needed after decoding
    }
  }

  async function loadFile(file) {
    if (!file) return;
    if (!TYPES.has(file.type)) { setMessage({ code: 'room.err.type', tone: 'error' }); return; }
    if (file.size > MAX_BYTES) { setMessage({ code: 'room.err.size', tone: 'error' }); return; }
    setMessage({ code: 'room.loading', tone: 'info' });
    if (file.type === 'image/jpeg' && !(await hasJpegEnd(file))) {
      // Browsers happily show the top part of a truncated JPEG: refuse it.
      setMessage({ code: 'room.err.decode', tone: 'error' });
      return;
    }
    let image;
    try {
      image = await decode(file);
    } catch {
      setMessage({ code: 'room.err.decode', tone: 'error' });
      return;
    }
    const w0 = image.width || image.naturalWidth;
    const h0 = image.height || image.naturalHeight;
    if (!w0 || !h0) { setMessage({ code: 'room.err.decode', tone: 'error' }); image.close?.(); return; }
    // Limit resolution: enough for the screen, light on phone memory.
    const small = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
    const maxSide = small ? 1600 : 2400;
    const k = Math.min(1, maxSide / Math.max(w0, h0), Math.sqrt((small ? 2.5e6 : 5e6) / (w0 * h0)));
    const w = Math.max(1, Math.round(w0 * k));
    const h = Math.max(1, Math.round(h0 * k));
    ui.photo.width = w;
    ui.photo.height = h;
    const ctx = ui.photo.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, w, h);
    image.close?.();
    const firstPhoto = !state.photo;
    state.photo = { width: w, height: h };
    setMessage(null);
    renderAll();
    fitStage();
    if (attachViewer() && firstPhoto && !state.savedRoom) placeDefault();
    ui.stage.focus({ preventScroll: true });
  }

  function removePhoto() {
    detachViewer();
    state.savedRoom = null;
    // Free the pixels: a 0x0 canvas releases its backing store.
    ui.photo.width = 0;
    ui.photo.height = 0;
    state.photo = null;
    setCompare(false);
    setMessage({ code: 'room.removed', tone: 'info' });
    renderAll();
    dialog.querySelector('[data-room-file]').focus({ preventScroll: true });
  }

  /** Size the stage to the photo's aspect ratio inside the free space: no stretching, no hidden cropping. */
  function fitStage() {
    if (!state.photo) return;
    const availW = ui.wrap.clientWidth;
    // Phones (portrait): the stage takes its own height from the photo, up to
    // 60% of the screen; elsewhere it fills the free area of the dialog.
    const stacked = window.matchMedia('(max-width: 900px) and (min-height: 521px)').matches;
    const availH = Math.max(160, stacked ? window.innerHeight * 0.6 : ui.wrap.clientHeight);
    const k = Math.min(availW / state.photo.width, availH / state.photo.height);
    ui.stage.style.width = `${Math.floor(state.photo.width * k)}px`;
    ui.stage.style.height = `${Math.floor(state.photo.height * k)}px`;
  }
  new ResizeObserver(() => fitStage()).observe(ui.wrap);

  // ---------- pointer placement ----------
  function ndc(e) {
    const r = ui.stage.getBoundingClientRect(); // exactly the photo area
    return {
      x: ((e.clientX - r.left) / r.width) * 2 - 1,
      y: -(((e.clientY - r.top) / r.height) * 2 - 1),
    };
  }

  ui.stage.addEventListener('pointerdown', (e) => {
    const viewer = api.getViewer();
    if (!state.photo || !state.attached || !viewer || state.compare) return;
    if (e.target.closest('[data-room-divider]')) return;
    const p = ndc(e);
    const floor = viewer.roomFloorPoint(p.x, p.y);
    if (!floor) { setMessage({ code: 'room.err.horizon', tone: 'info' }); return; }
    const r = viewer.getRoom();
    if (viewer.roomHitsSofa(p.x, p.y)) {
      state.drag = { id: e.pointerId, dx: r.x - floor.x, dz: r.z - floor.z };
    } else {
      viewer.setRoom({ x: floor.x, z: floor.z }); // tap = place here
      state.drag = { id: e.pointerId, dx: 0, dz: 0 };
    }
    // Capture is a convenience (drag continues outside the stage); a pointer
    // that is already gone must not abort the placement.
    try { ui.stage.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
    setMessage(null);
    e.preventDefault();
  });
  ui.stage.addEventListener('pointermove', (e) => {
    const viewer = api.getViewer();
    if (!state.drag || state.drag.id !== e.pointerId || !viewer) return;
    const p = ndc(e);
    const floor = viewer.roomFloorPoint(p.x, p.y);
    if (floor) viewer.setRoom({ x: floor.x + state.drag.dx, z: floor.z + state.drag.dz });
  });
  const endDrag = (e) => { if (state.drag && state.drag.id === e.pointerId) state.drag = null; };
  ui.stage.addEventListener('pointerup', endDrag);
  ui.stage.addEventListener('pointercancel', endDrag);

  ui.stage.addEventListener('keydown', (e) => {
    const viewer = api.getViewer();
    if (!state.photo || !state.attached || !viewer) return;
    const r = viewer.getRoom();
    const step = e.shiftKey ? 0.25 : 0.05;
    const changes = {
      ArrowLeft: { x: r.x - step }, ArrowRight: { x: r.x + step },
      ArrowUp: { z: r.z - step }, ArrowDown: { z: r.z + step },
      q: { yawDeg: r.yawDeg - 5 }, Q: { yawDeg: r.yawDeg - 5 }, e: { yawDeg: r.yawDeg + 5 }, E: { yawDeg: r.yawDeg + 5 },
      '+': { scale: Math.min(2.5, r.scale * 1.05) }, '=': { scale: Math.min(2.5, r.scale * 1.05) },
      '-': { scale: Math.max(0.3, r.scale / 1.05) },
    }[e.key];
    if (!changes) return;
    e.preventDefault();
    if (changes.yawDeg !== undefined) changes.yawDeg = ((changes.yawDeg + 540) % 360) - 180;
    viewer.setRoom(changes);
    syncSliders();
  });

  // ---------- sliders ----------
  function formatParam(name, v) {
    if (PERCENT.has(name)) return `${Math.round(v * 100)}%`;
    return `${Math.round(v)}°`;
  }

  function syncSliders() {
    const viewer = api.getViewer();
    const r = viewer && state.attached ? viewer.getRoom() : null;
    for (const input of ui.params) {
      const name = input.dataset.roomParam;
      if (r) input.value = String(r[name]);
      const out = dialog.querySelector(`[data-out="${name}"]`);
      out.textContent = r ? formatParam(name, r[name]) : '';
    }
  }

  for (const input of ui.params) {
    input.addEventListener('input', () => {
      const viewer = api.getViewer();
      if (!viewer || !state.attached) return;
      viewer.setRoom({ [input.dataset.roomParam]: Number(input.value) });
      dialog.querySelector(`[data-out="${input.dataset.roomParam}"]`).textContent = formatParam(input.dataset.roomParam, Number(input.value));
    });
  }
  ui.reset.addEventListener('click', () => { placeDefault(); setMessage({ code: 'room.resetDone', tone: 'info' }); });

  // ---------- before / after ----------
  // "Before" (left) shows only the photo; "after" (right) the same photo with
  // the sofa. Only a CSS clip of the 3D layer changes: no re-render, no reload.
  function setCompare(on) {
    state.compare = on && !!state.photo;
    ui.compareOn.checked = state.compare;
    ui.compare.disabled = !state.compare;
    ui.divider.hidden = !state.compare;
    ui.tags.forEach((tag) => { tag.hidden = !state.compare; });
    applyCompare();
  }

  function applyCompare() {
    const pos = state.comparePos;
    ui.three.style.clipPath = state.compare ? `inset(0 0 0 ${pos}%)` : '';
    ui.divider.style.left = `${pos}%`;
    ui.compare.value = String(pos);
    ui.compare.setAttribute('aria-valuetext', `${t('room.before')} ${pos}% · ${t('room.after')} ${100 - pos}%`);
  }

  ui.compareOn.addEventListener('change', () => setCompare(ui.compareOn.checked));
  ui.compare.addEventListener('input', () => {
    state.comparePos = Number(ui.compare.value);
    applyCompare();
  });
  // Drag the divider directly (mouse / touch); the range input is the keyboard path.
  ui.divider.addEventListener('pointerdown', (e) => {
    ui.divider.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = ui.stage.getBoundingClientRect();
      state.comparePos = Math.round(Math.min(100, Math.max(0, ((ev.clientX - r.left) / r.width) * 100)));
      applyCompare();
    };
    move(e);
    const up = () => {
      ui.divider.removeEventListener('pointermove', move);
      ui.divider.removeEventListener('pointerup', up);
      ui.divider.removeEventListener('pointercancel', up);
    };
    ui.divider.addEventListener('pointermove', move);
    ui.divider.addEventListener('pointerup', up);
    ui.divider.addEventListener('pointercancel', up);
    e.preventDefault();
  });

  // ---------- upholstery (same configuration as the configurator) ----------
  function renderOptions() {
    const { catalog, product, selection } = api.snapshot();
    if (!product) return;
    // Pieces without upholstery (tables, storage) offer the model choice only.
    const title = document.getElementById('room-fabric-title');
    if (title) {
      title.dataset.i18n = catalog.group(product, 'fabric') ? 'room.upholstery' : 'room.model';
      title.textContent = t(title.dataset.i18n);
    }
    const groups = [];
    // Model: switching keeps the photo and the placement (same viewer, same place).
    const select = el('select', { id: 'room-model', class: 'room-select' },
      catalog.list().map((p) => el('option', { value: p.code, selected: p.code === product.code, text: loc(p.name) })));
    select.addEventListener('change', () => api.selectProduct(select.value));
    groups.push(el('div', { class: 'room-model' },
      el('label', { for: 'room-model', class: 'room-choices-title', text: t('room.model') }), select));
    for (const groupCode of ['fabric', 'color']) {
      // Tables and storage have no upholstery: no empty choice block.
      if (!catalog.group(product, groupCode)) continue;
      const options = catalog.selectableOptions(product, groupCode, selection);
      const fs = el('fieldset', { class: `room-choices room-choices-${groupCode}` },
        el('legend', { class: 'room-choices-title', text: t(`group.${groupCode}`) }));
      for (const o of options) {
        const id = `room-${groupCode}-${o.code}`;
        const input = el('input', { type: 'radio', name: `room-${groupCode}`, id, value: o.code, class: 'visually-hidden choice-input', checked: selection[groupCode] === o.code });
        input.addEventListener('change', () => api.select(groupCode, o.code));
        const fabricCode = groupCode === 'fabric' ? o.attrs.material : selection.fabric;
        const colorOpt = groupCode === 'color' ? o : catalog.option(product, 'color', selection.color);
        const sw = el('span', { class: `swatch swatch-${fabricCode}`, 'aria-hidden': 'true' });
        sw.style.setProperty('--swatch', colorOpt ? colorOpt.attrs.hex : '#ccc');
        fs.append(el('div', { class: 'choice-item' }, input,
          el('label', { for: id, class: 'room-chip' }, sw, el('span', { text: loc(o.name) }))));
      }
      groups.push(fs);
    }
    // Keep keyboard focus on the same radio after re-rendering.
    const focused = document.activeElement;
    const focusKey = focused && ui.options.contains(focused) ? focused.id : null;
    ui.options.replaceChildren(...groups);
    if (focusKey) document.getElementById(focusKey)?.focus();
    ui.price.textContent = api.priceText();
    ui.config.textContent = api.configText();
  }

  function renderAll() {
    const hasPhoto = !!state.photo;
    ui.empty.hidden = hasPhoto;
    ui.wrap.hidden = !hasPhoto;
    ui.help.hidden = !hasPhoto;
    ui.photoActions.hidden = !hasPhoto;
    ui.controls.disabled = !hasPhoto;
    ui.compareGroup.disabled = !hasPhoto;
    if (state.message) ui.msg.textContent = messageText(state.message);
    renderOptions();
    syncSliders();
    applyCompare();
  }

  // ---------- wiring ----------
  for (const input of ui.files) {
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      input.value = ''; // allow choosing the same file again
      loadFile(file);
    });
  }
  ui.remove.addEventListener('click', removePhoto);
  ui.close.addEventListener('click', close);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  document.addEventListener('langchange', () => { if (state.open) renderAll(); });

  return {
    open,
    close,
    isOpen: () => state.open,
    configChanged: ({ productChanged = false } = {}) => {
      if (!state.open) return;
      renderOptions();
      if (productChanged) {
        // The new piece is shown at its own real size in the same place; the
        // "size on photo" calibration is kept and that is said explicitly.
        setMessage({
          code: 'room.modelChanged', tone: 'info',
          params: () => ({ product: loc(api.snapshot().product.name) }),
          extra: () => api.changesText(),
        });
      } else if (api.changesText()) {
        setMessage({ tone: 'info', extra: () => api.changesText() });
      }
    },
    viewerLost,
    // Test hook: same code path as the file input.
    loadFile,
  };
}
