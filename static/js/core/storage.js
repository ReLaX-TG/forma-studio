// Safe key/value storage. Uses localStorage when it works; otherwise keeps
// data in memory mirrored into window.name, so the cart survives page
// navigation within the same tab. Never store customer contact data here.
// Test switch: add ?simulate=no-storage to any URL to force fallback mode.

// The test switch stays on for the whole tab (remembered in window.name).
function readName() {
  try {
    const parsed = JSON.parse(window.name || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
const forcedOff = new URLSearchParams(location.search).get('simulate') === 'no-storage' || readName().noStorage === true;
let available = null;

function probe() {
  if (forcedOff) return false;
  try {
    const k = '__forma_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

function readWindowName() {
  const parsed = readName();
  return parsed.forma && typeof parsed.forma === 'object' ? parsed.forma : {};
}

let memory = null;

function ensure() {
  if (available === null) {
    available = probe();
    if (!available) {
      memory = readWindowName();
      flushWindowName();
    }
  }
}

function flushWindowName() {
  try { window.name = JSON.stringify({ forma: memory, noStorage: forcedOff || undefined }); } catch { /* ignore */ }
}

export const storage = {
  get(key) {
    ensure();
    if (available) {
      try { return window.localStorage.getItem(key); } catch { return null; }
    }
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  },
  set(key, value) {
    ensure();
    if (available) {
      try { window.localStorage.setItem(key, value); return true; } catch { /* quota or blocked */ }
      available = false;
      memory = readWindowName();
    }
    memory[key] = String(value);
    flushWindowName();
    return false;
  },
  remove(key) {
    ensure();
    if (available) {
      try { window.localStorage.removeItem(key); return; } catch { /* ignore */ }
    }
    delete memory[key];
    flushWindowName();
  },
  isPersistent() {
    ensure();
    return available;
  },
};
