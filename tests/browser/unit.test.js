// Browser unit tests for client-side logic that Python cannot exercise.
// Open http://127.0.0.1:5001/dev/tests/unit.html with scripts\dev_run.py running.
import * as cart from '/static/js/core/cart.js';
import * as i18n from '/static/js/core/i18n.js';

const KEYS = ['forma.cart.v1', 'forma.cart.v2', 'forma.lang', 'forma.units'];
const backup = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err && err.message });
  }
}
function eq(actual, expected, msg = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e}, got ${a}`);
}
function ok(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}
const NBSP = /[  ]/g;
const plain = (s) => s.replace(NBSP, ' ');

const V1_CART = {
  version: 1,
  lines: [
    { id: 'old-1', product: 'forma-one', options: { size: 'two-seat', fabric: 'linen', color: 'sand', legs: 'light-oak' }, quantity: 2, unitPrice: 349000 },
    { id: 'old-2', product: 'forma-one', options: { size: 'three-seat', fabric: 'velvet', color: 'midnight', legs: 'black-metal' }, quantity: 1, unitPrice: 502000 },
  ],
};

try {
  test('migrateV1 keeps configurations but drops old PLN amounts', () => {
    const v2 = cart.migrateV1(structuredClone(V1_CART));
    eq(v2.version, 2);
    eq(v2.notice, 'currency_migrated');
    eq(v2.lines.map((l) => [l.id, l.quantity, l.options.fabric]), [['old-1', 2, 'linen'], ['old-2', 1, 'velvet']]);
    eq(v2.lines.map((l) => [l.unitPrice, l.currency]), [[null, null], [null, null]]);
    ok(!JSON.stringify(v2).includes('349000'), 'old PLN amount must not survive');
  });

  test('migrateV1 rejects malformed data', () => {
    let threw = false;
    try { cart.migrateV1({ version: 1, lines: 'x' }); } catch { threw = true; }
    ok(threw, 'expected an error');
  });

  test('old v1 cart in localStorage is upgraded on load with a notice', () => {
    localStorage.removeItem('forma.cart.v2');
    localStorage.setItem('forma.cart.v1', JSON.stringify(V1_CART));
    cart.initCart();
    const lines = cart.getLines();
    eq(lines.length, 2);
    eq(lines.every((l) => l.unitPrice === null && l.currency === null), true, 'prices unknown after migration');
    eq(cart.getNotice(), 'currency_migrated');
    eq(localStorage.getItem('forma.cart.v1'), null, 'legacy key removed');
    const stored = JSON.parse(localStorage.getItem('forma.cart.v2'));
    eq(stored.version, 2);
    ok(!localStorage.getItem('forma.cart.v2').includes('349000'), 'no PLN amount stored as USD');
    cart.dismissNotice();
    eq(cart.getNotice(), null);
  });

  test('new prices are stored with their currency; same config merges', () => {
    cart.clearCart();
    const opts = { size: 'two-seat', fabric: 'linen', color: 'sand', legs: 'light-oak' };
    eq(cart.addLine('forma-one', opts, 1, 129900, 'USD').status, 'added');
    eq(cart.addLine('forma-one', { ...opts }, 2, 129900, 'USD').status, 'merged');
    const [line] = cart.getLines();
    eq([line.quantity, line.unitPrice, line.currency], [3, 129900, 'USD']);
    cart.clearCart();
  });

  test('corrupted v2 cart is discarded without crashing', () => {
    localStorage.setItem('forma.cart.v2', '{not json');
    cart.initCart();
    eq(cart.getLines(), []);
    eq(cart.getLoadProblem(), 'corrupted');
  });

  test('USD formatting: en-US with symbol, uk-UA with code', () => {
    i18n.setLang('en');
    eq(i18n.money(129900, 'USD'), '$1,299.00');
    eq(i18n.moneyWithCode(204900, 'USD'), '$2,049.00 USD');
    eq(i18n.money(5, 'USD'), '$0.05');
    i18n.setLang('uk');
    eq(plain(i18n.money(129900, 'USD')), '1 299,00 USD');
    eq(plain(i18n.moneyWithCode(129900, 'USD')), '1 299,00 USD');
  });

  test('switching EN <-> UA never changes the currency or the amount', () => {
    const amounts = [129900, 914500, 1];
    i18n.setLang('en');
    const en = amounts.map((a) => i18n.money(a, 'USD').replace(/[^\d]/g, ''));
    i18n.setLang('uk');
    const uk = amounts.map((a) => plain(i18n.money(a, 'USD')).replace(/[^\d]/g, ''));
    eq(uk, en, 'digits must match');
    ok(amounts.every((a) => plain(i18n.money(a, 'USD')).includes('USD')), 'UA shows USD');
    i18n.setLang('en');
    ok(amounts.every((a) => i18n.money(a, 'USD').startsWith('$')), 'EN shows $');
  });

  test('money() refuses floats and missing currency', () => {
    for (const bad of [[12.5, 'USD'], [100, undefined], [NaN, 'USD']]) {
      let threw = false;
      try { i18n.money(...bad); } catch { threw = true; }
      ok(threw, `expected error for ${JSON.stringify(bad)}`);
    }
  });

  test('cart key: same options on different products never merge', () => {
    cart.clearCart();
    const o = { fabric: 'leather', color: 'cognac', legs: 'light-oak' };
    eq(cart.addLine('forma-armchair', o, 1, 114900, 'USD').status, 'added');
    eq(cart.addLine('forma-ottoman', { ...o }, 1, 69900, 'USD').status, 'added');
    eq(cart.addLine('forma-armchair', { ...o }, 1, 114900, 'USD').status, 'merged');
    const corner = { chaise: 'right', fabric: 'linen', color: 'ivory', legs: 'walnut-cone' };
    eq(cart.addLine('forma-corner', corner, 1, 257900, 'USD').status, 'added');
    eq(cart.addLine('forma-corner', { ...corner, chaise: 'left' }, 1, 257900, 'USD').status, 'added', 'left and right chaise are different items');
    const sofa = { size: 'two-seat', fabric: 'linen', color: 'sand', legs: 'light-oak' };
    eq(cart.addLine('forma-one', sofa, 1, 129900, 'USD').status, 'added');
    eq(cart.addLine('forma-slim', { ...sofa }, 1, 109900, 'USD').status, 'added', 'same options, other model');
    eq(cart.getLines().map((l) => [l.product, l.quantity]), [
      ['forma-armchair', 2], ['forma-ottoman', 1], ['forma-corner', 1], ['forma-corner', 1], ['forma-one', 1], ['forma-slim', 1]]);
    cart.clearCart();
  });

  test('editing a line updates that line (also to another product) or merges with its twin', () => {
    cart.clearCart();
    const a = cart.addLine('forma-ottoman', { fabric: 'linen', color: 'sand', legs: 'light-oak' }, 2, 49900, 'USD').id;
    const b = cart.addLine('forma-armchair', { fabric: 'velvet', color: 'sage', legs: 'dark-wood' }, 1, 97900, 'USD').id;
    const r1 = cart.replaceLine(a, 'forma-ottoman', { fabric: 'boucle', color: 'ivory', legs: 'hidden-plinth' }, 57900, 'USD');
    eq([r1.status, r1.id], ['updated', a]);
    eq(cart.getLine(a).options.fabric, 'boucle');
    eq(cart.getLine(a).quantity, 2, 'quantity kept');
    eq(cart.getLine(b).options.fabric, 'velvet', 'other line untouched');
    const r2 = cart.replaceLine(a, 'forma-armchair', { fabric: 'velvet', color: 'sage', legs: 'dark-wood' }, 97900, 'USD');
    eq([r2.status, r2.id], ['merged', b]);
    eq(cart.getLines().map((l) => [l.product, l.quantity]), [['forma-armchair', 3]]);
    eq(cart.replaceLine('missing-id', 'forma-one', {}, 0, 'USD').status, 'missing');
    cart.clearCart();
  });

  test('dimensions: inches by default, centimetres on request, source unchanged', () => {
    i18n.setLang('en');
    i18n.setUnits('in');
    eq(i18n.length(172), '67.7 in');
    eq(i18n.length(222), '87.4 in');
    eq(i18n.length(76), '29.9 in');
    i18n.setUnits('cm');
    eq(i18n.length(172), '172 cm');
    i18n.setUnits('in');
  });
} finally {
  for (const [k, v] of Object.entries(backup)) {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  }
}

// ---------- catalogue rules from the server API ----------
async function catalogTests() {
  const { loadCatalog } = await import('/static/js/core/catalog.js');
  const catalog = await loadCatalog();
  const one = catalog.product('forma-one');
  const lounge = catalog.product('forma-lounge');
  const armchair = catalog.product('forma-armchair');
  test('switching model keeps compatible choices and lists the changed ones', () => {
    const r = catalog.carryOver(one, { size: 'three-seat', fabric: 'leather', color: 'cognac', legs: 'brass-metal' }, lounge);
    eq(r.selection.size, 'three-seat', 'size kept');
    ok(catalog.validate('forma-lounge', r.selection).ok, 'result is valid');
    eq(r.changed.map((c) => c.group).sort(), ['color', 'fabric', 'legs']);
    eq(r.kept, ['size']);
  });
  test('switching to a model without sizes drops the size choice', () => {
    const r = catalog.carryOver(one, { size: 'two-seat', fabric: 'velvet', color: 'sage', legs: 'dark-wood' }, armchair);
    eq(r.selection, { fabric: 'velvet', color: 'sage', legs: 'dark-wood' });
    eq(r.dropped, ['size']);
    eq(r.changed, []);
  });
  test('a leg option the model no longer offers is repaired and reported (Lounge: no sled)', () => {
    const r = catalog.repair(lounge, { size: 'three-seat', fabric: 'linen', color: 'sand', legs: 'black-metal' }, 'size');
    eq(r.adjusted, [{ group: 'legs', from: 'black-metal', to: 'hidden-plinth' }]);
  });
  test('material -> colour: leather gets its own palette, fabrics never get leather colours', () => {
    const leather = catalog.selectableOptions(armchair, 'color', { fabric: 'leather' }).map((o) => o.code);
    eq(leather, ['cream', 'caramel', 'cognac', 'chocolate', 'espresso', 'black']);
    const linen = catalog.selectableOptions(armchair, 'color', { fabric: 'linen' }).map((o) => o.code);
    ok(!linen.some((c) => leather.includes(c)));
  });
  test('"from" price equals the price of the cheapest valid configuration', () => {
    for (const p of catalog.list()) {
      eq(catalog.estimate(p, p.fromSelection).unitPrice, catalog.fromPrice(p), p.code);
      ok(catalog.validate(p.code, p.fromSelection).ok, p.code);
    }
  });
}
await catalogTests();

// ---------- 3D framing (needs WebGL) ----------
async function framingTests() {
  const THREE = await import('three');
  const { SofaViewer, isWebGLAvailable } = await import('/static/js/viewer/sofa3d.js');
  if (!isWebGLAvailable()) {
    results.push({ name: '3D framing (skipped: WebGL not available)', ok: true });
    return;
  }
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-9999px;top:0;width:800px;height:600px';
  document.body.append(box);
  // glbModels: false - these tests check the procedural construction of every
  // model; the approved Forma Corner GLB has its own tests below.
  const viewer = new SofaViewer(box, { reducedMotion: true, glbModels: false });
  const base = { product: 'forma-one', model: 'straight', style: 'one', bodyHeightCm: 64, depthCm: 92, colorHex: '#c9b293', legStyle: 'tapered', legFinish: 'oak', legHeightCm: 12, supports: 4 };
  const sizes = { two: { seats: 2, widthCm: 172 }, three: { seats: 3, widthCm: 222, supports: 6 } };
  // Every product's default view: the smallest (ottoman) is not tiny, the
  // largest (corner sofa with its chaise) is not cut off.
  const products = {
    slim: { product: 'forma-slim', style: 'slim', seats: 3, widthCm: 214, depthCm: 86, bodyHeightCm: 62, supports: 6, legStyle: 'post', legFinish: 'metal', legHeightCm: 14 },
    lounge: { product: 'forma-lounge', style: 'lounge', seats: 3, widthCm: 254, depthCm: 104, bodyHeightCm: 66, supports: 6, legStyle: 'plinth', legFinish: 'plinth', legHeightCm: 3 },
    'corner right': { product: 'forma-corner', model: 'corner', style: 'corner', chaiseSide: 'right', seats: 2, widthCm: 262, depthCm: 160, backDepthCm: 92, supports: 8, legStyle: 'cone', legFinish: 'walnut-natural', legHeightCm: 15 },
    'corner left': { product: 'forma-corner', model: 'corner', style: 'corner', chaiseSide: 'left', seats: 2, widthCm: 262, depthCm: 160, backDepthCm: 92, supports: 8, legStyle: 'cone', legFinish: 'walnut-natural', legHeightCm: 15 },
    armchair: { product: 'forma-armchair', style: 'armchair', seats: 1, widthCm: 88, depthCm: 90, bodyHeightCm: 88, legStyle: 'post', legFinish: 'matte-black', legHeightCm: 14, supports: 4 },
    ottoman: { model: 'ottoman', style: 'ottoman', widthCm: 84, depthCm: 64, bodyHeightCm: 30 },
  };
  const cornersInFrame = () => {
    const L = viewer.layout;
    const b = viewer.sofaBounds(L);
    viewer.camera.updateMatrixWorld();
    let worst = 0;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(viewer.camera);
      worst = Math.max(worst, Math.abs(p.x), Math.abs(p.y));
    }
    return worst;
  };
  try {
    for (const [aspectName, [w, h]] of Object.entries({ desktop: [800, 600], square: [600, 600], tall: [450, 600] })) {
      for (const [sizeName, size] of Object.entries(sizes)) {
        test(`default view fits the ${sizeName}-seat sofa (${aspectName} ${w}x${h})`, () => {});
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
        viewer.resize();
        await viewer.apply({ ...base, ...size, fabric: 'linen' });
        viewer.resetView();
        const worst = cornersInFrame();
        const last = results[results.length - 1];
        if (!(worst < 0.95 && worst > 0.55)) {
          last.ok = false;
          last.error = `largest corner at ${worst.toFixed(3)} of the frame (expected 0.55-0.95: visible with free space)`;
        }
      }
    }
    for (const [aspectName, [w, h]] of Object.entries({ desktop: [800, 600], tall: [450, 600] })) {
      for (const [name, cfg] of Object.entries(products)) {
        test(`default view fits the ${name} (${aspectName} ${w}x${h})`, () => {});
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
        viewer.resize();
        await viewer.apply({ ...base, ...cfg, fabric: 'linen' });
        viewer.resetView();
        const worst = cornersInFrame();
        const last = results[results.length - 1];
        if (!(worst < 0.95 && worst > 0.55)) {
          last.ok = false;
          last.error = `largest corner at ${worst.toFixed(3)} of the frame (expected 0.55-0.95)`;
        }
      }
    }
    // Forma One: cushions meet along narrow seams, rest on the deck, no cavity behind the seats.
    for (const [sizeName, size] of Object.entries(sizes)) {
      await viewer.apply({ ...base, ...size, fabric: 'linen' });
      const seats = viewer.body.children.filter((m) => m.geometry.attributes.position.count > 2000).map((m) => {
        const bb = new THREE.Box3().setFromObject(m, true);
        return bb;
      });
      test(`Forma One ${sizeName}-seat: neighbouring cushions are at most 12 mm apart and never overlap`, () => {
        const L = viewer.layout;
        const boxes = L.cushions.map((k) => viewer.body.children
          .map((m) => new THREE.Box3().setFromObject(m, true))
          .find((b) => Math.abs((b.min.x + b.max.x) / 2 - k.x) < 0.01 && b.min.y > L.deckTop - 0.002 && b.max.y < L.seatTop + 0.03));
        ok(boxes.every(Boolean), 'seat cushion meshes found');
        for (let i = 1; i < boxes.length; i++) {
          const gap = boxes[i].min.x - boxes[i - 1].max.x;
          ok(gap > 0 && gap < 0.012, `seam ${i}: ${(gap * 1000).toFixed(1)} mm`);
        }
        ok(boxes.every((b) => Math.abs(b.min.y - L.deckTop) < 0.003), 'cushions rest on the deck');
        ok(seats.length > 0);
      });
    }
    // Forma Slim (reference "Forma Slim - 01"): ONE seat cushion and TWO back
    // cushions in both sizes, thin straight legs (4, or 6 under the long frame).
    for (const [sizeName, size] of Object.entries({ two: { seats: 2, widthCm: 168, supports: 4 }, three: { seats: 3, widthCm: 214, supports: 6 } })) {
      await viewer.apply({ ...base, ...products.slim, ...size, fabric: 'linen' });
      test(`Forma Slim ${sizeName}-seat: one seat cushion, two back cushions, ${size.supports} legs`, () => {
        const L = viewer.layout;
        const parts = (t) => viewer.body.children.filter((m) => m.userData.formaPart === t);
        eq(L.style, 'forma-slim');
        eq(parts('seat').length, 1);
        eq(parts('back').length, 2);
        eq(viewer.legs.children.length, size.supports);
        const seat = new THREE.Box3().setFromObject(parts('seat')[0], true);
        ok(seat.max.x - seat.min.x > L.innerWidth - 0.01, 'the seat spans the whole inner width');
        ok(Math.abs(seat.min.y - L.deckTop) < 0.003, 'the seat rests on the base');
        const [a, b] = parts('back').map((m) => new THREE.Box3().setFromObject(m, true));
        const gap = b.min.x - a.max.x;
        ok(gap > 0 && gap < 0.012, `back cushions nearly touch: ${(gap * 1000).toFixed(1)} mm`);
        ok(a.max.y > L.armTop + 0.1, 'the back stands clearly above the arms');
        const legs = new THREE.Box3().setFromObject(viewer.legs, true);
        ok(Math.abs(legs.min.y) < 0.001, 'legs stand on the floor');
      });
    }
    // Forma Lounge (reference "Forma Lounge - 03"): one continuous shell, as
    // many seat and back cushions as seats, everything inside the shell, on a
    // hidden plinth that stands on the floor under the flat bottom.
    for (const [sizeName, size] of Object.entries({ two: { seats: 2, widthCm: 204, supports: 1 }, three: { seats: 3, widthCm: 254, supports: 1 } })) {
      await viewer.apply({ ...base, ...products.lounge, ...size, fabric: 'linen' });
      test(`Forma Lounge ${sizeName}-seat: one shell, ${size.seats} seats, ${size.seats} back cushions, plinth under the body`, () => {
        const L = viewer.layout;
        const parts = (t) => viewer.body.children.filter((m) => m.userData.formaPart === t);
        eq(L.style, 'forma-lounge');
        eq(parts('shell').length, 1);
        eq(parts('seat').length, size.seats);
        eq(parts('back').length, size.seats);
        const box = (m) => new THREE.Box3().setFromObject(m, true);
        const seats = parts('seat').map(box).sort((a, b) => a.min.x - b.min.x);
        for (let i = 1; i < seats.length; i++) {
          const gap = seats[i].min.x - seats[i - 1].max.x;
          ok(gap > 0 && gap < 0.012, `seat seam ${i}: ${(gap * 1000).toFixed(1)} mm`);
        }
        ok(seats.every((b) => Math.abs(b.min.y - L.deckTop) < 0.003), 'seats rest on the base');
        const backs = parts('back').map(box).sort((a, b) => a.min.x - b.min.x);
        for (let i = 1; i < backs.length; i++) {
          const gap = backs[i].min.x - backs[i - 1].max.x;
          ok(gap > -0.001 && gap < 0.012, `back seam ${i}: ${(gap * 1000).toFixed(1)} mm`);
        }
        ok(backs.every((b) => b.max.y < L.backTop - 0.02 && b.max.y > L.armTop), 'back cushions sit inside the shell, above the arm fronts');
        const shell = box(parts('shell')[0]);
        ok(Math.abs(shell.min.y - L.y0) < 0.002, 'shell bottom on the plinth line');
        ok(Math.abs(shell.max.y - L.backTop) < 0.003, `shell top = catalogue height (${shell.max.y.toFixed(3)})`);
        ok(Math.abs(shell.max.x - shell.min.x - size.widthCm / 100) < 0.02, 'shell width = catalogue width');
        const legs = box(viewer.legs);
        ok(Math.abs(legs.min.y) < 0.001 && legs.max.y >= L.legHeightM, 'plinth stands on the floor');
        ok(legs.min.x > shell.min.x + 0.15 && legs.max.z < shell.max.z - 0.15, 'plinth is hidden well under the body');
      });
    }
    // Supports: exactly the number the catalogue specifies.
    const legCount = () => viewer.legs.children.filter((m) => m.isMesh).length;
    // Forma Corner (reference "Forma Corner - 02"): open wooden frame on 8
    // legs, two seats + ONE chaise cushion, three back cushions; left and
    // right are exact mirrors with the same size.
    const cornerFacts = {};
    for (const side of ['left', 'right']) {
      await viewer.apply({ ...base, ...products[`corner ${side}`], fabric: 'linen' });
      const L = viewer.layout;
      const parts = (t) => viewer.body.children.filter((m) => m.userData.formaPart === t);
      const box = (m) => new THREE.Box3().setFromObject(m, true);
      const frame = viewer.legs.children.find((c) => c.userData.formaPart === 'frame');
      cornerFacts[side] = { body: box(viewer.body), seats: parts('seat').map(box), frame: frame && box(frame) };
      test(`Forma Corner ${side}: open wooden frame on 8 legs, 2 seats + one chaise cushion, 3 back cushions`, () => {
        eq(L.style, 'forma-corner');
        eq(legCount(), 8);
        ok(frame && frame.children.length === 1 && frame.children[0].geometry.index.count > 30000, 'wooden frame: rails and blocks in one mesh');
        eq(parts('seat').length, 3);
        eq(parts('back').length, 3);
        eq(parts('arm').length, 2);
        const chaise = parts('seat').find((m) => m.userData.index === 2);
        const cb = box(chaise);
        ok(cb.max.z - cb.min.z > 1.25, `one long chaise cushion (${(cb.max.z - cb.min.z).toFixed(3)} m)`);
        ok(side === 'left' ? cb.max.x < 0 : cb.min.x > 0, `chaise on the viewer's ${side}`);
        ok(parts('seat').every((m) => Math.abs(box(m).min.y - L.deckTop) < 0.003), 'all seats rest on the base');
        const tops = parts('seat').map((m) => box(m).max.y);
        ok(Math.max(...tops) - Math.min(...tops) < 0.004, 'all seats at the same height');
        const fb = box(frame);
        ok(Math.abs(fb.min.y - L.legHeightM) < 0.001, 'frame bottom on the legs');
        const legs = viewer.legs.children.filter((m) => m.isMesh).map(box);
        ok(legs.every((b) => Math.abs(b.min.y) < 0.001 && b.max.y > L.legHeightM), 'legs stand on the floor and reach the frame');
        ok(legs.some((b) => b.max.z > L.zc - 0.1 && Math.abs((b.min.x + b.max.x) / 2) > 0.3), 'legs under the chaise front');
        const b = box(viewer.body);
        ok(Math.abs(b.max.x - b.min.x - 2.62) < 0.006 && Math.abs(b.max.z - b.min.z - 1.6) < 0.006, `body = catalogue size (${(b.max.x - b.min.x).toFixed(3)} x ${(b.max.z - b.min.z).toFixed(3)})`);
        ok(b.max.y <= L.backTop + 0.001 && b.max.y > L.backTop - 0.01, 'height = catalogue height');
      });
    }
    test('Forma Corner: left is the exact mirror of right', () => {
      const [l, r] = [cornerFacts.left, cornerFacts.right];
      ok(Math.abs(l.body.min.x + r.body.max.x) < 1e-3 && Math.abs(l.body.max.x + r.body.min.x) < 1e-3, 'body mirrored');
      ok(Math.abs(l.frame.min.x + r.frame.max.x) < 1e-3 && Math.abs(l.body.max.z - r.body.max.z) < 1e-4, 'frame mirrored, same depth');
    });
    test('right chaise extends on the viewer\'s right', () => ok(viewer.layout.cushions.find((c) => c.chaise).x > 0));
    // Approved Forma Corner GLB (viewer/glb-models.js) in a second viewer: the
    // upholstery is one GLB mesh with exactly the procedural body's size and
    // place, the left side mirrors the right, and it rests on the procedural
    // frame for every leg height (15 cm cone, 12 cm tapered / block).
    {
      const gbox = document.createElement('div');
      gbox.style.cssText = 'position:absolute;left:-9999px;top:0;width:800px;height:600px';
      document.body.append(gbox);
      const gv = new SofaViewer(gbox, { reducedMotion: true });
      try {
        const facts = {};
        for (const [side, legs] of [['right', 15], ['left', 15], ['right', 12], ['left', 12]]) {
          const legOpt = legs === 15 ? {} : { legStyle: 'tapered', legFinish: 'oak', legHeightCm: 12 };
          await gv.apply({ ...base, ...products[`corner ${side}`], ...legOpt, fabric: 'linen' });
          const b = new THREE.Box3().setFromObject(gv.body, true);
          const frameTop = new THREE.Box3().setFromObject(gv.legs, true).max.y;
          facts[`${side}${legs}`] = { b, frameTop, meshes: gv.body.children.length, source: /body=(\w+)/.exec(gbox.dataset.applied)[1] };
        }
        test('Forma Corner GLB: one upholstery mesh, same size and place as the procedural body', () => {
          for (const side of ['left', 'right']) {
            const f = facts[`${side}15`];
            eq(f.source, 'glb');
            eq(f.meshes, 1);
            const p = cornerFacts[side].body;
            ok(f.b.min.distanceTo(p.min) < 0.002 && f.b.max.distanceTo(p.max) < 0.002, `${side}: GLB box = procedural box`);
          }
        });
        test('Forma Corner GLB: left is the exact mirror of right, on the frame for 15 and 12 cm legs', () => {
          const [l, r] = [facts.left15.b, facts.right15.b];
          ok(Math.abs(l.min.x + r.max.x) < 1e-3 && Math.abs(l.max.x + r.min.x) < 1e-3, 'mirrored');
          for (const k of Object.keys(facts)) ok(Math.abs(facts[k].b.min.y - facts[k].frameTop) < 0.001, `${k}: upholstery rests on the frame`);
          ok(Math.abs(facts.right15.b.min.y - facts.right12.b.min.y - 0.03) < 0.001, '12 cm legs: 3 cm lower');
        });
      } finally {
        gv.dispose();
        gbox.remove();
      }
    }
    // Forma One GLB (viewer/glb-models.js, v11): one upholstery mesh per size,
    // the procedural body's footprint (within 4 mm: fuller cushion fronts and
    // arm panels are the same, only the cushions were rebuilt), resting on the
    // procedural frame for every leg height of the product.
    {
      const procedural = {};
      for (const [k, size] of Object.entries(sizes)) {
        await viewer.apply({ ...base, ...size, fabric: 'linen' });
        procedural[k] = new THREE.Box3().setFromObject(viewer.body, true);
      }
      const gbox = document.createElement('div');
      gbox.style.cssText = 'position:absolute;left:-9999px;top:0;width:800px;height:600px';
      document.body.append(gbox);
      const gv = new SofaViewer(gbox, { reducedMotion: true });
      try {
        const facts = {};
        const legs = { tapered12: { legStyle: 'tapered', legFinish: 'oak', legHeightCm: 12 },
          cone15: { legStyle: 'cone', legFinish: 'walnut-natural', legHeightCm: 15 },
          sled14: { legStyle: 'sled', legFinish: 'metal', legHeightCm: 14 } };
        for (const [k, size] of Object.entries(sizes)) {
          for (const [lk, leg] of Object.entries(legs)) {
            await gv.apply({ ...base, ...size, ...leg, fabric: 'linen' });
            // the body starts at the top of the legs (layoutFormaOne: floorToBase = leg height)
            facts[`${k} ${lk}`] = { b: new THREE.Box3().setFromObject(gv.body, true), frameTop: leg.legHeightCm / 100, meshes: gv.body.children.length,
              source: /body=(\w+)/.exec(gbox.dataset.applied)[1], dy: leg.legHeightCm / 100 - 0.12 };
          }
        }
        test('Forma One GLB: one upholstery mesh per size, the procedural footprint', () => {
          for (const k of Object.keys(sizes)) {
            const f = facts[`${k} tapered12`];
            eq(f.source, 'glb');
            eq(f.meshes, 1);
            const p = procedural[k];
            ok(f.b.min.distanceTo(p.min) < 0.004 && f.b.max.distanceTo(p.max) < 0.004,
              `${k}: GLB box ${f.b.min.toArray().map((x) => x.toFixed(3))} .. ${f.b.max.toArray().map((x) => x.toFixed(3))} vs procedural`);
          }
        });
        test('Forma One GLB: rests on the frame for 12, 14 and 15 cm legs', () => {
          for (const [k, f] of Object.entries(facts)) {
            ok(Math.abs(f.b.min.y - f.frameTop) < 0.001, `${k}: upholstery bottom ${f.b.min.y.toFixed(4)} = base line ${f.frameTop.toFixed(4)}`);
            ok(Math.abs(f.b.min.y - (0.12 + f.dy)) < 0.001, `${k}: moved with the leg height`);
          }
        });
      } finally {
        gv.dispose();
        gbox.remove();
      }
    }
    // Forma Armchair (reference "Forma Armchair - 03"): one continuous body
    // with wings, one seat cushion on a base, four splayed legs on the floor.
    await viewer.apply({ ...base, ...products.armchair, fabric: 'linen' });
    test('Forma Armchair: one body with wings, one seat cushion, 4 splayed legs on the floor', () => {
      const L = viewer.layout;
      const parts = (t) => viewer.body.children.filter((m) => m.userData.formaPart === t);
      const box = (m) => new THREE.Box3().setFromObject(m, true);
      eq(L.style, 'forma-armchair');
      eq(parts('shell').length, 1);
      eq(parts('seat').length, 1);
      eq(parts('base').length, 1);
      const shell = box(parts('shell')[0]);
      ok(Math.abs(shell.max.x - shell.min.x - 0.88) < 0.006, `width = catalogue (${(shell.max.x - shell.min.x).toFixed(3)})`);
      ok(Math.abs(shell.max.y - L.backTop) < 0.003 && Math.abs(L.backTop - 1.02) < 0.001, `height = catalogue (${shell.max.y.toFixed(3)})`);
      ok(shell.max.z - shell.min.z <= 0.9 + 0.003, 'depth within the catalogue');
      const seat = box(parts('seat')[0]);
      ok(Math.abs(seat.min.y - L.deckTop) < 0.003, 'the seat rests on the base');
      const legs = viewer.legs.children.filter((m) => m.isMesh);
      eq(legs.length, 4);
      const lb = legs.map(box);
      ok(lb.every((b) => Math.abs(b.min.y) < 0.001 && b.max.y >= L.legHeightM), 'legs stand on the floor and reach the body');
      // Splayed: each foot is further out than the leg top (symmetrical).
      const foot = (m) => { const p = m.geometry.attributes.position; let lo = null; for (let i = 0; i < p.count; i++) if (!lo || p.getY(i) < lo.y) lo = { x: p.getX(i), y: p.getY(i), z: p.getZ(i) }; return new THREE.Vector3(lo.x, 0, lo.z).add(m.position); };
      ok(legs.every((m) => foot(m).length() > new THREE.Vector3(m.position.x, 0, m.position.z).length() + 0.005), 'feet splay outwards');
      ok(Math.abs(lb[0].min.x + lb[1].max.x) < 1e-3 && Math.abs(lb[2].min.x + lb[3].max.x) < 1e-3, 'legs symmetrical');
    });
    await viewer.apply({ ...base, ...sizes.three, fabric: 'linen', legStyle: 'sled', legFinish: 'metal', supports: 3 });
    test('long sled frame gets a centre glide (2 frames x 4 parts + 1)', () => eq(legCount(), 9));
    await viewer.apply({ ...base, ...products.lounge, fabric: 'linen' });
    test('hidden plinth reaches the floor (no floating body)', () => {
      const box3 = new THREE.Box3().setFromObject(viewer.legs);
      ok(box3.min.y <= 0.0001 && box3.max.y >= viewer.layout.legHeightM, `plinth ${box3.min.y}..${box3.max.y}`);
    });
    // Changing fabric / colour must not move the camera.
    await viewer.apply({ ...base, ...sizes.three, fabric: 'linen' });
    viewer.resetView();
    const before = viewer.camera.position.clone();
    await viewer.apply({ ...base, ...sizes.three, fabric: 'boucle', colorHex: '#a9694f' });
    test('fabric and colour changes keep the camera where it is', () => eq(viewer.camera.position.distanceTo(before) < 1e-9, true));
    // A user-chosen view is kept when switching 3-seat -> 2-seat.
    viewer.orbit(0.4);
    const userPos = viewer.camera.position.clone();
    await viewer.apply({ ...base, ...sizes.two, fabric: 'boucle' });
    test('a user-rotated view survives a size change (no reset)', () => eq(viewer.camera.position.distanceTo(userPos) < 1e-6, true));
    viewer.resetView();
    const home = viewer.homeView(viewer.layout);
    test('reset view returns to the computed default of the current model', () => eq(viewer.camera.position.distanceTo(home.position) < 1e-6, true));
  } finally {
    viewer.dispose();
    box.remove();
  }
}
await framingTests();

// ---------- living and dining furniture (catalogue v8) ----------
async function furnitureTests() {
  const { loadCatalog } = await import('/static/js/core/catalog.js');
  const { optionText } = await import('/static/js/core/lines.js');
  const catalog = await loadCatalog();
  const furniture = catalog.list().filter((p) => catalog.isFurniture(p));
  test('twelve furniture products, each with its own option groups', () => {
    eq(furniture.length, 12);
    for (const p of furniture) ok(!p.groups.some((g) => g.code === 'legs'), `${p.code} has no sofa legs group`);
  });
  const dining = catalog.product('forma-dining');
  const media = catalog.product('forma-media');
  test('dining: choosing the oval top repairs four legs to two supports and reports it', () => {
    const sel = { shape: 'rect', length: 'l180', top: 'light-oak', base: 'four-legs', wood: 'light-oak' };
    const r = catalog.repair(dining, { ...sel, shape: 'oval' }, 'shape');
    eq(r.adjusted, [{ group: 'base', from: 'four-legs', to: 'two-supports' }]);
    eq(catalog.selectableOptions(dining, 'base', r.selection).map((o) => o.code), ['two-supports']);
  });
  test('media: metal legs offer push-to-open or black bars only', () => {
    const sel = { width: 'w150', carcass: 'light-oak', fronts: 'match', base: 'plinth', handles: 'wood-pull' };
    const r = catalog.repair(media, { ...sel, base: 'metal-legs' }, 'base');
    eq(r.adjusted, [{ group: 'handles', from: 'wood-pull', to: 'push' }]);
    eq(catalog.selectableOptions(media, 'handles', r.selection).map((o) => o.code), ['push', 'metal-bar']);
  });
  test('switching between chairs keeps upholstery, colour and wood', () => {
    const r = catalog.carryOver(catalog.product('forma-chair-wood'), { wood: 'walnut', fabric: 'boucle', color: 'clay' }, catalog.product('forma-chair-wrap'));
    eq(r.selection, { fabric: 'boucle', color: 'clay', wood: 'walnut' });
    eq(r.changed, []);
  });
  test('size names follow the chosen unit (inches by default, centimetres on request)', () => {
    const d80 = catalog.option(catalog.product('forma-table-round'), 'diameter', 'd80');
    const l220 = catalog.option(dining, 'length', 'l220');
    i18n.setUnits('in');
    eq(plain(optionText(d80)), 'Ø 31.5 in');
    eq(plain(optionText(l220)), '86.6 in × 39.4 in');
    i18n.setUnits('cm');
    eq(plain(optionText(d80)), 'Ø 80 cm');
    i18n.setUnits('in');
  });
  // Browser preview == server quote (dimensions, supports, price) on a sample of every product.
  const samples = [];
  for (const p of furniture) {
    const groups = p.groups.map((g) => g.code);
    const all = [{}];
    for (const g of p.groups) {
      const next = [];
      for (const s of all) for (const o of g.options) next.push({ ...s, [g.code]: o.code });
      all.splice(0, all.length, ...next);
    }
    const valid = all.filter((s) => catalog.isCompatible(p, s));
    for (let i = 0; i < valid.length; i += Math.max(1, Math.floor(valid.length / 6))) samples.push({ p, sel: valid[i], groups });
  }
  // The quote API takes at most 20 lines per request.
  const res = { lines: [] };
  for (let i = 0; i < samples.length; i += 20) {
    const part = await fetch('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: samples.slice(i, i + 20).map((s) => ({ product: s.p.code, options: s.sel, quantity: 1 })) }) }).then((r) => r.json());
    res.lines.push(...part.lines);
  }
  test(`browser preview matches the server for ${samples.length} furniture configurations`, () => {
    samples.forEach((s, i) => {
      const line = res.lines[i];
      ok(line.ok, `${s.p.code} ${JSON.stringify(s.sel)}`);
      // (The API sorts JSON keys: compare key by key.)
      const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
      eq(sorted(catalog.dimensions(s.p, s.sel)), sorted(line.dimensions), `${s.p.code} dimensions`);
      eq(sorted(catalog.legSpec(s.p, s.sel)), sorted(line.spec.supports), `${s.p.code} supports`);
      eq(catalog.estimate(s.p, s.sel).unitPrice, line.unitPrice, `${s.p.code} price`);
    });
  });

  const THREE = await import('three');
  const { SofaViewer, isWebGLAvailable } = await import('/static/js/viewer/sofa3d.js');
  if (!isWebGLAvailable()) {
    results.push({ name: 'furniture 3D (skipped: WebGL not available)', ok: true });
    return;
  }
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-9999px;top:0;width:800px;height:600px';
  document.body.append(box);
  const viewer = new SofaViewer(box, { reducedMotion: true });
  try {
    // Every geometry variant (sizes, sections, shape, base) of every product.
    const variants = [];
    for (const p of furniture) {
      const seen = new Set();
      for (const s of samples.filter((x) => x.p === p)) {
        const geoKey = (p.attrs.geometry_groups || []).map((g) => s.sel[g]).join('|');
        if (!seen.has(geoKey)) { seen.add(geoKey); variants.push(s); }
      }
      // Plus every option of the geometry groups on top of the defaults.
      for (const g of p.attrs.geometry_groups || []) {
        for (const o of catalog.group(p, g).options) {
          const sel = catalog.repair(p, { ...p.defaultSelection, [g]: o.code }, g).selection;
          variants.push({ p, sel });
        }
      }
    }
    const problems = [];
    for (const { p, sel } of variants) {
      viewer.userMoved = false;
      await viewer.apply(catalog.viewerConfig(p, sel));
      const b = new THREE.Box3().setFromObject(viewer.body);
      const d = catalog.dimensions(p, sel);
      const tolDepth = p.code === 'forma-media' && sel.handles !== 'push' ? 0.03 : 0.012; // handles stand proud of the doors
      const issues = [];
      if (Math.abs(b.max.x - b.min.x - d.widthCm / 100) > 0.012) issues.push(`width ${(b.max.x - b.min.x).toFixed(3)} vs ${d.widthCm}`);
      if (Math.abs(b.max.z - b.min.z - d.depthCm / 100) > tolDepth) issues.push(`depth ${(b.max.z - b.min.z).toFixed(3)} vs ${d.depthCm}`);
      if (Math.abs(b.max.y - d.heightCm / 100) > 0.012) issues.push(`height ${b.max.y.toFixed(3)} vs ${d.heightCm}`);
      if (b.min.y < -0.001 || b.min.y > 0.001) issues.push(`stands at y=${b.min.y.toFixed(4)}`);
      // The default view frames all of it (corners inside the image).
      const home = viewer.homeView(viewer.layout);
      viewer.camera.position.copy(home.position);
      viewer.controls.target.copy(home.target);
      viewer.camera.lookAt(home.target);
      viewer.camera.updateMatrixWorld(true);
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const v = new THREE.Vector3(x, y, z).project(viewer.camera);
        if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) issues.push(`corner out of frame ${v.x.toFixed(2)},${v.y.toFixed(2)}`);
      }
      // ...and is not tiny: the piece spans at least 45 % of the frame width or height.
      const xs = [];
      const ys = [];
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const v = new THREE.Vector3(x, y, z).project(viewer.camera);
        xs.push(v.x); ys.push(v.y);
      }
      const span = Math.max((Math.max(...xs) - Math.min(...xs)) / 2, (Math.max(...ys) - Math.min(...ys)) / 2);
      if (span < 0.45) issues.push(`too small in frame (${span.toFixed(2)})`);
      if (issues.length) problems.push(`${p.code} ${JSON.stringify(sel)}: ${issues.join('; ')}`);
    }
    test(`${variants.length} furniture geometry variants: catalogue size, on the floor, framed and large enough`, () => {
      ok(problems.length === 0, problems.slice(0, 4).join(' | '));
    });
    // Option changes keep the user's view (no camera reset).
    const round = catalog.product('forma-table-round');
    await viewer.apply(catalog.viewerConfig(round, { diameter: 'd80', wood: 'light-oak' }));
    viewer.resetView();
    viewer.orbit(0.5);
    const userPos = viewer.camera.position.clone();
    await viewer.apply(catalog.viewerConfig(round, { diameter: 'd80', wood: 'walnut' }));
    test('a finish change keeps the camera where it is', () => eq(viewer.camera.position.distanceTo(userPos) < 1e-9, true));
    await viewer.apply(catalog.viewerConfig(round, { diameter: 'd95', wood: 'walnut' }));
    const dir = viewer.camera.position.clone().sub(viewer.controls.target).normalize();
    const userDir = userPos.clone().sub(viewer.controls.target).normalize();
    test('a size change keeps the user angle (no reset)', () => ok(dir.angleTo(userDir) < 1e-6, `angle ${dir.angleTo(userDir)}`));
    // Nest: the small top slides under the big one without touching its legs.
    const nest = catalog.product('forma-table-nest');
    await viewer.apply(catalog.viewerConfig(nest, nest.defaultSelection));
    test('nesting tables: the small top is under the big top and clear of its legs', () => {
      const meshes = [];
      viewer.body.traverse((o) => { if (o.isMesh) meshes.push(o); });
      const boxes = meshes.map((m) => new THREE.Box3().setFromObject(m));
      // Tops: 2 cm slabs (the rings under them are 1.3 cm tubes).
      const tops = boxes.filter((bb) => bb.max.y - bb.min.y > 0.017 && bb.max.y - bb.min.y < 0.025 && bb.max.x - bb.min.x > 0.45);
      eq(tops.length, 2, 'two tops');
      const [big, small] = tops.sort((a, c) => c.max.y - a.max.y);
      ok(small.max.y < big.min.y - 0.02, 'small top lower than the big one');
      ok(small.min.x < big.max.x - 0.15, 'slides at least 15 cm under it');
      const bigCx = (big.min.x + big.max.x) / 2;
      const smallC = new THREE.Vector2((small.min.x + small.max.x) / 2, (small.min.z + small.max.z) / 2);
      const legs = boxes.filter((bb) => bb.max.y - bb.min.y > 0.3 && bb.max.x - bb.min.x < 0.03);
      eq(legs.length, 7, 'legs in the set');
      for (const leg of legs) {
        const c = new THREE.Vector2((leg.min.x + leg.max.x) / 2, (leg.min.z + leg.max.z) / 2);
        const tall = leg.max.y > small.max.y + 0.02;
        if (tall && Math.abs(c.x - bigCx) < 0.36) ok(c.distanceTo(smallC) > 0.25 + 0.01, `big leg at ${c.x.toFixed(3)},${c.y.toFixed(3)} hits the small top`);
      }
    });
  } finally {
    viewer.dispose();
    box.remove();
  }
}
await furnitureTests();

const passed = results.filter((r) => r.ok).length;
document.getElementById('summary').textContent = `${passed} / ${results.length} passed`;
document.getElementById('summary').className = passed === results.length ? 'pass' : 'fail';
const list = document.getElementById('results');
for (const r of results) {
  const li = document.createElement('li');
  li.className = r.ok ? 'pass' : 'fail';
  li.textContent = r.ok ? `PASS ${r.name}` : `FAIL ${r.name}: ${r.error}`;
  list.append(li);
}
window.__testResults = { passed, total: results.length, results };
