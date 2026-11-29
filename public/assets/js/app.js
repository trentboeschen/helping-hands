import { api, outbox, setPin as setApiPin, ApiError } from './api.js';
import { celebrate, CELEBRATIONS, deviceReducesMotion, perfChoice, perfAutoReason, perfLite, setPerformanceMode } from './celebrate.js';

// ================================================================ constants

export const COLORS = [
  { hex: '#EE5A5A', name: 'Coral' },
  { hex: '#F28A2E', name: 'Tangerine' },
  { hex: '#F4BE2C', name: 'Sunflower' },
  { hex: '#7CC243', name: 'Lime' },
  { hex: '#1DB386', name: 'Mint' },
  { hex: '#129CB0', name: 'Teal' },
  { hex: '#3D8BFD', name: 'Sky' },
  { hex: '#6C6FF2', name: 'Periwinkle' },
  { hex: '#A35BEB', name: 'Grape' },
  { hex: '#F0619E', name: 'Bubblegum' },
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EVERY_DAY = 127;
const WEEKDAYS = 62;
const WEEKENDS = 65;
const POLL_MS = 15000;

/** [{ name, words, tags }] from assets/icons/chore-icons.json */
let CHORE_ICONS = [{ name: 'sparkles', words: [], tags: [] }];

// ================================================================ icon matching

// Words that say nothing about which icon fits ("take out the trash" → "trash").
const STOPWORDS = new Set('the and for your you our his her their with from all some get got put take out off away '
  .concat('make do does doing done into onto this that each every day daily before after then time please').split(' '));

const titleWords = (text) => [...new Set(text.toLowerCase().split(/[^a-z]+/))].filter((w) => w.length >= 3 && !STOPWORDS.has(w));

/** "brush" ~ "brushing", "dish" ~ "dishes", "dog" ~ "dogs", but not "art" ~ "artist". */
function wordsMatch(a, b) {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (!long.startsWith(short)) return false;
  return short.length >= 4 || long === `${short}s` || long === `${short}es`;
}

/** Chore icons that fit a title, best first. Empty when nothing matches. */
function iconsForTitle(title) {
  const words = titleWords(title);
  if (!words.length) return [];
  return CHORE_ICONS
    .map((ic, order) => {
      let score = 0;
      for (const w of words) {
        if (ic.words.some((k) => !STOPWORDS.has(k) && wordsMatch(w, k))) score += 3;
        else if (ic.tags.some((k) => !STOPWORDS.has(k) && wordsMatch(w, k))) score += 1;
      }
      return { name: ic.name, score, order };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((m) => m.name);
}

// ================================================================ state

const state = {
  date: todayStr(),
  rev: 0,
  people: [],
  chores: [],
  done: new Set(),
  hasPin: false,
  loaded: false,
};
let verifiedPin = null;
const lastTap = new Map();

// ================================================================ helpers

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dateFromStr(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${esc(name)}"/></svg>`;

function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
/** White text where it holds 3:1 (large bold type), otherwise ink. */
function onColor(hex) {
  return 1.05 / (luminance(hex) + 0.05) >= 3 ? '#FFFFFF' : '#1D2333';
}
/**
 * Per-person CSS variables. Tints are precomputed rgba values rather than
 * color-mix(), which older iPads (iOS 15) don't support.
 */
function colorVars(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lighten = (v) => Math.round(v + (255 - v) * 0.2);
  const light = `rgb(${lighten(r)},${lighten(g)},${lighten(b)})`;
  return `--c:${hex};--on-c:${onColor(hex)};--c-soft:rgba(${r},${g},${b},.14);--c-softer:rgba(${r},${g},${b},.08);`
    + `--c-ring:rgba(${r},${g},${b},.45);--c-dot:rgba(${r},${g},${b},.22);--c-light:${light}`;
}

function daysLabel(mask) {
  if (mask === EVERY_DAY) return 'Every day';
  if (mask === WEEKDAYS) return 'Weekdays';
  if (mask === WEEKENDS) return 'Weekends';
  return DAYS.filter((_, i) => mask & (1 << i)).join(', ');
}

const personById = (id) => state.people.find((p) => p.id === id);
const initial = (name) => [...name.trim()][0]?.toUpperCase() ?? '?';

function choresToday(personId) {
  const bit = 1 << dateFromStr(state.date).getDay();
  return state.chores.filter((c) => c.person_id === personId && c.days & bit);
}

function toast(message, ms = 3200) {
  const t = h(`<div class="toast">${esc(message)}</div>`);
  document.getElementById('toasts').append(t);
  setTimeout(() => {
    t.classList.add('is-closing');
    t.addEventListener('animationend', () => t.remove(), { once: true });
  }, ms);
}

function setOffline(offline) {
  document.getElementById('offline').hidden = !offline;
}

// Squish feedback for touch: iOS doesn't apply :active reliably.
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-press]');
  if (!el) return;
  el.classList.add('is-pressed');
  const up = () => {
    el.classList.remove('is-pressed');
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});

// ================================================================ data

async function load({ entering = false } = {}) {
  const date = todayStr();
  const dayChanged = date !== state.date;
  try {
    const data = await api.state(date, dayChanged || entering ? 0 : state.rev);
    setOffline(false);
    if (data.unchanged && !dayChanged) return;
    state.date = data.date;
    state.rev = data.rev;
    state.people = data.people;
    state.chores = data.chores;
    state.hasPin = data.has_pin;
    state.done = new Set(data.done);
    // Check-offs still waiting to sync win over what the server knows.
    for (const op of outbox.pendingFor(state.date)) {
      if (op.done) state.done.add(op.chore_id);
      else state.done.delete(op.chore_id);
    }
    const first = !state.loaded;
    state.loaded = true;
    renderBoard({ entering: first || dayChanged || entering });
  } catch (e) {
    if (e.status === 0) setOffline(true);
    else toast(e.message);
    if (!state.loaded) renderBoard({ entering: true });
  }
}

async function sync() {
  if (outbox.items.length) {
    const ok = await outbox.flush();
    setOffline(!ok);
  }
  await load();
}

// ================================================================ board

const WAVE = `<svg class="lane-wave" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="M0 8 Q12.5 1 25 8 T50 8 T75 8 T100 8 T125 8 T150 8 T175 8 T200 8 V14 H0Z"/></svg>`;
const CHECK = `<svg viewBox="0 0 30 30" aria-hidden="true"><path d="M8 15.5l4.8 4.8L22.5 10"/></svg>`;

function laneLabel(person) {
  return `<div class="lane-label">
    <div class="lane-avatar">${esc(initial(person.name))}</div>
    <div class="lane-text"><div class="lane-name">${esc(person.name)}</div><div class="lane-count"></div></div>
  </div>`;
}

function renderBoard({ entering = false } = {}) {
  const board = document.getElementById('board');

  if (!state.people.length) {
    board.classList.remove('is-entering');
    board.innerHTML = '';
    board.append(welcome());
    renderSummary();
    return;
  }
  board.querySelector('.welcome')?.remove();

  board.classList.toggle('is-entering', entering);
  if (entering) setTimeout(() => board.classList.remove('is-entering'), 1600);

  const existing = new Map([...board.querySelectorAll('.lane')].map((el) => [Number(el.dataset.id), el]));
  state.people.forEach((person, i) => {
    let lane = existing.get(person.id);
    existing.delete(person.id);
    const sig = `${person.name}|${person.color}`;
    if (!lane || lane.dataset.sig !== sig) {
      const fresh = h(`<section class="lane" data-id="${person.id}">
        <div class="lane-head">
          ${laneLabel(person)}
          <div class="lane-fill"><div class="lane-fill-inner">${laneLabel(person)}</div></div>
          <div class="lane-wave-track">${WAVE}</div>
          <div class="lane-badge">${icon('trophy')}</div>
        </div>
        <div class="lane-list"></div>
      </section>`);
      fresh.dataset.sig = sig;
      fresh.setAttribute('aria-label', `${person.name}'s chores`);
      fresh.setAttribute('style', colorVars(person.color));
      if (lane) {
        fresh.querySelector('.lane-list').replaceWith(lane.querySelector('.lane-list'));
        lane.replaceWith(fresh);
      }
      lane = fresh;
    }
    lane.style.setProperty('--i', i);
    board.append(lane); // keeps order
    renderChores(lane, person, entering);
    updateLane(lane, person, { animate: !entering });
  });
  existing.forEach((el) => el.remove());
  renderSummary();
}

function renderChores(lane, person, entering) {
  const list = lane.querySelector('.lane-list');
  const chores = choresToday(person.id);
  list.querySelector('.lane-empty')?.remove();

  const existing = new Map([...list.querySelectorAll('.chore')].map((el) => [Number(el.dataset.id), el]));
  chores.forEach((chore, i) => {
    let el = existing.get(chore.id);
    existing.delete(chore.id);
    if (!el) {
      el = h(`<button class="chore" data-id="${chore.id}" data-press>
        <span class="chore-icon"></span>
        <span class="chore-title"></span>
        <span class="chore-check">${CHECK}</span>
      </button>`);
      el.addEventListener('click', (e) => toggle(chore.id, e));
      el.classList.add('is-entering');
      el.style.setProperty('--i', entering ? i : 0);
      el.addEventListener('animationend', () => el.classList.remove('is-entering'), { once: true });
    }
    if (el.dataset.icon !== chore.icon) {
      el.dataset.icon = chore.icon;
      el.querySelector('.chore-icon').innerHTML = icon(chore.icon);
    }
    el.querySelector('.chore-title').innerHTML = `<span>${esc(chore.title)}</span>`;
    const done = state.done.has(chore.id);
    el.classList.toggle('is-done', done);
    el.setAttribute('aria-pressed', String(done));
    el.setAttribute('aria-label', `${chore.title}${done ? ', done' : ''}`);
    list.append(el);
  });
  existing.forEach((el) => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  });

  if (!chores.length) {
    list.append(h(`<div class="lane-empty">${icon('sun')}<span>Nothing to do today</span></div>`));
  }
}

function progressOf(personId) {
  const chores = choresToday(personId);
  const done = chores.filter((c) => state.done.has(c.id)).length;
  return { done, total: chores.length };
}

function updateLane(lane, person, { animate = true } = {}) {
  const { done, total } = progressOf(person.id);
  const p = total ? done / total : 0;
  const prev = Number(lane.style.getPropertyValue('--p') || 0);
  lane.style.setProperty('--p', String(p));
  const complete = total > 0 && done === total;
  lane.classList.toggle('is-complete', complete);

  const text = total === 0 ? 'Free day' : complete ? 'All done!' : `${done} of ${total} done`;
  lane.querySelectorAll('.lane-count').forEach((el) => { el.textContent = text; });

  if (animate && p !== prev) {
    lane.classList.add('is-pouring');
    clearTimeout(lane._pour);
    lane._pour = setTimeout(() => lane.classList.remove('is-pouring'), 1200);
  }
}

function renderSummary() {
  const el = document.getElementById('summary');
  if (!state.people.length) { el.innerHTML = ''; return; }
  let done = 0, total = 0;
  const dots = state.people.map((p) => {
    const pr = progressOf(p.id);
    done += pr.done; total += pr.total;
    const full = pr.total > 0 && pr.done === pr.total;
    return `<span class="summary-dot ${full ? 'is-full' : ''}" style="${colorVars(p.color)}" title="${esc(p.name)}"></span>`;
  }).join('');
  const text = total === 0 ? 'No chores today'
    : done === total ? 'Everything’s done today'
    : `${done} of ${total} chores done`;
  el.innerHTML = `<span class="summary-text">${text}</span><span class="summary-dots">${dots}</span>`;
}

function welcome() {
  const dots = ['#EE5A5A', '#3D8BFD', '#1DB386'].map((c) => `<span style="background:${c}"></span>`).join('');
  const el = h(`<div class="welcome">
    <div class="welcome-hands">${dots}</div>
    <h1>Who’s helping out?</h1>
    <p>Add everyone in the house, then give each person their daily chores.</p>
    <button class="btn" data-press>${icon('plus')} Add a person</button>
  </div>`);
  el.querySelector('button').addEventListener('click', () => openManage({ start: 'new-person' }));
  return el;
}

// ================================================================ checking off

function toggle(choreId, event) {
  const now = performance.now();
  if (now - (lastTap.get(choreId) || 0) < 350) return; // ignore double-taps
  lastTap.set(choreId, now);

  const chore = state.chores.find((c) => c.id === choreId);
  const person = chore && personById(chore.person_id);
  if (!person) return;

  const el = event.currentTarget;
  const lane = el.closest('.lane');
  const done = !state.done.has(choreId);
  const before = progressOf(person.id);

  if (done) state.done.add(choreId);
  else state.done.delete(choreId);

  // Paint splash from where the finger landed.
  const rect = el.getBoundingClientRect();
  const x = event.clientX || rect.right - 40;
  const y = event.clientY || rect.top + rect.height / 2;
  if (done) {
    const splash = h('<span class="chore-splash"></span>');
    splash.style.left = `${x - rect.left}px`;
    splash.style.top = `${y - rect.top}px`;
    el.append(splash);
    splash.addEventListener('animationend', () => splash.remove(), { once: true });
  }

  el.classList.remove('just-done', 'just-undone');
  void el.offsetWidth; // restart the animation
  el.classList.add(done ? 'just-done' : 'just-undone');
  el.classList.toggle('is-done', done);
  el.setAttribute('aria-pressed', String(done));
  setTimeout(() => el.classList.remove('just-done', 'just-undone'), 700);

  updateLane(lane, person);
  renderSummary();

  if (done) {
    const check = el.querySelector('.chore-check').getBoundingClientRect();
    celebrate(person.celebration, { x: check.left + check.width / 2, y: check.top + check.height / 2, color: person.color });
    const after = progressOf(person.id);
    if (after.done === after.total && before.done < before.total) {
      setTimeout(() => {
        const head = lane.querySelector('.lane-head').getBoundingClientRect();
        celebrate(person.celebration, { x: head.left + head.width / 2, y: head.top + head.height / 2, color: person.color, big: true });
      }, 650);
    }
  }

  // "at" and "tz_offset" keep the real check-off time even if it syncs later.
  outbox.add({ chore_id: choreId, date: state.date, done, at: new Date().toISOString(), tz_offset: -new Date().getTimezoneOffset() });
  outbox.flush().then((ok) => setOffline(!ok));
}

// ================================================================ clock + day rollover

function tick() {
  const now = new Date();
  const hours = now.getHours();
  document.getElementById('time').textContent = `${hours % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}`;
  document.getElementById('ampm').textContent = hours < 12 ? 'am' : 'pm';
  document.getElementById('weekday').textContent = now.toLocaleDateString(undefined, { weekday: 'long' });
  document.getElementById('monthday').textContent = now.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  if (state.loaded && todayStr(now) !== state.date) load({ entering: true });
}

// ================================================================ keep the screen awake

let wakeLock = null;
const wakeWanted = () => localStorage.getItem('hh-awake') !== 'off';

async function requestWakeLock() {
  if (!wakeWanted() || !('wakeLock' in navigator) || document.visibilityState !== 'visible' || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* needs a user gesture on some versions; we retry on the next tap */ }
}
function releaseWakeLock() {
  wakeLock?.release();
  wakeLock = null;
}

// ================================================================ theme

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('hh-theme', theme); } catch { /* ignore */ }
}

// ================================================================ motion

/** 'auto' follows the device's Reduce Motion setting; 'on' / 'off' override it on this screen. */
function applyMotion(choice) {
  if (choice === 'on' || choice === 'off') document.documentElement.dataset.motion = choice;
  else delete document.documentElement.dataset.motion;
  try { localStorage.setItem('hh-motion', choice); } catch { /* ignore */ }
}

// ================================================================ PIN pad

/**
 * mode 'verify': resolves with the PIN once the server accepts it.
 * mode 'create': asks twice, resolves with the new PIN.
 * Resolves null if dismissed.
 */
function pinPad({ mode = 'verify', title = 'Enter PIN', sub = 'A grown-up PIN is needed to make changes.' } = {}) {
  return new Promise((resolve) => {
    const scrim = h('<div class="scrim" style="z-index:50"></div>');
    const pad = h(`<div class="pinpad" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2></h2><p></p>
      <div class="pin-dots"><span></span><span></span><span></span><span></span></div>
      <div class="pin-keys">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-press data-k="${n}">${n}</button>`).join('')}
        <button class="pin-blank" data-k="cancel" data-press>${icon('x')}</button>
        <button data-press data-k="0">0</button>
        <button class="pin-del" data-k="del" data-press aria-label="Delete">${icon('delete')}</button>
      </div>
    </div>`);
    const dots = pad.querySelector('.pin-dots');
    let entry = '';
    let first = null;
    let busy = false;
    const setText = (t, s) => { pad.querySelector('h2').textContent = t; pad.querySelector('p').textContent = s; };
    setText(title, sub);
    const paint = () => dots.querySelectorAll('span').forEach((d, i) => d.classList.toggle('is-on', i < entry.length));
    const wrong = (msg) => {
      dots.classList.add('is-wrong');
      setText(pad.querySelector('h2').textContent, msg);
      setTimeout(() => { dots.classList.remove('is-wrong'); entry = ''; paint(); }, 500);
    };
    const close = (value) => {
      scrim.classList.add('is-closing');
      pad.classList.add('is-closing');
      pad.addEventListener('animationend', () => { scrim.remove(); pad.remove(); }, { once: true });
      resolve(value);
    };

    pad.addEventListener('click', async (e) => {
      const k = e.target.closest('[data-k]')?.dataset.k;
      if (!k || busy) return;
      if (k === 'cancel') return close(null);
      if (k === 'del') { entry = entry.slice(0, -1); return paint(); }
      if (entry.length >= 4) return;
      entry += k;
      paint();
      if (entry.length < 4) return;

      if (mode === 'create') {
        if (first === null) {
          first = entry;
          setTimeout(() => { entry = ''; paint(); setText('Enter it again', 'Just to be sure.'); }, 250);
        } else if (first === entry) {
          setTimeout(() => close(entry), 200);
        } else {
          first = null;
          setText('Choose a 4-digit PIN', '');
          wrong('Those didn’t match. Start again.');
        }
        return;
      }

      busy = true;
      try {
        await api.verifyPin(entry);
        setTimeout(() => close(entry), 150);
      } catch (err) {
        wrong(err.status === 403 ? 'That PIN isn’t right. Try again.' : err.message);
      } finally {
        busy = false;
      }
    });
    scrim.addEventListener('click', () => close(null));
    document.getElementById('layer').append(scrim, pad);
  });
}

// ================================================================ manage sheet

let sheet = null;

async function openManage({ start = 'people' } = {}) {
  if (sheet) return;
  if (state.hasPin && !verifiedPin) {
    const pin = await pinPad();
    if (!pin) return;
    verifiedPin = pin;
    setApiPin(pin);
  }

  const scrim = h('<div class="scrim"></div>');
  const el = h(`<div class="sheet" role="dialog" aria-modal="true" aria-label="Manage">
    <div class="sheet-head">
      <button class="icon-btn sheet-back" data-press aria-label="Back" hidden>${icon('chevron-left')}</button>
      <h2>Manage</h2>
      <button class="icon-btn sheet-close" data-press aria-label="Close">${icon('x')}</button>
    </div>
    <div class="sheet-tabs">
      <div class="segmented" role="radiogroup">
        <button role="radio" data-tab="people" data-press>${icon('users-round')} People</button>
        <button role="radio" data-tab="chores" data-press>${icon('list-checks')} Chores</button>
        <button role="radio" data-tab="device" data-press>${icon('smartphone')} This screen</button>
      </div>
    </div>
    <div class="sheet-views"></div>
  </div>`);

  sheet = {
    el,
    tab: 'people',
    stack: [],
    close() {
      scrim.classList.add('is-closing');
      el.classList.add('is-closing');
      el.addEventListener('animationend', () => { scrim.remove(); el.remove(); }, { once: true });
      sheet = null;
      verifiedPin = null; // ask again next time
      setApiPin(null);
    },
    /** Replace the visible view. dir: 'forward' | 'back' | 'tab' */
    show(view, { title, dir = 'tab', root = true } = {}) {
      const views = el.querySelector('.sheet-views');
      const old = views.firstElementChild;
      view.classList.add('sheet-view', dir === 'forward' ? 'slide-in-right' : dir === 'back' ? 'slide-in-left' : 'fade-in');
      if (old) old.remove();
      views.append(view);
      el.querySelector('h2').textContent = title;
      el.querySelector('.sheet-tabs').hidden = !root;
      el.querySelector('.sheet-back').hidden = root;
    },
    showTab(tab, dir = 'tab') {
      this.tab = tab;
      el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tab === tab)));
      const builders = { people: peopleView, chores: choresView, device: deviceView };
      this.show(builders[tab](), { title: 'Manage', dir, root: true });
    },
    back() { this.showTab(this.tab, 'back'); },
  };

  el.querySelector('.sheet-close').addEventListener('click', () => sheet.close());
  el.querySelector('.sheet-back').addEventListener('click', () => sheet.back());
  el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => sheet.showTab(b.dataset.tab)));
  scrim.addEventListener('click', () => sheet.close());
  document.getElementById('layer').append(scrim, el);

  if (start === 'new-person') {
    sheet.tab = 'people';
    el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tab === 'people')));
    sheet.show(personForm(null), { title: 'Add a person', dir: 'tab', root: false });
  } else {
    sheet.showTab(start);
  }
}

/** Run a change against the API, then refresh everything. */
async function mutate(fn, done) {
  try {
    await fn();
    await load({ entering: false });
    state.rev = 0; // force the next poll to refetch, in case another screen raced us
    done?.();
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) {
      toast('Enter the PIN again to keep making changes.');
      sheet?.close();
    } else {
      toast(e.message);
    }
  }
}

function moveButtons(i, len) {
  return `<div class="row-actions">
    <button class="icon-btn" data-move="-1" data-press aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${icon('chevron-up')}</button>
    <button class="icon-btn" data-move="1" data-press aria-label="Move down" ${i === len - 1 ? 'disabled' : ''}>${icon('chevron-down')}</button>
  </div>`;
}

function reorderTo(kind, ids, index, delta) {
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(index + delta, 0, moved);
  return mutate(() => api.reorder(kind, next), () => sheet?.showTab(sheet.tab, 'none'));
}

// ---------------------------------------------------------------- people

function peopleView() {
  const view = h('<div></div>');
  const list = h('<div class="list"></div>');
  state.people.forEach((p, i) => {
    const cel = CELEBRATIONS.find((c) => c.id === p.celebration);
    const count = state.chores.filter((c) => c.person_id === p.id).length;
    const row = h(`<div class="row" style="${colorVars(p.color)};--i:${i}">
      <button class="row-main" data-press>
        <span class="row-avatar">${esc(initial(p.name))}</span>
        <span><div class="row-title">${esc(p.name)}</div>
        <div class="row-sub">${count} ${count === 1 ? 'chore' : 'chores'}, celebrates with ${esc(cel?.name.toLowerCase() ?? 'confetti')}</div></span>
      </button>
      ${moveButtons(i, state.people.length)}
    </div>`);
    row.querySelector('.row-main').addEventListener('click', () => sheet.show(personForm(p), { title: `Edit ${p.name}`, dir: 'forward', root: false }));
    row.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () =>
      reorderTo('people', state.people.map((x) => x.id), i, Number(b.dataset.move))));
    list.append(row);
  });
  const add = h(`<button class="add-row" data-press>${icon('plus')} Add a person</button>`);
  add.addEventListener('click', () => sheet.show(personForm(null), { title: 'Add a person', dir: 'forward', root: false }));
  list.append(add);
  view.append(list);
  return view;
}

function personForm(person) {
  const used = new Set(state.people.map((p) => p.color));
  const draft = {
    name: person?.name ?? '',
    color: person?.color ?? (COLORS.find((c) => !used.has(c.hex)) ?? COLORS[0]).hex,
    celebration: person?.celebration ?? 'confetti',
  };

  const view = h(`<div>
    <label class="field"><span class="field-label">Name</span>
      <input class="text-input" maxlength="24" autocomplete="off" autocapitalize="words" placeholder="Name" value="${esc(draft.name)}">
    </label>
    <div class="field"><span class="field-label">Color</span>
      <div class="swatches" role="radiogroup" aria-label="Color">
        ${COLORS.map((c) => `<button class="swatch" role="radio" data-color="${c.hex}" style="--sw:${c.hex};color:${onColor(c.hex)}" aria-label="${c.name}" data-press>${icon('check')}</button>`).join('')}
      </div>
    </div>
    <div class="field"><span class="field-label">Celebration when a chore is checked off</span>
      <div class="choice-grid" role="radiogroup" aria-label="Celebration">
        ${CELEBRATIONS.map((c) => `<button class="choice" role="radio" data-cel="${c.id}" data-press>${icon(c.icon)}<span>${c.name}</span></button>`).join('')}
      </div>
    </div>
    <p class="hint">Tap a celebration to see it.</p>
    <div class="sheet-foot">
      ${person ? `<button class="btn btn-danger" data-act="delete" data-press>${icon('trash-2')} Remove</button>` : ''}
      <span class="spacer"></span>
      <button class="btn btn-color" data-act="save" data-press>${icon('check')} ${person ? 'Save' : 'Add person'}</button>
    </div>
  </div>`);

  const input = view.querySelector('input');
  const save = view.querySelector('[data-act="save"]');
  const paint = () => {
    view.setAttribute('style', colorVars(draft.color));
    view.querySelectorAll('[data-color]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === draft.color)));
    view.querySelectorAll('[data-cel]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.cel === draft.celebration)));
    save.disabled = !draft.name.trim();
  };
  input.addEventListener('input', () => { draft.name = input.value; paint(); });
  view.querySelectorAll('[data-color]').forEach((b) => b.addEventListener('click', () => { draft.color = b.dataset.color; paint(); }));
  view.querySelectorAll('[data-cel]').forEach((b) => b.addEventListener('click', () => {
    draft.celebration = b.dataset.cel;
    paint();
    const r = b.getBoundingClientRect();
    celebrate(draft.celebration, { x: r.left + r.width / 2, y: r.top + r.height / 2, color: draft.color });
  }));
  save.addEventListener('click', () => mutate(
    () => (person ? api.updatePerson(person.id, draft) : api.createPerson(draft)),
    () => { sheet?.back(); toast(person ? 'Saved' : `${draft.name.trim()} added`); },
  ));
  armDelete(view.querySelector('[data-act="delete"]'), `Tap again to remove ${person?.name}`, () => mutate(
    () => api.deletePerson(person.id),
    () => { sheet?.back(); toast(`${person.name} removed`); },
  ));
  paint();
  if (!person) setTimeout(() => input.focus(), 450);
  return view;
}

/** Two-tap destructive button: the first tap asks, the second does it. */
function armDelete(btn, confirmText, action) {
  if (!btn) return;
  const original = btn.innerHTML;
  let armed = false;
  let timer;
  btn.addEventListener('click', () => {
    if (armed) { clearTimeout(timer); action(); return; }
    armed = true;
    btn.innerHTML = `${icon('trash-2')} ${esc(confirmText)}`;
    timer = setTimeout(() => { armed = false; btn.innerHTML = original; }, 3000);
  });
}

// ---------------------------------------------------------------- chores

function choresView() {
  const view = h('<div></div>');
  if (!state.people.length) {
    view.append(h('<p class="hint" style="margin:0">Add a person first, then give them chores.</p>'));
    return view;
  }
  const add = h(`<button class="add-row" data-press>${icon('plus')} Add a chore</button>`);
  add.addEventListener('click', () => sheet.show(choreForm(null), { title: 'Add a chore', dir: 'forward', root: false }));
  view.append(add);

  let n = 0;
  for (const person of state.people) {
    const chores = state.chores.filter((c) => c.person_id === person.id);
    const group = h(`<div class="list" style="${colorVars(person.color)}">
      <div class="list-group-title"><span class="chip-dot"></span>${esc(person.name)}</div>
    </div>`);
    if (!chores.length) group.append(h('<p class="hint" style="margin:0 0 0 28px">No chores yet</p>'));
    chores.forEach((c, i) => {
      const row = h(`<div class="row" style="--i:${n++}">
        <button class="row-main" data-press>
          <span class="row-icon">${icon(c.icon)}</span>
          <span style="min-width:0"><div class="row-title">${esc(c.title)}</div><div class="row-sub">${daysLabel(c.days)}</div></span>
        </button>
        ${moveButtons(i, chores.length)}
      </div>`);
      row.querySelector('.row-main').addEventListener('click', () => sheet.show(choreForm(c), { title: 'Edit chore', dir: 'forward', root: false }));
      row.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () =>
        reorderTo('chores', chores.map((x) => x.id), i, Number(b.dataset.move))));
      group.append(row);
    });
    view.append(group);
  }
  return view;
}

function choreForm(chore) {
  const draft = {
    title: chore?.title ?? '',
    icon: chore?.icon ?? 'sparkles',
    days: chore?.days ?? EVERY_DAY,
    people: new Set(chore ? [chore.person_id] : state.people.length === 1 ? [state.people[0].id] : []),
  };

  const view = h(`<div>
    <label class="field"><span class="field-label">Chore</span>
      <input class="text-input" maxlength="60" autocomplete="off" placeholder="Make your bed" value="${esc(draft.title)}">
    </label>
    <div class="field"><span class="field-label">${chore ? 'Who does it' : 'Who does it (pick one or more)'}</span>
      <div class="chips" role="${chore ? 'radiogroup' : 'group'}">
        ${state.people.map((p) => `<button class="chip" role="${chore ? 'radio' : 'checkbox'}" data-person="${p.id}" style="${colorVars(p.color)}" data-press><span class="chip-dot"></span>${esc(p.name)}</button>`).join('')}
      </div>
    </div>
    <div class="field"><span class="field-label">Which days</span>
      <div class="chips">
        ${DAYS.map((d, i) => `<button class="chip chip-day" role="checkbox" data-day="${i}" data-press>${d}</button>`).join('')}
      </div>
      <div class="segmented" style="align-self:flex-start">
        <button data-preset="${EVERY_DAY}" data-press>Every day</button>
        <button data-preset="${WEEKDAYS}" data-press>Weekdays</button>
        <button data-preset="${WEEKENDS}" data-press>Weekends</button>
      </div>
    </div>
    <div class="field">
      <div class="field-head">
        <span class="field-label">Icon</span>
        <span class="icon-filter-note" aria-live="polite"></span>
        <button class="link-btn" data-act="toggle-icons" data-press hidden></button>
      </div>
      <div class="icon-grid" role="radiogroup" aria-label="Icon"></div>
    </div>
    <div class="sheet-foot">
      ${chore ? `<button class="btn btn-danger" data-act="delete" data-press>${icon('trash-2')} Delete</button>` : ''}
      <span class="spacer"></span>
      <button class="btn btn-color" data-act="save" data-press>${icon('check')} ${chore ? 'Save' : 'Add chore'}</button>
    </div>
  </div>`);

  const input = view.querySelector('input');
  const save = view.querySelector('[data-act="save"]');
  const paint = () => {
    const firstPerson = personById([...draft.people][0]);
    const c = firstPerson?.color ?? '#687088';
    view.setAttribute('style', colorVars(c));
    view.querySelectorAll('[data-person]').forEach((b) => b.setAttribute('aria-checked', String(draft.people.has(Number(b.dataset.person)))));
    view.querySelectorAll('[data-day]').forEach((b) => {
      b.setAttribute('aria-checked', String(Boolean(draft.days & (1 << Number(b.dataset.day)))));
    });
    view.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.preset) === draft.days)));
    view.querySelectorAll('.icon-choice').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.icon === draft.icon)));
    save.disabled = !draft.title.trim() || !draft.people.size || !draft.days;
  };

  // ---- icon picker: narrowed to icons that fit the title, with "Show all" to undo
  const grid = view.querySelector('.icon-grid');
  const note = view.querySelector('.icon-filter-note');
  const toggleBtn = view.querySelector('[data-act="toggle-icons"]');
  let showAll = false;
  let iconTouched = Boolean(chore); // editing keeps the chosen icon; a new chore follows its title
  let gridKey = '';

  const renderIcons = () => {
    const matches = iconsForTitle(draft.title);
    if (!iconTouched && matches.length) draft.icon = matches[0];

    const filtering = matches.length > 0 && !showAll;
    let names = filtering ? matches : CHORE_ICONS.map((ic) => ic.name);
    if (filtering && !names.includes(draft.icon)) names = [draft.icon, ...names]; // keep the current pick visible

    toggleBtn.hidden = matches.length === 0;
    toggleBtn.innerHTML = showAll ? `Show matches (${matches.length})` : `${icon('list-checks')} Show all`;
    note.textContent = filtering ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} for “${draft.title.trim()}”` : '';

    const key = names.join(',');
    if (key !== gridKey) {
      gridKey = key;
      grid.innerHTML = names.map((n, i) => `<button class="icon-choice" role="radio" data-icon="${esc(n)}" style="--i:${Math.min(i, 20)}"
        aria-label="${esc(n.replace(/-\d+$/, '').replace(/-/g, ' '))}" data-press>${icon(n)}</button>`).join('');
    }
    grid.querySelectorAll('.icon-choice').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.icon === draft.icon)));
  };

  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.icon-choice');
    if (!b) return;
    draft.icon = b.dataset.icon;
    iconTouched = true;
    paint();
  });
  toggleBtn.addEventListener('click', () => { showAll = !showAll; renderIcons(); });

  let iconTimer;
  input.addEventListener('input', () => {
    draft.title = input.value;
    paint();
    clearTimeout(iconTimer);
    iconTimer = setTimeout(renderIcons, 140);
  });
  view.querySelectorAll('[data-person]').forEach((b) => b.addEventListener('click', () => {
    const id = Number(b.dataset.person);
    if (chore) draft.people = new Set([id]);
    else if (draft.people.has(id)) draft.people.delete(id);
    else draft.people.add(id);
    paint();
  }));
  view.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { draft.days ^= 1 << Number(b.dataset.day); paint(); }));
  view.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { draft.days = Number(b.dataset.preset); paint(); }));

  save.addEventListener('click', () => {
    const payload = { title: draft.title, icon: draft.icon, days: draft.days };
    mutate(
      () => (chore
        ? api.updateChore(chore.id, { ...payload, person_id: [...draft.people][0] })
        : api.createChores({ ...payload, person_ids: [...draft.people] })),
      () => { sheet?.back(); toast(chore ? 'Saved' : 'Chore added'); },
    );
  });
  armDelete(view.querySelector('[data-act="delete"]'), 'Tap again to delete', () => mutate(
    () => api.deleteChore(chore.id),
    () => { sheet?.back(); toast('Chore deleted'); },
  ));

  renderIcons();
  paint();
  if (!chore) setTimeout(() => input.focus(), 450);
  return view;
}

// ---------------------------------------------------------------- this screen

function deviceView() {
  const theme = document.documentElement.dataset.theme || 'auto';
  const view = h(`<div>
    <div class="setting">
      <div class="setting-text"><div class="setting-title">Appearance</div><div class="setting-sub">Auto follows the device’s light and dark setting.</div></div>
      <div class="segmented" role="radiogroup">
        <button role="radio" data-theme="auto" data-press>${icon('sun-moon')} Auto</button>
        <button role="radio" data-theme="light" data-press>${icon('sun')} Light</button>
        <button role="radio" data-theme="dark" data-press>${icon('moon')} Dark</button>
      </div>
    </div>
    <div class="setting">
      <div class="setting-text"><div class="setting-title">Motion</div><div class="setting-sub" data-motion-sub></div></div>
      <div class="segmented" role="radiogroup">
        <button role="radio" data-motion="auto" data-press>${icon('smartphone')} Follow device</button>
        <button role="radio" data-motion="on" data-press>${icon('sparkles')} On</button>
        <button role="radio" data-motion="off" data-press>${icon('pause')} Off</button>
      </div>
    </div>
    <div class="setting">
      <div class="setting-text"><div class="setting-title">Animation quality</div><div class="setting-sub" data-perf-sub></div></div>
      <div class="segmented" role="radiogroup">
        <button role="radio" data-perf="auto" data-press>${icon('gauge')} Auto</button>
        <button role="radio" data-perf="lite" data-press>${icon('feather')} Lighter</button>
        <button role="radio" data-perf="full" data-press>${icon('sparkles')} Full</button>
      </div>
    </div>
    <div class="setting">
      <div class="setting-text"><div class="setting-title">Keep the screen on</div>
        <div class="setting-sub">${'wakeLock' in navigator
          ? 'Stops this screen from locking while the board is open.'
          : 'This device’s iOS version can’t keep the screen on from a web app (it needs iOS 16.4 or later). Set the device’s Settings › Display & Brightness › Auto-Lock to Never instead.'}</div></div>
      ${'wakeLock' in navigator ? '<button class="toggle" role="switch" data-awake aria-label="Keep the screen on"></button>' : ''}
    </div>
    <div class="setting">
      <div class="setting-text"><div class="setting-title">Grown-up PIN</div>
        <div class="setting-sub">${state.hasPin ? 'A PIN is needed to change people and chores. Checking chores off never needs one.' : 'Anyone can change people and chores. Add a PIN to lock that.'}</div></div>
      <div class="setting-actions">
        ${state.hasPin ? `<button class="btn btn-soft" data-pin="remove" data-press>Remove</button>` : ''}
        <button class="btn btn-soft" data-pin="set" data-press>${icon(state.hasPin ? 'lock' : 'lock-open')} ${state.hasPin ? 'Change PIN' : 'Set a PIN'}</button>
      </div>
    </div>
  </div>`);

  const paint = () => {
    const current = document.documentElement.dataset.theme || 'auto';
    view.querySelectorAll('[data-theme]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.theme === current)));
    view.querySelector('[data-awake]')?.setAttribute('aria-checked', String(wakeWanted()));

    const perf = perfChoice();
    view.querySelectorAll('button[data-perf]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.perf === perf)));
    const reason = {
      'older-ios': 'Using lighter animations because this screen runs iOS 15 or older.',
      'few-cores': 'Using lighter animations because this device has a slower processor.',
      'slow-frames': 'Using lighter animations because celebrations were stuttering here.',
    }[perfAutoReason()];
    view.querySelector('[data-perf-sub]').textContent = {
      auto: perfLite() ? reason : 'Full quality now. Switches to lighter animations if celebrations stutter.',
      lite: 'Lower-resolution celebrations with fewer particles, and no background blur. Smoothest on older devices.',
      full: 'Full-resolution celebrations and effects, even on older devices.',
    }[perf];

    const motion = document.documentElement.dataset.motion || 'auto';
    view.querySelectorAll('button[data-motion]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.motion === motion)));
    view.querySelector('[data-motion-sub]').textContent = {
      auto: deviceReducesMotion()
        ? 'The device’s Reduce Motion is on, so everyone gets a calm ripple. Choose On to play each person’s celebration.'
        : 'Plays each person’s celebration. Turns calm if Reduce Motion is switched on for the device.',
      on: 'Always plays each person’s celebration and all animations, even with Reduce Motion on.',
      off: 'Calm ripples instead of celebrations, and minimal animation.',
    }[motion];
  };
  view.querySelectorAll('button[data-motion]').forEach((b) => b.addEventListener('click', () => {
    applyMotion(b.dataset.motion);
    paint();
    const r = b.getBoundingClientRect();
    celebrate('confetti', { x: r.left + r.width / 2, y: r.top + r.height / 2, color: '#3D8BFD' }); // preview
  }));
  view.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => { applyTheme(b.dataset.theme); paint(); }));
  view.querySelectorAll('button[data-perf]').forEach((b) => b.addEventListener('click', () => {
    setPerformanceMode(b.dataset.perf);
    paint();
    const r = b.getBoundingClientRect();
    celebrate('confetti', { x: r.left + r.width / 2, y: r.top + r.height / 2, color: '#3D8BFD' }); // preview
  }));
  view.querySelector('[data-awake]')?.addEventListener('click', () => {
    const on = !wakeWanted();
    try { localStorage.setItem('hh-awake', on ? 'on' : 'off'); } catch { /* ignore */ }
    if (on) requestWakeLock(); else releaseWakeLock();
    paint();
  });
  view.querySelector('[data-pin="set"]').addEventListener('click', async () => {
    const pin = await pinPad({ mode: 'create', title: 'Choose a 4-digit PIN', sub: '' });
    if (!pin) return;
    mutate(() => api.setPin(pin), () => {
      verifiedPin = pin;
      setApiPin(pin);
      toast('PIN saved');
      sheet?.showTab('device', 'none');
    });
  });
  armDelete(view.querySelector('[data-pin="remove"]'), 'Tap again', () => mutate(() => api.setPin(''), () => {
    toast('PIN removed');
    sheet?.showTab('device', 'none');
  }));
  paint();
  return view;
}

// ================================================================ boot

async function boot() {
  try {
    const [sprite, icons] = await Promise.all([
      fetch('assets/icons/lucide-sprite.svg').then((r) => r.text()),
      fetch('assets/icons/chore-icons.json').then((r) => r.json()),
    ]);
    document.getElementById('sprite').innerHTML = sprite;
    CHORE_ICONS = icons;
  } catch { /* icons will be blank, the board still works */ }

  document.getElementById('manage').addEventListener('click', () => openManage());

  tick();
  setInterval(tick, 5000);
  await load({ entering: true });
  outbox.flush().then((ok) => outbox.items.length && setOffline(!ok));

  setInterval(sync, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { sync(); requestWakeLock(); }
  });
  window.addEventListener('online', sync);
  requestWakeLock();
  document.addEventListener('pointerdown', requestWakeLock, { passive: true });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
