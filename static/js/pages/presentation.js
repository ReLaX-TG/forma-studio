// Presentation mode for the configurator: the same 3D viewer (same scene, same
// configuration) shown on the whole screen with a slow turntable rotation.
//
// Uses the Fullscreen API when the browser allows it; otherwise (refused, or
// not supported e.g. on iPhone) the viewer is laid over the whole page.
// Everything else on the page is made `inert`, so hidden controls cannot get
// keyboard focus. On exit the camera, scroll position and focus come back.
import { t } from '../core/i18n.js';

export function createPresentation({ viewerEl, openBtn, getViewer, caption, reducedMotion }) {
  const bar = viewerEl.querySelector('[data-present-bar]');
  const captionEl = viewerEl.querySelector('[data-present-caption]');
  const toggleBtn = bar.querySelector('[data-present="toggle"]');
  const toggleLabel = bar.querySelector('[data-present-toggle-label]');
  let active = false;
  let mode = null; // 'fullscreen' | 'overlay'
  let rotating = false;
  let saved = null;
  let inerted = [];
  let stopListening = null;

  const outsideNodes = () => {
    // Everything that is not the viewer or one of its ancestors.
    const keep = new Set();
    for (let n = viewerEl; n && n !== document.body; n = n.parentElement) keep.add(n);
    const nodes = [];
    for (let n = viewerEl; n && n !== document.body; n = n.parentElement) {
      for (const sib of n.parentElement ? n.parentElement.children : []) {
        if (!keep.has(sib) && sib.tagName !== 'SCRIPT') nodes.push(sib);
      }
    }
    return nodes;
  };

  function renderToggle() {
    toggleBtn.setAttribute('aria-pressed', String(rotating));
    toggleBtn.classList.toggle('is-playing', rotating);
    const label = rotating ? t('present.pause') : t('present.play');
    toggleLabel.textContent = label;
    toggleBtn.title = label;
  }

  function renderCaption() {
    captionEl.textContent = caption();
  }

  function setRotating(on) {
    rotating = on;
    getViewer()?.setAutoRotate(on);
    renderToggle();
  }

  async function enter() {
    const viewer = getViewer();
    if (active || !viewer) return;
    active = true;
    saved = { camera: viewer.getCameraState(), x: window.scrollX, y: window.scrollY };
    inerted = outsideNodes().filter((n) => !n.inert);
    for (const n of inerted) n.inert = true;
    document.body.classList.add('is-presenting');
    viewerEl.classList.add('is-presenting');
    bar.hidden = false;
    captionEl.hidden = false;
    renderCaption();
    mode = 'overlay';
    viewerEl.dataset.presentMode = mode;
    if (viewerEl.requestFullscreen && document.fullscreenEnabled) {
      try {
        // Some embedded browsers never settle the request: give up after 1.5 s
        // and keep the overlay (the page is already fully covered).
        const ok = await Promise.race([
          viewerEl.requestFullscreen({ navigationUI: 'hide' }).then(() => true),
          new Promise((r) => setTimeout(() => r(false), 1500)),
        ]);
        if (ok && document.fullscreenElement === viewerEl) mode = 'fullscreen';
      } catch {
        mode = 'overlay'; // refused (e.g. no user gesture, policy): overlay instead
      }
    }
    if (!active) return; // exited while waiting for the browser
    viewerEl.dataset.presentMode = mode;
    viewer.setPresenting?.(true);
    viewer.showHome(); // full sofa framed for the new, larger aspect
    // Manual control pauses the turntable and it stays paused.
    stopListening = viewer.onInteraction(() => { if (rotating) setRotating(false); });
    setRotating(!reducedMotion);
    toggleBtn.focus({ preventScroll: true });
  }

  async function exit() {
    if (!active) return;
    active = false;
    const viewer = getViewer();
    stopListening?.();
    stopListening = null;
    viewer?.setAutoRotate(false);
    viewer?.setPresenting?.(false);
    rotating = false;
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { /* already gone */ }
    }
    document.body.classList.remove('is-presenting');
    viewerEl.classList.remove('is-presenting');
    delete viewerEl.dataset.presentMode;
    bar.hidden = true;
    captionEl.hidden = true;
    for (const n of inerted) n.inert = false;
    inerted = [];
    // Let the layout settle (resize observer) before restoring the camera.
    // (Timer fallback: animation frames do not run in a background tab.)
    await new Promise((r) => {
      const timer = setTimeout(r, 120);
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); r(); }));
    });
    if (viewer && saved) viewer.setCameraState(saved.camera);
    if (saved) window.scrollTo(saved.x, saved.y);
    saved = null;
    openBtn.focus({ preventScroll: true });
  }

  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-present]');
    const viewer = getViewer();
    if (!btn || !viewer) return;
    switch (btn.dataset.present) {
      case 'toggle': setRotating(!rotating); break;
      case 'left': viewer.orbit(-Math.PI / 8); break;
      case 'right': viewer.orbit(Math.PI / 8); break;
      case 'in': viewer.zoom(0.85); break;
      case 'out': viewer.zoom(1 / 0.85); break;
      case 'reset': viewer.resetView(); break;
      case 'exit': exit(); break;
      default: break;
    }
  });

  openBtn.addEventListener('click', () => enter());
  document.addEventListener('keydown', (e) => {
    if (active && e.key === 'Escape' && mode === 'overlay') {
      e.preventDefault();
      exit();
    }
  });
  // Esc / browser UI leaves real fullscreen: leave presentation too.
  document.addEventListener('fullscreenchange', () => {
    if (!active) return;
    if (document.fullscreenElement === viewerEl) {
      mode = 'fullscreen'; // granted (possibly after the 1.5 s fallback)
      viewerEl.dataset.presentMode = mode;
    } else if (mode === 'fullscreen') {
      exit();
    }
  });
  document.addEventListener('langchange', () => {
    renderToggle();
    if (active) renderCaption();
  });
  renderToggle();

  return {
    isActive: () => active,
    exit,
    refreshCaption: () => { if (active) renderCaption(); },
  };
}
