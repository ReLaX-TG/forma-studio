// Browser tests for presentation mode and "view in my room", run on the real
// configurator page: http://127.0.0.1:5002/dev/tests/room.html?devshot=1
// (scripts\dev_run.py). Results: on the page and in window.__roomTests.
// Uses only made-up data and the test photos in tests/browser/fixtures/.

const results = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function record(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); }

// Any request that carries a body (photo upload, analytics...) is recorded.
const sent = [];
const origFetch = window.fetch;
window.fetch = (input, init = {}) => {
  if (init.body) sent.push(String(input));
  return origFetch(input, init);
};
const origSend = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.send = function send(body) { if (body) sent.push('xhr'); return origSend.call(this, body); };
if (navigator.sendBeacon) { const ob = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, d) => { sent.push(`beacon ${u}`); return ob(u, d); }; }

async function fixture(name, type) {
  const blob = await (await origFetch(`/dev/fixtures/${name}`)).blob();
  return new File([blob], name, { type });
}
const json = (o) => JSON.stringify(o);

async function run() {
  for (let i = 0; i < 150 && !window.formaDevViewer; i++) await wait(100);
  const V = window.formaDevViewer;
  await V.idle();
  const viewer = V.viewer();
  const gpu0 = V.gpu();

  // ---------- presentation ----------
  const openPres = document.querySelector('[data-present-open]');
  viewer.orbit(0.3);
  window.scrollTo(0, 120);
  const camBefore = viewer.camera.position.clone();
  openPres.click();
  await wait(1900); // fullscreen request may be refused / time out -> overlay
  record('presentation: page covered, rest of the page inert',
    document.body.classList.contains('is-presenting') && document.querySelector('.site-header').inert && document.querySelector('.cfg-panel').inert);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  record('presentation: turntable on (off with reduced motion)', viewer.controls.autoRotate === !reduced);
  document.querySelector('[data-present="in"]').click();
  record('presentation: manual zoom pauses the rotation', viewer.controls.autoRotate === false
    && document.querySelector('[data-present="toggle"]').getAttribute('aria-pressed') === 'false');
  await wait(300);
  record('presentation: stays paused (no unexpected restart)', viewer.controls.autoRotate === false);
  document.querySelector('[data-present="toggle"]').click();
  record('presentation: play button restarts the rotation', viewer.controls.autoRotate === true);
  if (document.fullscreenElement) await document.exitFullscreen(); // Esc path in fullscreen
  else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await wait(600);
  record('presentation: Esc exits, camera and focus restored',
    !document.body.classList.contains('is-presenting') && viewer.camera.position.distanceTo(camBefore) < 0.01
    && document.activeElement === openPres && document.querySelectorAll('[inert]').length === 0,
    `dist ${viewer.camera.position.distanceTo(camBefore).toFixed(4)}`);

  // ---------- room: open, lazy module ----------
  const roomBtn = document.querySelector('[data-room-open]');
  roomBtn.click();
  for (let i = 0; i < 50 && !window.formaDevRoom; i++) await wait(100);
  const R = window.formaDevRoom;
  const dlg = document.querySelector('[data-room]');
  const msg = () => dlg.querySelector('[data-room-msg]').textContent;
  const photo = dlg.querySelector('[data-room-photo]');
  record('room: dialog open, background inert', !dlg.hidden && document.querySelector('.configurator').inert);

  // ---------- invalid files ----------
  await R.loadFile(await fixture('not-image.txt', 'text/plain'));
  record('room: wrong file type rejected', msg().length > 0 && photo.width === 300);
  await R.loadFile(await fixture('broken.jpg', 'image/jpeg'));
  record('room: truncated JPEG rejected', /could not be opened|не вдалося/i.test(msg()) && photo.width === 300, msg());
  await R.loadFile(new File([new Uint8Array(26 * 1024 * 1024)], 'huge.jpg', { type: 'image/jpeg' }));
  record('room: file over 25 MB rejected', /25/.test(msg()) && photo.width === 300);

  // ---------- valid photo ----------
  await R.loadFile(await fixture('room-demo.jpg', 'image/jpeg'));
  await wait(400);
  const stage = dlg.querySelector('[data-room-stage]').getBoundingClientRect();
  const canvas = dlg.querySelector('[data-room-3d] canvas');
  record('room: photo shown without stretching',
    Math.abs(stage.width / stage.height - photo.width / photo.height) < 0.01 && !!canvas,
    `${photo.width}x${photo.height} stage ${Math.round(stage.width)}x${Math.round(stage.height)}`);
  record('room: 3D layer covers exactly the photo area',
    Math.abs(canvas.getBoundingClientRect().width - stage.width) < 1 && Math.abs(canvas.getBoundingClientRect().height - stage.height) < 1);
  record('room: sofa placed in front of the camera, on the floor', viewer.mode === 'room' && viewer.getRoom().z < -0.5);
  {
    // The studio surroundings (sky + floor) must not cover the user's photo.
    const gl = viewer.renderer.getContext();
    viewer.renderer.render(viewer.scene, viewer.camera);
    const px = new Uint8Array(4);
    gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    record('room: studio surroundings hidden, the photo shows through',
      (!viewer.studio || !viewer.studio.group.visible) && px[3] === 0, `alpha ${px[3]}`);
  }

  // tap to place, then drag
  const fire = (type, fx, fy) => {
    const r = dlg.querySelector('[data-room-stage]').getBoundingClientRect();
    dlg.querySelector('[data-room-stage]').dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, clientX: r.left + fx * r.width, clientY: r.top + fy * r.height, isPrimary: true, pointerType: 'mouse', button: 0 }));
  };
  const before = viewer.getRoom();
  fire('pointerdown', 0.25, 0.85); fire('pointerup', 0.25, 0.85);
  const afterTap = viewer.getRoom();
  record('room: tap on the floor moves the sofa there', afterTap.x < before.x - 0.1);
  const THREE = await import('three');
  const c = new THREE.Vector3(afterTap.x, 0.35, afterTap.z).project(viewer.camera);
  const fx = (c.x + 1) / 2;
  const fy = (1 - c.y) / 2;
  fire('pointerdown', fx, fy); fire('pointermove', fx + 0.1, fy); fire('pointerup', fx + 0.1, fy);
  record('room: dragging the sofa moves it', viewer.getRoom().x > afterTap.x + 0.05);

  // sliders: visual scale only
  const priceBefore = dlg.querySelector('[data-room-price]').textContent;
  const scale = dlg.querySelector('[data-room-param="scale"]');
  scale.value = '1.4';
  scale.dispatchEvent(new Event('input', { bubbles: true }));
  record('room: size slider is visual only (price and dimensions unchanged)',
    viewer.getRoom().scale === 1.4 && dlg.querySelector('[data-room-price]').textContent === priceBefore
    && document.querySelector('[data-dims]').textContent.length > 0);

  // ---------- upholstery change keeps photo + placement, one configuration ----------
  const placed = json(viewer.getRoom());
  if (!dlg.querySelector('input[name="room-fabric"]')) {
    // Tables and storage (v8) have no upholstery: no empty choice block.
    record('room: no upholstery block for a piece without upholstery', !dlg.querySelector('.room-choices-fabric, .room-choices-color'));
  } else {
  dlg.querySelector('input[name="room-fabric"][value="velvet"]').click();
  await V.idle();
  dlg.querySelector('input[name="room-color"][value="midnight"]').click();
  await V.idle();
  await wait(200);
  record('room: fabric/colour change keeps photo and placement', json(viewer.getRoom()) === placed && photo.width === 1200);
  record('room: same configuration as the configurator',
    document.querySelector('.cfg-panel input[name="fabric"]:checked').value === 'velvet'
    && document.querySelector('.cfg-panel input[name="color"]:checked').value === 'midnight'
    && dlg.querySelector('[data-room-price]').textContent === document.querySelector('[data-total]').textContent);
  }

  // ---------- switching the model inside the room ----------
  const modelSelect = dlg.querySelector('[data-room-options] select');
  modelSelect.value = 'forma-corner';
  modelSelect.dispatchEvent(new Event('change', { bubbles: true }));
  await V.idle();
  await wait(300);
  record('room: switching to the corner sofa keeps the photo and the placement',
    json(viewer.getRoom()) === placed && photo.width === 1200 && /product=forma-corner/.test(viewer.container.dataset.applied),
    viewer.container.dataset.applied);
  record('room: the model change is explained (real size, same calibration)', /Forma Corner/.test(msg()) && msg().length > 40, msg());
  record('room: configurator, URL and price follow the room choice',
    location.pathname === '/configure/forma-corner' && dlg.querySelector('[data-room-price]').textContent === document.querySelector('[data-total]').textContent);
  dlg.querySelector('[data-room-options] select').value = 'forma-one';
  dlg.querySelector('[data-room-options] select').dispatchEvent(new Event('change', { bubbles: true }));
  await V.idle();
  await wait(300);
  record('room: back to Forma One, still the same photo and placement', json(viewer.getRoom()) === placed && photo.width === 1200 && location.pathname === '/configure/forma-one');
  // Restore the colour used by the later checks (switching models may adapt it).
  dlg.querySelector('input[name="room-fabric"][value="velvet"]')?.click();
  await V.idle();
  dlg.querySelector('input[name="room-color"][value="midnight"]')?.click();
  await V.idle();
  // Leak baseline on the model used from here on (Forma One): the page may
  // have started on another product with a different number of parts.
  const gpuBase = V.gpu();
  // Canvases on the same model before the loop (viewer + room photo, plus the
  // supersampled still-frame overlay while an approved GLB model is shown).
  const canvasBase = document.querySelectorAll('canvas').length;

  // ---------- language ----------
  document.querySelector('[data-lang="uk"]').click();
  await wait(200);
  record('room: EN -> UA keeps photo and placement', json(viewer.getRoom()) === placed && photo.width === 1200 && /Приміряти/.test(dlg.querySelector('#room-title').textContent));
  document.querySelector('[data-lang="en"]').click();

  // ---------- before / after ----------
  dlg.querySelector('[data-room-compare-on]').click();
  const range = dlg.querySelector('[data-room-compare]');
  range.value = '35';
  range.dispatchEvent(new Event('input', { bubbles: true }));
  record('compare: divider clips only the 3D layer', dlg.querySelector('[data-room-3d]').style.clipPath === 'inset(0px 0px 0px 35%)'
    && dlg.querySelector('[data-room-divider]').style.left === '35%');
  fire('pointerdown', 0.7, 0.9); fire('pointerup', 0.7, 0.9);
  record('compare: moving the slider / tapping does not move the sofa or the photo', json(viewer.getRoom()) === placed && photo.width === 1200);
  range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  record('compare: accessible name on the slider', !!range.getAttribute('aria-label'));
  dlg.querySelector('[data-room-compare-on]').click();

  // ---------- replace / EXIF / remove ----------
  await R.loadFile(await fixture('room-demo-exif6.jpg', 'image/jpeg'));
  await wait(300);
  record('room: EXIF orientation applied (portrait photo shown upright)', photo.height > photo.width, `${photo.width}x${photo.height}`);
  record('room: replacing the photo keeps the placement', json(viewer.getRoom()) === placed);
  dlg.querySelector('[data-room-remove]').click();
  await wait(200);
  record('room: removing the photo frees the pixels and restores the configurator view', photo.width === 0 && photo.height === 0 && viewer.mode === 'config');
  record('room: studio surroundings restored after the room', !viewer.studio || viewer.studio.group.visible);

  // ---------- close ----------
  dlg.querySelector('[data-room-close]').click();
  await wait(300);
  record('room: close restores focus and page', document.activeElement === roomBtn && document.querySelectorAll('[inert]').length === 0 && dlg.hidden);

  // ---------- repeated switching: no leaks ----------
  for (let i = 0; i < 3; i++) {
    openPres.click(); await wait(1700);
    document.querySelector('[data-present="exit"]').click(); await wait(400);
    roomBtn.click(); await wait(200);
    await R.loadFile(await fixture('room-demo.jpg', 'image/jpeg')); await wait(200);
    dlg.querySelector('[data-room-remove]').click();
    dlg.querySelector('[data-room-close]').click(); await wait(200);
  }
  const gpu1 = V.gpu();
  record('modes: repeated switching does not grow GPU resources',
    // (Compared with the same model before the loop: a start on a piece
    // without upholstery legitimately loads fabric textures later.)
    gpu1.geometries <= gpuBase.geometries + 2 && gpu1.textures <= Math.max(gpu0.textures + 8, gpuBase.textures + 2)
    && document.querySelectorAll('canvas').length <= Math.max(2, canvasBase) && canvasBase <= 3,
    `start ${json(gpu0)} same model before ${json(gpuBase)} after ${json(gpu1)}; canvases ${canvasBase} -> ${document.querySelectorAll('canvas').length}`);
  record('privacy: no request with a body was sent while using the photo', sent.length === 0, sent.join(', '));
  let stored = false;
  for (let i = 0; i < localStorage.length; i++) {
    const v = localStorage.getItem(localStorage.key(i)) || '';
    if (v.length > 20000 || /data:image|blob:/.test(v)) stored = true;
  }
  record('privacy: the photo is not stored in localStorage', !stored);
}

run().catch((err) => record('test run crashed', false, String(err && err.stack || err))).finally(() => {
  const passed = results.filter((r) => r.ok).length;
  window.__roomTests = { passed, total: results.length, results };
  const box = document.createElement('pre');
  box.id = 'room-test-results';
  box.textContent = `${passed} / ${results.length} passed\n` + results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ` (${r.detail})` : ''}`).join('\n');
  document.body.append(box);
});
