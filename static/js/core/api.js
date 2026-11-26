// Small fetch wrapper with a timeout and normalised failures.

export class ApiFailure extends Error {
  /** kind: 'network' | 'timeout' | 'http' | 'bad_response' */
  constructor(kind, status = 0, body = null) {
    super(kind);
    this.kind = kind;
    this.status = status;
    this.body = body;
    this.code = body && body.error && typeof body.error.code === 'string' ? body.error.code : null;
  }

  /** True when the request may or may not have reached the server. */
  get uncertain() {
    return this.kind === 'network' || this.kind === 'timeout' || this.kind === 'bad_response' || (this.kind === 'http' && this.status >= 500);
  }
}

export async function apiFetch(path, { method = 'GET', body, timeoutMs = 12000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetch(path, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } catch (err) {
      throw new ApiFailure(err && err.name === 'AbortError' ? 'timeout' : 'network');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      throw new ApiFailure(ctrl.signal.aborted ? 'timeout' : 'bad_response', res.status);
    }
    if (!res.ok) throw new ApiFailure('http', res.status, data);
    return data;
  } finally {
    clearTimeout(timer);
  }
}
