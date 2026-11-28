// Thin JSON client for api.php, plus an offline outbox for check-offs so a
// tap on the wall never gets lost when the Wi-Fi blips.

const BASE = 'api.php';
let pin = null;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function setPin(value) {
  pin = value;
}

export async function request(method, route, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (pin) headers['X-Pin'] = pin;
  // Dated history follows this device's clock, not the server's.
  const now = new Date();
  headers['X-Local-Date'] = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  headers['X-Tz-Offset'] = String(-now.getTimezoneOffset());

  let res;
  try {
    const [path, query] = route.split('?');
    res = await fetch(`${BASE}?r=${encodeURIComponent(path)}${query ? `&${query}` : ''}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check the Wi-Fi.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Server error (${res.status})`);
  return data;
}

export const api = {
  state: (date, rev) => request('GET', `state?date=${date}${rev ? `&rev=${rev}` : ''}`),
  verifyPin: (value) => request('POST', 'pin/verify', { pin: value }),
  setPin: (newPin) => request('POST', 'pin', { new_pin: newPin }),
  createPerson: (p) => request('POST', 'people', p),
  updatePerson: (id, p) => request('PATCH', `people/${id}`, p),
  deletePerson: (id) => request('DELETE', `people/${id}`),
  createChores: (c) => request('POST', 'chores', c),
  updateChore: (id, c) => request('PATCH', `chores/${id}`, c),
  deleteChore: (id) => request('DELETE', `chores/${id}`),
  reorder: (kind, ids) => request('POST', 'reorder', { kind, ids }),
};

// ---------------------------------------------------------------- outbox

const KEY = 'hh-outbox';

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
function save(items) {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* private mode */ }
}

export const outbox = {
  items: load(),

  /** Queue a check-off. A newer toggle of the same chore/day replaces an older one. */
  add(op) {
    this.items = this.items.filter((o) => !(o.chore_id === op.chore_id && o.date === op.date));
    this.items.push(op);
    save(this.items);
  },

  pendingFor(date) {
    return this.items.filter((o) => o.date === date);
  },

  /** Send queued check-offs in order. Resolves true when the queue is empty. */
  async flush() {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      while (this.items.length) {
        const op = this.items[0];
        try {
          await request('POST', 'complete', op);
        } catch (e) {
          if (e.status === 0 || e.status >= 500) return false; // offline: keep it, try later
          // 4xx: the chore was deleted or the request is invalid; drop it.
        }
        this.items = this.items.filter((o) => o !== op);
        save(this.items);
      }
      return true;
    })();
    try { return await this.flushing; } finally { this.flushing = null; }
  },
};
