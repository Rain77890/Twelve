'use strict';
(() => {
  /* ======================================================================
     Constants & helpers
     ====================================================================== */
  const VERSION = '2.7.1';
  const DB_VERSION = 2;
  const MAX_STEPS = 40;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MON = MONTHS.map((m) => m.slice(0, 3));
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const URL_RE = /^(https?:\/\/)/i;
  const PREFS_KEY = 'twelve.prefs';
  const ACCOUNTS_KEY = 'twelve.accounts';
  const LEGACY_SESSION_KEY = 'twelve.session';
  const RESTORE_PENDING_KEY = 'twelve.restorePending'; // set during a backup restore; drives authoritative cloud re-push (survives interruption)
  const MAX_FILE = 50 * 1024 * 1024;
  const MAX_FILES = 10;
  const MAX_CAT_NAME = 24;

  // Goal categories — six presets; users can add their own in Settings.
  const CATEGORIES = {
    education: { name: 'Education', c: '#5b8cff' },
    fitness:   { name: 'Fitness',   c: '#2fbf71' },
    career:    { name: 'Career',    c: '#b07cf0' },
    personal:  { name: 'Personal',  c: '#e8a93a' },
    finance:   { name: 'Finance',   c: '#12a594' },
    other:     { name: 'Other',     c: '#8a8f98' }
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => crypto.randomUUID();
  const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtLong = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const fmtSize = (n) => (n < 1024 ? plural(n || 0, 'byte') : n < 1048576 ? `${Math.min(1023, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const kindOf = (type = '') => (type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type === 'application/pdf' ? 'pdf' : 'file');
  const safeJSON = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };
  const initials = (name) => (String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).map((p) => p[0]).join('').slice(0, 2).toUpperCase()) || '?';
  const isTyping = (e) => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); };

  // Date fields and lists send "change" for every key pressed in them. This calls `done` only once the
  // user has finished: on leaving the field, pressing Enter, or picking with the mouse.
  function onFinish(el, done) {
    let typing = false;
    el.addEventListener('pointerdown', () => { typing = false; });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { typing = false; done(); return; }
      typing = !(e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')); // those open the calendar or list
    });
    el.addEventListener('change', () => { if (!typing) done(); });
    el.addEventListener('blur', () => { if (document.activeElement === el) return; typing = false; done(); }); // still active = only the window lost focus
  }

  const html = document.documentElement;
  const root = $('#root');
  const sheetHost = $('#sheet-host');
  const modalHost = $('#modal-host');
  const lightboxHost = $('#lightbox-host');
  const toastHost = $('#toasts');

  const I = (p, cls = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${cls ? `class="${cls}"` : ''}>${p}</svg>`;
  const icons = {
    check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    plus: I('<path d="M12 5v14M5 12h14"/>'),
    lock: I('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 'i-lock'),
    x: I('<path d="M6 6l12 12M18 6L6 18"/>'),
    trash: I('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>'),
    flag: I('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
    alert: I('<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>'),
    upload: I('<path d="M12 16V4M7 9l5-5 5 5M5 16v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/>'),
    file: I('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
    left: I('<path d="M15 6l-6 6 6 6"/>'),
    right: I('<path d="M9 6l6 6-6 6"/>'),
    chevUpDown: I('<path d="M8 9l4-4 4 4M8 15l4 4 4-4"/>'),
    logout: I('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>'),
    eye: I('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    eyeOff: I('<path d="M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
    clock: I('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    calendar: I('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    grid: I('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'),
    settings: I('<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    mic: I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
    stop: I('<rect x="7" y="7" width="10" height="10" rx="2"/>'),
    shield: I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
    camera: I('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>'),
    undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
    mail: I('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/>'),
    userPlus: I('<circle cx="10" cy="8" r="4"/><path d="M3 20a7 7 0 0 1 14 0M19 8v6M16 11h6"/>'),
    target: I('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>'),
    pipette: I('<path d="M14 6l4 4M17.5 3.5a2.1 2.1 0 0 1 3 3L9 18l-4 1 1-4z"/>'),
    sparkle: I('<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z"/>'),
    quote: I('<path d="M7 7h4v4c0 2.5-1.5 4-4 4.5M13 7h4v4c0 2.5-1.5 4-4 4.5" transform="translate(0 0)"/>'),
    refresh: I('<path d="M4 9a8 8 0 0 1 13.5-3L20 8M20 4v4h-4M20 15a8 8 0 0 1-13.5 3L4 16M4 20v-4h4"/>'),
    list: I('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'),
    listCheck: I('<path d="M11 6h9M11 12h9M11 18h9M3.5 6.2l1.3 1.3 2.2-2.6M3.5 17.2l1.3 1.3 2.2-2.6"/>'),
    chart: I('<path d="M4 20V4M4 20h16M8 20v-6M13 20V9M18 20v-9"/>'),
    archive: I('<rect x="3" y="4" width="18" height="4" rx="1.5"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/>'),
    tag: I('<path d="M4 4h7l9 9-7 7-9-9z"/><circle cx="8.5" cy="8.5" r="1.3"/>'),
    link: I('<path d="M10 14a4 4 0 0 0 6 .5l2.5-2.5a4 4 0 0 0-5.7-5.7L11.5 7.6M14 10a4 4 0 0 0-6-.5L5.5 12a4 4 0 0 0 5.7 5.7l1.3-1.3"/>'),
    trophy: I('<path d="M7 4h10v4a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M9 16h6M8 20h8M12 16v4"/>'),
    layers: I('<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5"/>'),
    plan: I('<rect x="3" y="4" width="18" height="17" rx="2.5"/><path d="M3 9h18M8 2v4M16 2v4M8 14h4M8 17h7"/>'),
    repeat: I('<path d="M17 2l3 3-3 3M3 11V9a4 4 0 0 1 4-4h13M7 22l-3-3 3-3M21 13v2a4 4 0 0 1-4 4H4"/>'),
    flame: I('<path d="M12 3c1 3 4 4 4 8a4 4 0 0 1-8 0c0-1 .5-2 1-2.5C8 11 7 12 7 14a5 5 0 0 0 10 0c0-4-3-6-5-11z"/>'),
    book: I('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM19 3v18M8 7h7M8 11h7"/>'),
    pencil: I('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 5l4 4"/>')
  };
  const LOGO = '<svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="6.5"/><path d="M7.5 12.4l3 3 6-6.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ======================================================================
     Preferences (per device) — background, accent, motion
     ====================================================================== */
  const THEMES = {
    midnight: { name: 'Midnight', bg: '#0b0c10' },
    graphite: { name: 'Graphite', bg: '#111113' },
    ocean: { name: 'Ocean', bg: '#08121b' },
    forest: { name: 'Forest', bg: '#0a1310' },
    plum: { name: 'Plum', bg: '#130d18' },
    ember: { name: 'Ember', bg: '#160f0b' },
    paper: { name: 'Paper', bg: '#f5f5f3' },
    mist: { name: 'Mist', bg: '#eef1f6' }
  };
  const ACCENTS = {
    indigo: { name: 'Indigo', c: '#6e79f2' },
    blue: { name: 'Blue', c: '#3a86f5' },
    teal: { name: 'Teal', c: '#12a594' },
    green: { name: 'Green', c: '#2c9f5e' },
    amber: { name: 'Amber', c: '#e2961c' },
    rose: { name: 'Rose', c: '#e8466a' },
    violet: { name: 'Violet', c: '#9b5de5' }
  };
  const WEB = !!window.twelve?.web; // the website (web/bridge.js) rather than the Windows app
  const DEFAULT_SHORTCUTS = { newGoal: 'n', voice: 'v', settings: ',' };
  const DEFAULT_PREFS = { theme: 'midnight', customBg: '#15161c', accent: 'indigo', customAccent: '#6e79f2', ambient: true, celebrate: true, reduceMotion: false, voiceAutoAdd: false, customCats: [], customThemes: [], defaultCategory: '', remindDeadlines: true, notifyHabits: true, cloudSync: WEB, shortcuts: { ...DEFAULT_SHORTCUTS } };
  let P = { ...DEFAULT_PREFS, ...safeJSON(localStorage.getItem(PREFS_KEY), {}) };
  if (!THEMES[P.theme] && P.theme !== 'custom') P.theme = DEFAULT_PREFS.theme;
  if (P.accent !== 'custom' && !ACCENTS[P.accent]) P.accent = DEFAULT_PREFS.accent;
  if (!Array.isArray(P.customCats)) P.customCats = [];
  if (!Array.isArray(P.customThemes)) P.customThemes = [];
  P.shortcuts = { ...DEFAULT_SHORTCUTS, ...(P.shortcuts || {}) };

  // Categories = presets + the user's custom ones. Returned as { id: {name, c, custom} }.
  function allCats() {
    const out = {};
    for (const [id, c] of Object.entries(CATEGORIES)) out[id] = { ...c };
    for (const c of P.customCats) if (c && c.id && c.name) out[c.id] = { name: c.name, c: c.c || '#8a8f98', custom: true };
    return out;
  }
  const catOf = (g) => { const all = allCats(); const id = g && g.category; return id && all[id] ? { id, ...all[id] } : null; };
  function catChip(g, mini) {
    const c = catOf(g);
    if (!c) return '';
    return `<span class="cat-chip ${mini ? 'mini' : ''}" style="--cc:${c.c}" title="${esc(c.name)}"><i></i>${mini ? '' : esc(c.name)}</span>`;
  }

  function luminance(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  const currentBg = () => (P.theme === 'custom' ? P.customBg : (THEMES[P.theme] ? THEMES[P.theme].bg : DEFAULT_PREFS.customBg));
  const currentAccent = () => (P.accent === 'custom' ? (P.customAccent || DEFAULT_PREFS.customAccent) : (ACCENTS[P.accent] ? ACCENTS[P.accent].c : ACCENTS.indigo.c));
  function applyPrefs() {
    const bg = currentBg();
    const mode = luminance(bg) > 0.4 ? 'light' : 'dark';
    const accent = currentAccent();
    html.dataset.mode = mode;
    html.dataset.ambient = P.ambient ? 'on' : 'off';
    html.dataset.motion = P.reduceMotion ? 'reduce' : 'full';
    html.style.setProperty('--bg', bg);
    html.style.setProperty('--accent', accent);
    html.style.setProperty('--accent-fg', luminance(accent) > 0.5 ? '#111' : '#fff');
    window.twelve?.setTitleBar?.({ symbolColor: mode === 'dark' ? '#c8c8cc' : '#3b3b42', background: bg });
  }
  function savePrefs() {
    localStorage.setItem(PREFS_KEY, JSON.stringify(P));
    applyPrefs();
  }
  applyPrefs();

  /* ======================================================================
     Known accounts on this device (for switching)
     ====================================================================== */
  const getAccounts = () => safeJSON(localStorage.getItem(ACCOUNTS_KEY), []).filter((a) => a && a.email);
  function rememberAccount(u) {
    const list = getAccounts().filter((a) => a.email !== u.email);
    list.unshift({ email: u.email, name: u.name, last: Date.now() });
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list.slice(0, 8)));
  }
  function forgetAccount(email) {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(getAccounts().filter((a) => a.email !== email)));
  }

  /* ======================================================================
     Storage (IndexedDB — goals & proofs persist on this device)
     ====================================================================== */
  let dbPromise;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open('twelve', DB_VERSION);
        r.onupgradeneeded = (ev) => {
          const d = r.result;
          const old = ev.oldVersion || 0;
          // v1 — original stores. Existing goals/proofs are preserved; new goal
          // fields (category, deadline) are optional and added lazily in code.
          if (old < 1) {
            d.createObjectStore('users', { keyPath: 'email' });
            d.createObjectStore('goals', { keyPath: 'id' }).createIndex('email', 'email');
            d.createObjectStore('proofs', { keyPath: 'id' }).createIndex('goalId', 'goalId');
          }
          // v2 — additive stores for habits & monthly reflections (used by later
          // stages). No existing data is read or modified.
          if (old < 2) {
            if (!d.objectStoreNames.contains('habits')) d.createObjectStore('habits', { keyPath: 'id' }).createIndex('email', 'email');
            if (!d.objectStoreNames.contains('reflections')) d.createObjectStore('reflections', { keyPath: 'id' }).createIndex('email', 'email');
          }
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return dbPromise;
  }
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  async function dbByIndex(store, index, val) { return reqP((await db()).transaction(store).objectStore(store).index(index).getAll(val)); }
  async function dbAll(store) { return reqP((await db()).transaction(store).objectStore(store).getAll()); }
  const blobToBase64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
  const base64ToBlob = (b64, type) => { const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: type || 'application/octet-stream' }); };
  async function dbWrite(stores, fn) {
    const t = (await db()).transaction(stores, 'readwrite');
    try { fn(t); } catch (ex) { t.abort(); throw ex; } // all or nothing
    return txDone(t);
  }
  async function deleteLocalData(email) {
    const goals = await dbByIndex('goals', 'email', email);
    const proofLists = await Promise.all(goals.map((g) => dbByIndex('proofs', 'goalId', g.id)));
    await dbWrite(['goals', 'proofs'], (t) => {
      proofLists.flat().forEach((p) => t.objectStore('proofs').delete(p.id));
      goals.forEach((g) => t.objectStore('goals').delete(g.id));
    });
    Celebrated.forget(email);
  }

  /* ======================================================================
     Auth — Firebase Authentication with email verification
     ====================================================================== */
  const FB = window.TwelveAuth;
  const FB_CONFIG = window.TWELVE_FIREBASE_CONFIG || {};
  let auth = null;
  if (FB && FB_CONFIG.apiKey && FB_CONFIG.projectId) {
    try { auth = FB.init(FB_CONFIG); } catch (ex) { console.error('Firebase init failed', ex); }
  }

  const AUTH_ERRORS = {
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a stronger password (at least 8 characters).',
    'auth/missing-password': 'Enter your password.',
    'auth/invalid-credential': 'That email and password don’t match.',
    'auth/invalid-login-credentials': 'That email and password don’t match.',
    'auth/wrong-password': 'That email and password don’t match.',
    'auth/user-not-found': 'That email and password don’t match.',
    'auth/user-mismatch': 'That password belongs to a different account.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/requires-recent-login': 'For your security, sign in again and retry.',
    'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
    'auth/network-request-failed': 'Can’t reach the server. Check your internet connection.',
    'auth/operation-not-allowed': 'Email/password sign-in isn’t enabled in the Firebase project.',
    'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'The Firebase API key in firebase-config.js isn’t valid.',
    'auth/invalid-api-key': 'The Firebase API key in firebase-config.js isn’t valid.'
  };
  function authMessage(ex) {
    if (ex && ex.code && AUTH_ERRORS[ex.code]) return AUTH_ERRORS[ex.code];
    if (ex && ex.code) return `Something went wrong (${ex.code.replace('auth/', '')}). Try again.`;
    return (ex && ex.message) || 'Something went wrong. Try again.';
  }
  const persistenceFor = (remember) => (remember ? FB.indexedDBLocalPersistence : FB.browserSessionPersistence);

  async function signUp({ name, email, password, remember }) {
    email = email.trim().toLowerCase();
    if (!name.trim()) throw new Error('Tell us your name.');
    if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.');
    if (password.length < 8) throw new Error('Use at least 8 characters for your password.');
    await FB.setPersistence(auth, persistenceFor(remember));
    S.pendingName = name.trim();
    const cred = await FB.createUserWithEmailAndPassword(auth, email, password);
    try { await FB.updateProfile(cred.user, { displayName: name.trim() }); } catch (ex) { console.warn(ex); }
    try {
      await FB.sendEmailVerification(cred.user);
      S.verifySentAt = Date.now();
    } catch (ex) {
      toast(authMessage(ex), 'err');
    }
    if (S.screen === 'verify') renderVerify(cred.user);
  }
  async function signIn({ email, password, remember }) {
    email = email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.');
    if (!password) throw new Error('Enter your password.');
    await FB.setPersistence(auth, persistenceFor(remember));
    await FB.signInWithEmailAndPassword(auth, email, password);
    // onAuthStateChanged routes to the app or the verification screen.
  }

  /* ======================================================================
     State & time rules
     ====================================================================== */
  const S = {
    user: null,
    year: new Date().getFullYear(),
    goals: [],
    habits: [],
    reflections: [],
    view: 'overview',     // overview | goals | planner | insights | habits | archive | settings
    open: null,           // month index of open sheet
    detailId: null,       // goal id of open detail page
    filter: { cat: 'all', status: 'all' }, // Goals page filters
    menu: false,
    animate: true,
    proofCache: new Map(), // goalId -> [{...proof, url}]
    authMode: 'signin',
    screen: 'boot',       // boot | auth | verify | app
    verifySentAt: 0,
    pendingName: '',
    prefillEmail: '',
    booted: false,
    voiceEngine: localStorage.getItem('twelve.voiceEngine') || '',
    newGoalId: null,
    filled: null,         // "year-month" whose bar has just gained a segment, while rendering it
    quote: null,
    quoteBusy: false
  };

  function monthStatus(year, m, now = new Date()) {
    const cy = now.getFullYear(), cm = now.getMonth();
    if (year === cy && m === cm) return 'current';
    if (year < cy || (year === cy && m < cm)) return 'past';
    return 'future';
  }
  const goalsFor = (year, m) => S.goals.filter((g) => g.year === year && g.month === m).sort((a, b) => a.createdAt - b.createdAt);
  function daysLeft(year, m) {
    return new Date(year, m + 1, 0).getDate() - new Date().getDate() + 1;
  }
  const daysLeftText = (n) => (n === 1 ? 'Last day' : `${n} days left`);

  // Steps (checklist) — a goal can be broken into smaller steps that must all be
  // ticked before the goal itself can be completed.
  const goalSteps = (g) => (Array.isArray(g && g.steps) ? g.steps : []);
  const stepsDone = (g) => goalSteps(g).filter((s) => s.done).length;
  const hasSteps = (g) => goalSteps(g).length > 0;
  const allStepsDone = (g) => { const s = goalSteps(g); return s.length > 0 && s.every((x) => x.done); };
  // A goal can be completed only when every step is ticked AND every prerequisite goal is done.
  // Proof is optional, so a finished goal is only "proven" when files were attached.
  const hasProof = (g) => (g.proofCount || 0) > 0;
  const canProve = (g) => (!hasSteps(g) || allStepsDone(g)) && depsMet(g);

  // Deadlines (optional, stored as a local end-of-day timestamp).
  // Single source of truth: whole-day difference by LOCAL CALENDAR DATE (not elapsed hours),
  // so the stored time-of-day is irrelevant and midnight/DST/month/year boundaries are exact.
  // 0 = due today, 1 = tomorrow, -1 = yesterday (overdue). `now` is injectable for tests.
  function deadlineDays(ts, now) {
    const d = new Date(ts); d.setHours(0, 0, 0, 0);
    const t = new Date(now == null ? Date.now() : now); t.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - t.getTime()) / 86400000); // round absorbs 23/25h DST days
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const toDateInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const fromDateInput = (v) => { if (!v) return null; const [y, mo, da] = v.split('-').map(Number); if (!y) return null; return new Date(y, mo - 1, da, 23, 59, 59, 999).getTime(); };
  // A deadline must fall within the goal's own month. Goals saved before this rule may break it:
  // they are flagged for the user to fix (never changed for them) and are not treated as due or overdue.
  const deadlineFits = (ts, year, month) => { const d = new Date(ts); return d.getFullYear() === year && d.getMonth() === month; };
  const deadlineOK = (g) => !!g.deadline && deadlineFits(g.deadline, g.year, g.month);
  const deadlineMisfit = (g) => !g.done && !!g.deadline && !deadlineOK(g);
  const deadlineRule = (year, month) => `The deadline must be in ${MONTHS[month]} ${year}. Pick a date in that month, or clear it.`;
  const isOverdue = (g) => !g.done && deadlineOK(g) && deadlineDays(g.deadline) < 0;
  const isDueSoon = (g) => !g.done && deadlineOK(g) && monthStatus(g.year, g.month) === 'current' && deadlineDays(g.deadline) >= 0 && deadlineDays(g.deadline) <= 3;
  const needsDeadlineFix = (g) => deadlineMisfit(g) && monthStatus(g.year, g.month) !== 'past';
  function deadlineText(g) {
    if (!g.deadline) return '';
    if (g.done) return `Due ${fmtDate(g.deadline)}`;
    if (!deadlineOK(g)) return `Deadline ${fmtDate(g.deadline)} is outside ${MONTHS[g.month]}`;
    const n = deadlineDays(g.deadline);
    if (n < 0) return `Overdue by ${plural(-n, 'day')}`;
    if (n === 0) return 'Due today';
    if (n === 1) return 'Due tomorrow';
    return `Due in ${plural(n, 'day')}`;
  }

  // Links attached to a goal as additional proof (URLs).
  const goalLinks = (g) => (Array.isArray(g && g.links) ? g.links : []);

  // Year-scoped analytics.
  const yearGoals = (year) => S.goals.filter((g) => g.year === year);
  function monthStats(year, m) {
    const gs = goalsFor(year, m);
    const done = gs.filter((g) => g.done).length;
    const missed = gs.filter((g) => !g.done && monthStatus(g.year, g.month) === 'past').length;
    return { total: gs.length, done, missed, rate: gs.length ? Math.round((done / gs.length) * 100) : 0 };
  }
  function yearStats(year) {
    const gs = yearGoals(year);
    const done = gs.filter((g) => g.done).length;
    const missed = gs.filter((g) => !g.done && monthStatus(g.year, g.month) === 'past').length;
    const awaiting = gs.filter((g) => !g.done && monthStatus(g.year, g.month) === 'current').length;
    const proofs = gs.reduce((n, g) => n + (g.done ? g.proofCount || 0 : 0), 0);
    return { total: gs.length, done, missed, awaiting, proofs, rate: gs.length ? Math.round((done / gs.length) * 100) : 0 };
  }
  /* ---------- Month progress & streaks (always worked out from the goals, never stored) ---------- */
  function monthProgress(year, m) {
    const { total, done } = monthStats(year, m);
    return { total, done, left: total - done, complete: total > 0 && done === total };
  }
  // Consecutive fully completed months. Months without goals are skipped, and so is the current
  // month until it's complete. A past month with unfinished goals ends the run.
  function monthStreak() {
    const now = new Date(), current = now.getFullYear() * 12 + now.getMonth();
    const months = new Map();
    for (const g of S.goals) {
      const k = g.year * 12 + g.month;
      if (k <= current) months.set(k, (months.has(k) ? months.get(k) : true) && !!g.done);
    }
    let cur = 0, best = 0;
    for (const k of [...months.keys()].sort((a, b) => a - b)) {
      if (months.get(k)) best = Math.max(best, ++cur);
      else if (k !== current) cur = 0;
    }
    return { cur, best };
  }
  // One segment per goal, the completed ones first. S.filled marks the one that has just been filled.
  function monthBarHTML(year, m) {
    const p = monthProgress(year, m);
    if (!p.total) return '';
    const fresh = S.filled === `${year}-${m}` ? p.done - 1 : -1;
    return `
      <div class="mbar-row">
        <div class="mbar ${p.complete ? 'complete' : ''} ${p.total > 15 ? 'many' : ''}" role="progressbar" aria-label="${MONTHS[m]} goals completed" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}" aria-valuetext="${p.done} of ${plural(p.total, 'goal')} completed">${Array.from({ length: p.total }, (_, i) => `<i class="${i < p.done ? 'on' : ''} ${i === fresh ? 'fresh' : ''}"></i>`).join('')}</div>
        <span class="mbar-n" aria-hidden="true">${p.done} of ${p.total}</span>
      </div>`;
  }
  function streakHTML() {
    const { cur, best } = monthStreak();
    return `<div class="streak ${cur ? 'on' : ''}">${icons.flame}<strong>${cur ? `${cur} month streak` : 'No month streak yet'}</strong><span>${best ? `Best: ${plural(best, 'month')}` : 'Complete every goal in a month to start one.'}</span></div>`;
  }
  const completeBadge = () => `<span class="pill pill-success month-badge">${icons.trophy}Month complete</span>`;

  // Which months have had their big celebration, per account: { email: { '2026-06': time } }. Months are
  // only ever added, so merging with the cloud or a backup can't bring a celebration back.
  const Celebrated = {
    KEY: 'twelve.celebrated',
    id: (year, m) => `${year}-${pad2(m + 1)}`,
    all() { return safeJSON(localStorage.getItem(this.KEY), {}); },
    mine() { return this.all()[S.user.email] || {}; },
    has(year, m) { return !!this.mine()[this.id(year, m)]; },
    // Adds the ones not known yet and returns them.
    add(ids) {
      const mine = { ...this.mine() }, added = [...new Set(ids)].filter((id) => /^\d{4}-\d\d$/.test(id) && !mine[id]);
      added.forEach((id) => { mine[id] = Date.now(); });
      localStorage.setItem(this.KEY, JSON.stringify({ ...this.all(), [S.user.email]: mine }));
      return added;
    },
    completeMonths() { return [...new Set(S.goals.map((g) => this.id(g.year, g.month)))].filter((id) => monthProgress(+id.slice(0, 4), +id.slice(5) - 1).complete); },
    // First start with this feature: months that are already complete are not celebrated later.
    init() { if (!this.all()[S.user.email]) this.add(this.completeMonths()); },
    forget(email) { const all = this.all(); delete all[email]; localStorage.setItem(this.KEY, JSON.stringify(all)); },
    push(ids) { return Promise.all(ids.map((id) => window.TwelveDB.set([...Sync.path('celebrations'), id], { id, updatedAt: this.mine()[id] || Date.now() }))); },
    async sync() {
      const gen = Sync.gen, email = S.user.email;
      const cloud = (await window.TwelveDB.getAll(Sync.path('celebrations'))).map((d) => d.id);
      if (gen !== Sync.gen || !S.user || S.user.email !== email) return;
      this.add(cloud);
      await this.push(Object.keys(this.mine()).filter((id) => !cloud.includes(id)));
    }
  };

  function bestMonth(year) {
    let best = null;
    for (let m = 0; m < 12; m++) {
      const s = monthStats(year, m);
      if (s.total >= 1 && s.done >= 1) {
        const score = s.done * 100 + s.rate;
        if (!best || score > best.score) best = { m, score, ...s };
      }
    }
    return best;
  }
  function categoryBreakdown(year) {
    const map = {};
    for (const g of yearGoals(year)) {
      const id = g.category && allCats()[g.category] ? g.category : '__none';
      (map[id] = map[id] || { total: 0, done: 0 });
      map[id].total++;
      if (g.done) map[id].done++;
    }
    return map;
  }

  /* ---------- Habits ---------- */
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const HABIT_COLORS = ['#2fbf71', '#5b8cff', '#b07cf0', '#e8a93a', '#12a594', '#e8466a', '#6e79f2'];
  const dayKey = (d) => toDateInput((d instanceof Date ? d : new Date(d)).getTime());
  const todayKey = () => dayKey(new Date());
  const activeHabits = () => S.habits.filter((h) => !h.archived).sort((a, b) => a.createdAt - b.createdAt);
  const habitsDueCount = () => activeHabits().filter((h) => dueToday(h) && !doneToday(h)).length;
  const habitLog = (h) => (h && h.log && typeof h.log === 'object' ? h.log : {});
  function scheduledOn(h, date) {
    const sch = h.schedule || { type: 'daily' };
    if (sch.type === 'weekly') return Array.isArray(sch.days) && sch.days.includes(date.getDay());
    return true; // daily
  }
  const dueToday = (h) => scheduledOn(h, new Date());
  const doneToday = (h) => !!habitLog(h)[todayKey()];
  function habitStreak(h) {
    const log = habitLog(h);
    let streak = 0, first = true;
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const floor = (h.createdAt || Date.now()) - 2 * 86400000;
    while (d.getTime() >= floor) {
      if (scheduledOn(h, d)) {
        if (log[dayKey(d)]) streak++;
        else if (!(first && dayKey(d) === todayKey())) break; // today-not-yet-done doesn't break
      }
      d.setDate(d.getDate() - 1);
      first = false;
    }
    return streak;
  }
  function habitStats(h) {
    const log = habitLog(h);
    let best = 0, cur = 0, scheduled = 0, done = 0;
    const start = new Date(h.createdAt || Date.now()); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setHours(0, 0, 0, 0);
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      if (!scheduledOn(h, d)) continue;
      scheduled++;
      if (log[dayKey(d)]) { done++; cur++; best = Math.max(best, cur); } else { cur = 0; }
    }
    return { best, scheduled, done, rate: scheduled ? Math.round((done / scheduled) * 100) : 0 };
  }
  const isWeekdays = (days) => days.length === 5 && [1, 2, 3, 4, 5].every((x) => days.includes(x));
  const scheduleText = (h) => {
    const sch = h.schedule || { type: 'daily' };
    if (sch.type === 'daily') return 'Every day';
    const days = (sch.days || []).slice().sort();
    if (days.length === 7) return 'Every day';
    if (isWeekdays(days)) return 'Weekdays';
    if (days.length === 2 && days.includes(0) && days.includes(6)) return 'Weekends';
    return days.map((d) => DOW[d]).join(', ') || 'No days set';
  };
  // Consistency across all active habits over the last 30 scheduled-day window.
  function habitConsistency() {
    const hs = activeHabits();
    if (!hs.length) return null;
    let scheduled = 0, done = 0;
    const end = new Date(); end.setHours(0, 0, 0, 0);
    const start = new Date(end); start.setDate(start.getDate() - 29);
    for (const h of hs) {
      const log = habitLog(h);
      for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        if (d.getTime() < (h.createdAt || 0) - 86400000) continue;
        if (!scheduledOn(h, d)) continue;
        scheduled++;
        if (log[dayKey(d)]) done++;
      }
    }
    return { scheduled, done, rate: scheduled ? Math.round((done / scheduled) * 100) : 0 };
  }

  /* ---------- Reflections (one per month) ---------- */
  const reflectionId = (year, month) => `${S.user ? S.user.email : ''}:${year}:${month}`;
  const getReflection = (year, month) => S.reflections.find((r) => r.year === year && r.month === month) || null;
  const hasReflectionText = (r) => !!(r && (r.a1 || r.a2 || r.a3 || r.a4));
  const REFLECT_Q = [
    { k: 'a1', q: 'What did you accomplish?', ph: 'Wins big and small…' },
    { k: 'a2', q: 'What didn’t go to plan?', ph: 'Be honest — no judgement.' },
    { k: 'a3', q: 'What did you learn?', ph: 'A lesson, an insight, a habit…' },
    { k: 'a4', q: 'What will you improve next month?', ph: 'One or two concrete changes.' }
  ];

  /* ---------- Twelve Score (50% completion · 30% consistency · 20% reflection) ---------- */
  // Goal "substance" 0.6–1.0: rewards depth (milestones, multiple proofs), not sheer count.
  function goalQuality(g) {
    const steps = goalSteps(g).length;
    const pc = g.proofCount || 1;
    return 0.6 + 0.3 * (Math.min(steps, 4) / 4) + 0.1 * (Math.min(pc - 1, 2) / 2);
  }
  function yearConsistency(year) {
    const hs = activeHabits();
    if (!hs.length) return { scheduled: 0, done: 0 };
    const ys = new Date(year, 0, 1); ys.setHours(0, 0, 0, 0);
    const ye = new Date(year, 11, 31); ye.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = ye < today ? ye : today;
    let scheduled = 0, done = 0;
    for (const h of hs) {
      const logm = habitLog(h); const floor = (h.createdAt || 0) - 86400000;
      for (const d = new Date(ys); d <= end; d.setDate(d.getDate() + 1)) {
        if (d.getTime() < floor) continue;
        if (!scheduledOn(h, d)) continue;
        scheduled++; if (logm[dayKey(d)]) done++;
      }
    }
    return { scheduled, done };
  }
  function computeScore(year) {
    const goals = yearGoals(year);
    // Completion — only goals that are "resolved" (their month ended, or already proven).
    const resolved = goals.filter((g) => monthStatus(g.year, g.month) === 'past' || g.done);
    const proven = resolved.filter((g) => g.done);
    const cRate = resolved.length ? proven.length / resolved.length : 0;
    const quality = proven.length ? proven.reduce((s, g) => s + goalQuality(g), 0) / proven.length : 0;
    const completionVal = cRate * quality;
    // Consistency — habit days kept this year.
    const cons = yearConsistency(year);
    const consVal = cons.scheduled ? cons.done / cons.scheduled : 0;
    // Reflection — closed months that had goals.
    const eligible = [];
    for (let m = 0; m < 12; m++) if (monthStatus(year, m) === 'past' && goalsFor(year, m).length) eligible.push(m);
    const reflected = eligible.filter((m) => hasReflectionText(getReflection(year, m)));
    const reflVal = eligible.length ? reflected.length / eligible.length : 0;

    const pillars = [
      { key: 'completion', label: 'Goal completion', icon: 'target', weight: 50, active: resolved.length > 0, val: completionVal,
        detail: resolved.length ? `${proven.length}/${resolved.length} resolved goals completed · ${Math.round(quality * 100)}% avg substance` : 'No goals have come due yet' },
      { key: 'consistency', label: 'Habit consistency', icon: 'repeat', weight: 30, active: cons.scheduled > 0, val: consVal,
        detail: cons.scheduled ? `${cons.done}/${cons.scheduled} scheduled habit days kept` : 'Add a habit to unlock this pillar' },
      { key: 'reflection', label: 'Monthly reflection', icon: 'book', weight: 20, active: eligible.length > 0, val: reflVal,
        detail: eligible.length ? `${reflected.length}/${eligible.length} closed months reflected on` : 'No closed months to reflect on yet' }
    ];
    const activeW = pillars.reduce((s, p) => s + (p.active ? p.weight : 0), 0);
    const score = activeW ? Math.round(pillars.reduce((s, p) => s + (p.active ? p.weight * p.val : 0), 0) / activeW * 100) : 0;
    pillars.forEach((p) => { p.points = +(p.weight * p.val).toFixed(1); });
    return { score, pillars, activeW, hasData: goals.length > 0, proven };
  }
  const scoreLabel = (s) => (s >= 85 ? 'Excellent' : s >= 70 ? 'Strong' : s >= 55 ? 'Steady' : s >= 40 ? 'Building' : s > 0 ? 'Getting started' : 'No data yet');
  const scoreYears = () => [...new Set(S.goals.map((g) => g.year))].sort((a, b) => b - a);

  /* ---------- Goal dependencies ---------- */
  const goalDeps = (g) => (Array.isArray(g && g.deps) ? g.deps : []);
  const depGoals = (g) => goalDeps(g).map((id) => S.goals.find((x) => x.id === id)).filter(Boolean);
  const depsMet = (g) => depGoals(g).every((d) => d.done);
  const blockedDeps = (g) => depGoals(g).filter((d) => !d.done);
  // Would making `gId` depend on `depId` create a cycle? (depId already reaches gId)
  function wouldCycle(gId, depId) {
    const seen = new Set(); const stack = [depId];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === gId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const gg = S.goals.find((x) => x.id === cur);
      if (gg) goalDeps(gg).forEach((d) => stack.push(d));
    }
    return false;
  }

  /* ---------- On-device assistant (no network, no API key) ---------- */
  const ASSIST_CAT = [
    [/\b(run|running|gym|workout|exercise|fitness|marathon|5k|10k|lift|yoga|swim|weight|steps|train|sport)\b/i, 'fitness'],
    [/\b(learn|study|read|reading|book|books|course|degree|exam|language|skill|practice|write|writing)\b/i, 'education'],
    [/\b(job|career|interview|resume|promotion|portfolio|network|business|launch|ship|startup|client|project|app)\b/i, 'career'],
    [/\b(save|saving|money|budget|invest|debt|fund|income|expense|financial)\b/i, 'finance']
  ];
  const assist = {
    category(title) { for (const [re, id] of ASSIST_CAT) if (re.test(title) && allCats()[id]) return id; return ''; },
    milestones(title) {
      const t = String(title || '').toLowerCase();
      const cap = (s) => s[0].toUpperCase() + s.slice(1);
      const noun = cap(String(title || 'this goal').replace(/^(learn|build|make|create|write|read|start|finish|ship|launch)\s+/i, '').trim() || 'this goal');
      if (/\b(learn|study|master)\b/.test(t)) return ['Find a course or resource', `Learn the fundamentals of ${noun}`, `Practise with a small project`, 'Test yourself & note gaps'];
      if (/\b(run|marathon|5k|10k|race)\b/.test(t)) return ['Set a weekly training schedule', 'Build a base (short runs)', 'Add a long run each week', 'Taper and complete the run'];
      if (/\b(read|book)\b/.test(t)) return ['Read 25%', 'Read 50%', 'Read 75%', 'Finish & write 3 takeaways'];
      if (/\b(build|make|create|ship|launch|app|project|portfolio)\b/.test(t)) return ['Outline & plan', 'Build a first version', 'Test and fix', 'Polish', 'Ship it'];
      if (/\b(write|blog|essay|book)\b/.test(t)) return ['Outline', 'First draft', 'Revise', 'Publish'];
      if (/\b(save|budget|money|invest)\b/.test(t)) return ['Set the target amount', 'Make a monthly plan', 'Track weekly', 'Review & adjust'];
      return ['Plan it out', 'Make a strong start', 'Reach the halfway point', 'Finish & review'];
    }
  };

  /* ======================================================================
     Voice input
     ====================================================================== */
  const Voice = {
    get available() { return !!window.twelve?.voice; },
    active: false,
    async listen(onStatus, onPartial) {
      if (!this.available) return { ok: false, error: WEB ? 'This browser doesn’t support voice input. Try Chrome or Edge.' : 'Voice input is available in the desktop app only.' };
      this.active = true;
      const off = window.twelve.voice.onStatus((s) => { if (s.engine) markEngine(s.engine); onStatus && onStatus(s); });
      const offP = onPartial ? window.twelve.voice.onPartial((p) => onPartial(p.text)) : () => {};
      try {
        const res = await window.twelve.voice.listen();
        if (res && res.engine) markEngine(res.engine);
        return res || { ok: false, error: 'No response from voice input.' };
      } finally {
        off();
        offP();
        this.active = false;
      }
    },
    cancel() { if (this.active) window.twelve?.voice?.cancel(); }
  };
  function markEngine(engine) {
    if (engine && engine !== S.voiceEngine) {
      S.voiceEngine = engine;
      localStorage.setItem('twelve.voiceEngine', engine);
    }
  }
  function voiceErrorText(res) {
    if (!res.ok) {
      if (WEB) return res.error || 'Voice input failed.';
      if (res.code === 'no-mic') return 'No microphone found. Connect one and allow mic access in Windows privacy settings.';
      if (res.code === 'no-recognizer') return 'Windows speech recognition isn’t installed for your language.';
      const e = (res.error || '').toLowerCase();
      if (e.includes('audio') || e.includes('microphone') || e.includes('device')) return 'No microphone found. Connect one and allow mic access in Windows privacy settings.';
      if (e.includes('recognizer') || e.includes('installed')) return 'Windows speech recognition isn’t installed for your language.';
      return res.error || 'Voice input failed.';
    }
    return 'Didn’t catch that. Try again, or type it instead.';
  }
  const usingOfflineVoice = () => S.voiceEngine === 'offline';

  const MONTH_WORDS = { january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3, may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7, september: 8, sept: 8, sep: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11 };
  // "Add build Jarvis in January" → { title: 'Build Jarvis', month: 0, year: 2027 }
  function parseVoice(raw) {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    let text = ` ${String(raw || '').trim().replace(/[.!?,]+$/, '')} `;
    let month = null, year = null;
    const cut = (m) => { text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`; };

    const rel = text.match(/\s(?:in |for |by |during )?(this|next) month\b/i);
    if (rel) {
      const next = rel[1].toLowerCase() === 'next';
      month = next ? (cm + 1) % 12 : cm;
      year = next && cm === 11 ? cy + 1 : cy;
      cut(rel);
    } else {
      const names = 'january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec';
      let m = text.match(new RegExp(`\\s(?:in|for|by|during|on|this|next|until|before)\\s+(${names})\\b(?:\\s+(?:of\\s+)?(\\d{4}))?`, 'i'));
      if (!m) m = text.match(/\s(january|february|march|april|june|july|august|september|october|november|december)\b(?:\s+(\d{4}))?/i);
      if (m) {
        month = MONTH_WORDS[m[1].toLowerCase()];
        year = m[2] ? +m[2] : (month < cm ? cy + 1 : cy);
        cut(m);
      }
    }
    text = text.trim()
      .replace(/^(?:please\s+)?(?:add|create|make)\s+(?:a\s+)?(?:new\s+)?goal\s*(?:(?:to|called|named|for me to)\s+)?/i, '')
      .replace(/^(?:please\s+)?add\s+/i, '')
      .replace(/^(?:i\s+)?(?:want|wanna|need|plan|would like|'d like)\s+to\s+/i, '')
      .replace(/^(?:i(?:'m| am) going to|i will|i'll|my goal is to|goal:?|remind me to)\s+/i, '')
      .replace(/\s+(?:in|for|by|during|on)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) text = text[0].toUpperCase() + text.slice(1);
    return { title: text, month, year };
  }

  /* ======================================================================
     Cloud sync (Firestore) — syncs goals/habits/reflections across devices.
     Proof files stay local. Last-write-wins by updatedAt; deletes use tombstones.
     ====================================================================== */
  const FIRESTORE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}`;
  const syncStatusText = (s) => ({ off: 'Off', connecting: 'Connecting…', synced: 'Synced', error: 'Can’t reach the cloud — will retry', 'needs-setup': 'One-time setup needed' }[s] || 'Off');
  const firestoreConsoleURL = () => `https://console.firebase.google.com/project/${encodeURIComponent(FB_CONFIG.projectId || '_')}/firestore`;

  const Sync = {
    on: false,
    status: 'off',
    uid: null,
    unsub: [],
    gen: 0,        // bumped by stop(), so work started before a stop can't write afterwards
    retry: null,
    KINDS: ['goals', 'habits', 'reflections'],
    available() { return !!(window.TwelveDB && window.TwelveDB.ready && window.TwelveDB.ready() && auth && auth.currentUser); },
    setStatus(s) {
      this.status = s;
      const el = $('#sync-status'); if (el) el.textContent = syncStatusText(s);
      const dot = $('#sync-dot'); if (dot) dot.className = `sync-dot ${s}`;
    },
    localList(kind) { return kind === 'goals' ? S.goals : kind === 'habits' ? S.habits : S.reflections; },
    path(kind) { return ['users', this.uid, kind]; },
    clean(r) { const o = { ...r }; delete o.url; return o; },

    async enable() { P.cloudSync = true; savePrefs(); this.on = true; await this.start(); },
    disable() { P.cloudSync = false; savePrefs(); this.on = false; this.stop(); this.setStatus('off'); },

    async start() {
      this.stop();
      if (!this.on) { this.setStatus('off'); return; }
      if (!this.available()) { this.setStatus(window.TwelveDB ? 'off' : 'off'); return; }
      this.uid = auth.currentUser.uid;
      const gen = this.gen;
      this.setStatus('connecting');
      try {
        // Resume an interrupted restore: force the local (restored) snapshot onto the
        // cloud BEFORE any normal reconcile, so cloud tombstones/newer records can't win.
        if (localStorage.getItem(RESTORE_PENDING_KEY) === (S.user && S.user.email)) {
          await this.pushAuthoritative();
          if (gen !== this.gen) return;
          localStorage.removeItem(RESTORE_PENDING_KEY);
        }
        await this.reconcile();
        if (gen !== this.gen) return;
        this.subscribe();
        this.setStatus('synced');
        renderApp();
      } catch (ex) {
        if (gen !== this.gen) return;
        console.warn('cloud sync', ex);
        this.setStatus(String((ex && ex.code) || ex || '').includes('permission-denied') ? 'needs-setup' : 'error');
        if (this.status === 'error') this.retry = setTimeout(() => this.start(), 30000);
      }
    },
    stop() { this.gen++; clearTimeout(this.retry); this.unsub.forEach((u) => { try { u(); } catch { /* */ } }); this.unsub = []; },

    // Make the current LOCAL data the authoritative cloud snapshot: every local record is
    // written with a timestamp newer than anything in the cloud (so it overrides remote
    // edits AND resurrects records the cloud had tombstoned), and every cloud-only record
    // is tombstoned (so it can't reappear). Used after a backup restore.
    async pushAuthoritative() {
      const gen = this.gen;
      const clouds = {};
      let maxTs = Date.now();
      for (const kind of this.KINDS) {
        const docs = await window.TwelveDB.getAll(this.path(kind));
        clouds[kind] = docs;
        docs.forEach((d) => { if (typeof d.updatedAt === 'number' && d.updatedAt > maxTs) maxTs = d.updatedAt; });
        this.localList(kind).forEach((r) => { if (typeof r.updatedAt === 'number' && r.updatedAt > maxTs) maxTs = r.updatedAt; });
      }
      const ts = maxTs + 1;
      for (const kind of this.KINDS) {
        const local = this.localList(kind);
        const localIds = new Set(local.map((r) => r.id));
        for (const r of local) {
          if (gen !== this.gen) return;
          r.updatedAt = ts;
          await dbWrite([kind], (t) => t.objectStore(kind).put(r));
          await window.TwelveDB.set([...this.path(kind), r.id], this.clean(r));
        }
        for (const d of clouds[kind]) {
          if (gen !== this.gen) return;
          if (!d.deleted && !localIds.has(d.id)) await window.TwelveDB.set([...this.path(kind), d.id], { id: d.id, deleted: true, updatedAt: ts });
        }
      }
    },

    async reconcile() {
      const gen = this.gen;
      for (const kind of this.KINDS) {
        const remote = await window.TwelveDB.getAll(this.path(kind));
        const remoteMap = new Map(remote.map((r) => [r.id, r]));
        const local = this.localList(kind).slice();
        const localMap = new Map(local.map((r) => [r.id, r]));
        for (const r of remote) {
          if (gen !== this.gen) return;
          const l = localMap.get(r.id);
          if (r.deleted) { if (l && (l.updatedAt || 0) <= (r.updatedAt || 0)) await this.applyDelete(kind, r.id); }
          else if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) await this.applyUpsert(kind, r);
        }
        for (const l of local) {
          if (gen !== this.gen) return;
          const r = remoteMap.get(l.id);
          if (!r || (l.updatedAt || 0) > (r.updatedAt || 0)) await window.TwelveDB.set([...this.path(kind), l.id], this.clean(l));
        }
      }
      if (gen !== this.gen) return;
      try { await Celebrated.sync(); } catch (ex) { console.warn('celebrations sync', ex); } // never holds up the goals
    },
    subscribe() {
      for (const kind of this.KINDS) {
        this.unsub.push(window.TwelveDB.watch(this.path(kind), (docs, err) => {
          if (err) { if (String((err && err.code) || '').includes('permission-denied')) this.setStatus('needs-setup'); return; }
          this.applyRemote(kind, docs);
        }));
      }
      this.unsub.push(window.TwelveDB.watch(this.path('celebrations'), (docs) => { if (docs && S.user) Celebrated.add(docs.map((d) => d.id)); }));
    },
    async applyRemote(kind, docs) {
      let changed = false;
      const gen = this.gen;
      const localMap = new Map(this.localList(kind).map((r) => [r.id, r]));
      for (const r of docs) {
        if (gen !== this.gen) return;
        const l = localMap.get(r.id);
        if (r.deleted) { if (l && (l.updatedAt || 0) <= (r.updatedAt || 0)) { await this.applyDelete(kind, r.id); changed = true; } }
        else if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)) { await this.applyUpsert(kind, r); changed = true; }
      }
      if (changed) { this.setStatus('synced'); renderApp(); renderSheet(); renderDetail(); }
    },
    async applyUpsert(kind, r) {
      const rec = this.clean(r);
      const list = this.localList(kind);
      const i = list.findIndex((x) => x.id === r.id);
      if (i >= 0) list[i] = rec; else list.push(rec);
      await dbWrite([kind], (t) => t.objectStore(kind).put(rec));
    },
    async applyDelete(kind, id) {
      const list = this.localList(kind);
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list.splice(i, 1);
      await dbWrite([kind], (t) => t.objectStore(kind).delete(id));
      if (kind === 'goals') dropProofCache(id);
    },
    push(kind, rec) {
      if (!this.on || !this.available()) return;
      window.TwelveDB.set([...this.path(kind), rec.id], this.clean(rec)).then(() => { if (this.status !== 'synced') this.setStatus('synced'); }).catch((ex) => { if (String((ex && ex.code) || '').includes('permission-denied')) this.setStatus('needs-setup'); });
    },
    tombstone(kind, id) {
      if (!this.on || !this.available()) return;
      window.TwelveDB.set([...this.path(kind), id], { id, deleted: true, updatedAt: Date.now() }).catch(() => { /* */ });
    }
  };

  /* ======================================================================
     Auth screens
     ====================================================================== */
  function renderAuth() {
    const up = S.authMode === 'signup';
    const recents = up ? [] : getAccounts();
    const prefill = S.prefillEmail;
    S.prefillEmail = '';
    S.screen = 'auth';
    root.innerHTML = `
      <div class="drag-strip"></div>
      <div class="auth">
        <div class="auth-col">
          <div class="auth-logo">${LOGO}</div>
          <h1>${up ? 'Create your Twelve account' : 'Sign in to Twelve'}</h1>
          <p class="auth-sub">${up ? 'Plan twelve months of goals, and finish every one.' : 'Your year, one goal at a time.'}</p>

          ${recents.length ? `
            <div class="recents-label">Recent accounts</div>
            <div class="recents card">
              ${recents.map((a) => `
                <button type="button" class="recent" data-email="${esc(a.email)}">
                  <span class="avatar sm">${esc(initials(a.name || a.email))}</span>
                  <span class="ar-text"><strong>${esc(a.name || a.email.split('@')[0])}</strong><span>${esc(a.email)}</span></span>
                  ${icons.right}
                </button>`).join('')}
            </div>
            <div class="divider">or sign in with email</div>` : ''}

          <form class="auth-form" id="auth-form" novalidate>
            ${up ? `<label class="field"><span class="field-label">Full name</span><input class="input" id="f-name" autocomplete="name" placeholder="Ada Lovelace"></label>` : ''}
            <label class="field"><span class="field-label">Email</span><input class="input" id="f-email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(prefill)}"></label>
            <div class="field">
              <span class="field-label"><label for="f-pass">Password</label>${up ? '' : '<button type="button" class="link" id="forgot">Forgot password?</button>'}</span>
              <div class="input-wrap">
                <input class="input" id="f-pass" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" placeholder="${up ? 'At least 8 characters' : 'Your password'}">
                <button type="button" class="icon-btn sm" id="toggle-pass" aria-label="Show password">${icons.eye}</button>
              </div>
              ${up ? '<div class="strength" id="strength" data-s="0"><i></i><i></i><i></i><i></i></div>' : ''}
            </div>
            <label class="checkbox"><input type="checkbox" id="f-remember" checked><span class="box">${icons.check}</span>Keep me signed in</label>
            ${auth ? '' : `<div class="notice">${icons.alert}<span><strong>Firebase isn’t set up.</strong> Add your project’s web config to <code>src/firebase-config.js</code>.</span></div>`}
            <div class="form-error" id="auth-err" role="alert"></div>
            <button class="btn btn-primary lg block" type="submit" id="auth-submit" ${auth ? '' : 'disabled'}>${up ? 'Create account' : 'Sign in'}</button>
          </form>
          <p class="auth-switch">${up ? 'Already have an account?' : 'New to Twelve?'} <button type="button" class="link" id="auth-switch">${up ? 'Sign in' : 'Create an account'}</button></p>
        </div>
        <p class="auth-foot">${icons.shield}${up ? 'We’ll send a link to verify your email' : 'Secured by Firebase Authentication'}</p>
      </div>`;

    const form = $('#auth-form');
    const err = $('#auth-err');
    const showErr = (msg) => { err.innerHTML = `${icons.alert}<span>${esc(msg)}</span>`; err.classList.remove('show'); void err.offsetWidth; err.classList.add('show'); };
    form.addEventListener('input', () => err.classList.remove('show'));

    $$('.recent').forEach((b) => b.addEventListener('click', () => {
      $('#f-email').value = b.dataset.email;
      $('#f-pass').value = '';
      $('#f-pass').focus();
    }));
    $('#auth-switch').addEventListener('click', () => {
      const email = $('#f-email').value;
      S.authMode = up ? 'signin' : 'signup';
      S.prefillEmail = email;
      renderAuth();
      $(S.authMode === 'signup' ? '#f-name' : '#f-email').focus();
    });
    $('#toggle-pass').addEventListener('click', (e) => {
      const p = $('#f-pass');
      const show = p.type === 'password';
      p.type = show ? 'text' : 'password';
      e.currentTarget.innerHTML = show ? icons.eyeOff : icons.eye;
      e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    if (up) {
      $('#f-pass').addEventListener('input', (e) => {
        const v = e.target.value;
        let s = 0;
        if (v.length >= 8) s++;
        if (v.length >= 12) s++;
        if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s++;
        if (/\d/.test(v) && /[^A-Za-z0-9]/.test(v)) s++;
        $('#strength').dataset.s = v ? Math.max(1, s) : 0;
      });
    }
    $('#forgot')?.addEventListener('click', async (e) => {
      const email = $('#f-email').value.trim().toLowerCase();
      err.classList.remove('show');
      if (!auth) return;
      if (!EMAIL_RE.test(email)) { showErr('Enter your email above first, then click “Forgot password?”.'); $('#f-email').focus(); return; }
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await FB.sendPasswordResetEmail(auth, email);
        toast(`If an account exists for ${email}, a reset link is on its way.`);
      } catch (ex) {
        showErr(authMessage(ex));
      } finally {
        b.disabled = false;
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!auth) return;
      const btn = $('#auth-submit');
      err.classList.remove('show');
      const data = { name: $('#f-name')?.value || '', email: $('#f-email').value, password: $('#f-pass').value, remember: $('#f-remember').checked };
      const label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>';
      try {
        if (S.authMode === 'signup') await signUp(data); else await signIn(data);
      } catch (ex) {
        if (!btn.isConnected) { toast(authMessage(ex), 'err'); return; }
        btn.disabled = false;
        btn.textContent = label;
        showErr(ex.code ? authMessage(ex) : ex.message);
      }
    });
    if (prefill) setTimeout(() => $('#f-pass')?.focus(), 0);
  }

  let verifyPoll = null;
  const stopVerifyPoll = () => { clearInterval(verifyPoll); verifyPoll = null; };

  function renderVerify(user) {
    stopVerifyPoll();
    S.screen = 'verify';
    root.innerHTML = `
      <div class="drag-strip"></div>
      <div class="auth">
        <div class="auth-col">
          <div class="auth-logo">${LOGO}</div>
          <h1>Check your inbox</h1>
          <p class="auth-sub">We sent a verification link to <strong style="color:var(--text)">${esc(user.email)}</strong>. This screen continues automatically once you’ve clicked it.</p>
          <ol class="verify-steps card">
            <li><b>1</b>Open the email from Twelve</li>
            <li><b>2</b>Click the verification link</li>
            <li><b>3</b>Come back here. You’ll be signed in</li>
          </ol>
          <div class="form-error" id="v-err" role="alert" style="margin-bottom:12px"></div>
          <button class="btn btn-primary lg block" id="v-check">I’ve verified my email</button>
          <div class="row-2">
            <button class="btn btn-secondary" id="v-resend">${icons.mail}<span>Resend email</span></button>
            <button class="btn btn-secondary" id="v-switch">${icons.logout}Use another account</button>
          </div>
        </div>
        <p class="auth-foot">${icons.alert}Can’t find it? Check your spam or promotions folder.</p>
      </div>`;

    const err = $('#v-err');
    const showErr = (msg) => { err.innerHTML = `${icons.alert}<span>${esc(msg)}</span>`; err.classList.remove('show'); void err.offsetWidth; err.classList.add('show'); };
    const check = async (manual) => {
      const u = auth.currentUser;
      if (!u) return;
      try { await FB.reload(u); } catch (ex) { if (manual) showErr(authMessage(ex)); return; }
      if (auth.currentUser && auth.currentUser.emailVerified) {
        stopVerifyPoll();
        await auth.currentUser.getIdToken(true);
        await enter(auth.currentUser, true);
      } else if (manual) {
        showErr('Not verified yet. Click the link in the email first.');
      }
    };
    $('#v-check').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      b.innerHTML = '<span class="spinner"></span>';
      await check(true);
      if (b.isConnected) { b.disabled = false; b.textContent = 'I’ve verified my email'; }
    });
    const resend = $('#v-resend');
    const tick = () => {
      if (!resend.isConnected) return;
      const left = Math.ceil((S.verifySentAt + 60000 - Date.now()) / 1000);
      resend.disabled = left > 0;
      resend.querySelector('span').textContent = left > 0 ? `Resend in ${left}s` : 'Resend email';
      if (left > 0) setTimeout(tick, 1000);
    };
    tick();
    resend.addEventListener('click', async () => {
      resend.disabled = true;
      try {
        await FB.sendEmailVerification(auth.currentUser);
        S.verifySentAt = Date.now();
        toast(`Verification email sent to ${user.email}`);
      } catch (ex) { showErr(authMessage(ex)); }
      tick();
    });
    $('#v-switch').addEventListener('click', () => { stopVerifyPoll(); FB.signOut(auth); });
    verifyPoll = setInterval(() => check(false), 4000);
    window.addEventListener('focus', function onFocus() {
      if (S.screen !== 'verify') { window.removeEventListener('focus', onFocus); return; }
      check(false);
    });
  }

  /* ======================================================================
     Session
     ====================================================================== */
  async function enter(fbUser, greet) {
    stopVerifyPoll();
    const email = (fbUser.email || '').toLowerCase();
    const name = fbUser.displayName || S.pendingName || email.split('@')[0];
    S.user = { uid: fbUser.uid, email, name };
    S.screen = 'app';
    S.view = 'overview';
    rememberAccount(S.user);
    // Goals, habits and reflections are kept on this device, keyed by the verified account email.
    S.goals = await dbByIndex('goals', 'email', email);
    S.habits = await dbByIndex('habits', 'email', email);
    S.reflections = await dbByIndex('reflections', 'email', email);
    Celebrated.init();
    S.year = new Date().getFullYear();
    S.animate = true;
    renderApp();
    if (greet) toast(`Welcome, ${name.split(' ')[0]}. Your email is verified.`);
    else if (S.booted) toast(`Signed in as ${email}`);
    setTimeout(maybeNotifyDaily, 1500);
    Sync.on = !!P.cloudSync;
    if (Sync.on) Sync.start();
  }

  function clearSession() {
    stopVerifyPoll();
    Sync.stop();
    Voice.cancel();
    closeSheet(true);
    closeModal();
    if (lb) closeLightbox();
    for (const list of S.proofCache.values()) list.forEach((p) => URL.revokeObjectURL(p.url));
    S.proofCache.clear();
    S.user = null; S.goals = []; S.habits = []; S.reflections = []; S.menu = false; S.pendingName = ''; S.view = 'overview';
  }
  async function signOut({ quiet = false, mode = 'signin', prefill = '' } = {}) {
    clearSession();
    S.authMode = mode;
    S.prefillEmail = prefill;
    if (auth) await FB.signOut(auth); // onAuthStateChanged renders the auth screen
    else renderAuth();
    if (!quiet) toast('Logged out');
  }
  const switchAccount = (email) => signOut({ quiet: true, mode: 'signin', prefill: email });
  const addAccount = () => signOut({ quiet: true, mode: 'signup' });

  async function route(fbUser) {
    if (!fbUser) {
      if (S.user || S.screen === 'verify') clearSession();
      if (S.screen !== 'auth') renderAuth();
    } else if (!fbUser.emailVerified) {
      S.user = null;
      renderVerify(fbUser);
    } else if (!S.user || S.user.uid !== fbUser.uid) {
      await enter(fbUser);
    }
    S.booted = true;
  }

  /* ======================================================================
     App shell
     ====================================================================== */
  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  function renderApp() {
    if (!S.user) return;
    const scroller = $('.content', root);
    const keepScroll = scroller && root.dataset.view === S.view ? scroller.scrollTop : 0;
    const body = S.view === 'settings' ? settingsHTML()
      : S.view === 'goals' ? goalsHTML()
      : S.view === 'planner' ? plannerHTML()
      : S.view === 'insights' ? insightsHTML()
      : S.view === 'habits' ? habitsHTML()
      : S.view === 'archive' ? archiveHTML()
      : overviewHTML();
    root.innerHTML = `
      <div class="shell">
        ${sidebarHTML()}
        <main class="main">
          ${topbarHTML()}
          <div class="content">
            <div class="page page-${S.view} ${S.view === 'settings' ? 'settings' : ''} ${S.animate ? 'enter' : ''}">
              ${body}
            </div>
          </div>
        </main>
      </div>`;
    root.dataset.view = S.view;
    $('.content', root).scrollTop = keepScroll;
    const animated = S.animate;
    S.animate = false;
    S.newGoalId = null;
    if (S.view === 'settings') bindSettings();
    else {
      hydrateThumbs(root);
      if (animated) countUp();
      drawSparks();
      if ($('#quote', root)) loadQuote();
    }
  }

  /* ---------- Motivational quote ---------- */
  const FALLBACK_QUOTE = { text: 'The secret of getting ahead is getting started.', author: 'Mark Twain', source: 'local' };
  function quoteInnerHTML() {
    const q = S.quote;
    if (!q) return `<span class="q-icon">${icons.quote}</span><p class="q-text q-skeleton">Fetching something to keep you going…</p>`;
    const credit = q.source === 'zenquotes' ? ' · via ZenQuotes' : '';
    return `<span class="q-icon">${icons.quote}</span>
      <p class="q-text">${esc(q.text)}</p>
      <span class="q-by">${esc(q.author)}${credit}</span>
      <button class="icon-btn sm q-refresh" data-action="new-quote" title="New quote" aria-label="New quote">${icons.refresh}</button>`;
  }
  async function loadQuote(force) {
    if (S.quote && !force) return;
    if (S.quoteBusy) return;
    S.quoteBusy = true;
    const el = $('#quote');
    if (force && el) el.classList.add('spinning');
    try {
      S.quote = (window.twelve?.quotes ? await window.twelve.quotes.random() : null) || S.quote || FALLBACK_QUOTE;
    } catch {
      S.quote = S.quote || FALLBACK_QUOTE;
    } finally {
      S.quoteBusy = false;
      const node = $('#quote');
      if (node) { node.innerHTML = quoteInnerHTML(); node.classList.remove('spinning'); }
    }
  }

  /* ---------- Count-up for KPI numbers ---------- */
  function countUp() {
    if (P.reduceMotion) return;
    $$('.kpi-n[data-to]', root).forEach((el) => {
      const to = +el.dataset.to;
      if (!isFinite(to) || to === 0) return;
      const dur = 560;
      let start = null;
      el.textContent = '0';
      const step = (t) => {
        if (start === null) start = t;
        const p = Math.min(1, (t - start) / dur);
        el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step); else el.textContent = to;
      };
      requestAnimationFrame(step);
    });
  }

  function sidebarHTML() {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    const openThisMonth = goalsFor(cy, cm).filter((g) => !g.done).length;
    const links = MONTHS.map((name, m) => {
      const st = monthStatus(S.year, m);
      const gs = goalsFor(S.year, m);
      const done = gs.filter((g) => g.done).length;
      const allDone = gs.length > 0 && done === gs.length;
      return `<button class="month-link s-${st} ${allDone ? 'is-done' : ''} ${S.open === m ? 'active' : ''}" data-action="open-month" data-m="${m}">
          <span class="ml-dot"></span><span>${name}</span>${allDone ? `<span class="ml-badge" title="Month complete">${icons.trophy}<span class="sr-only">Month complete</span></span>` : ''}<span class="ml-count">${gs.length ? `${done}/${gs.length}` : ''}</span>
        </button>`;
    }).join('');
    return `
      <aside class="sidebar">
        <div class="sb-head">
          <button class="account-btn" data-action="account-menu" aria-haspopup="menu" aria-expanded="${S.menu}" title="${esc(S.user.email)}">
            <span class="avatar sm">${esc(initials(S.user.name))}</span><span class="acc-name">${esc(S.user.name)}</span>${icons.chevUpDown}
          </button>
          ${S.menu ? accountMenuHTML() : ''}
        </div>
        <div class="sb-actions">
          <button class="btn btn-secondary sb-new" data-action="quick-add" title="New goal${esc(keyHint('newGoal'))}">${icons.plus}<span>New goal</span>${keyHTML('newGoal')}</button>
          <button class="icon-btn bordered" data-action="voice-add" title="Add by voice${esc(keyHint('voice'))}" aria-label="Add a goal by voice">${icons.mic}</button>
        </div>
        <nav class="sb-nav">
          <button class="nav-item ${S.view === 'overview' ? 'active' : ''}" data-action="nav" data-view="overview" title="Overview">${icons.grid}<span>Overview</span></button>
          <button class="nav-item ${S.view === 'goals' ? 'active' : ''}" data-action="nav" data-view="goals" title="Goals">${icons.target}<span>Goals</span><span class="count">${yearGoals(S.year).filter((g) => !g.done).length || ''}</span></button>
          <button class="nav-item ${S.view === 'planner' ? 'active' : ''}" data-action="nav" data-view="planner" title="Planner">${icons.plan}<span>Planner</span></button>
          <button class="nav-item ${S.view === 'habits' ? 'active' : ''}" data-action="nav" data-view="habits" title="Habits">${icons.repeat}<span>Habits</span>${habitsDueCount() ? `<span class="count">${habitsDueCount()}</span>` : ''}</button>
          <button class="nav-item ${S.view === 'insights' ? 'active' : ''}" data-action="nav" data-view="insights" title="Insights">${icons.chart}<span>Insights</span></button>
          <button class="nav-item ${S.view === 'archive' ? 'active' : ''}" data-action="nav" data-view="archive" title="Archive">${icons.archive}<span>Archive</span></button>
        </nav>
        <div class="sb-group">
          <div class="sb-group-head"><span>${S.year} months</span><button class="sb-today" data-action="this-month" title="Jump to this month">This month${openThisMonth ? ` · ${openThisMonth}` : ''}</button></div>
          ${links}
        </div>
        <div class="sb-foot">
          <button class="nav-item ${S.view === 'settings' ? 'active' : ''}" data-action="nav" data-view="settings" title="Settings (Ctrl+,)">${icons.settings}<span>Settings</span></button>
        </div>
      </aside>`;
  }

  function accountMenuHTML() {
    const others = getAccounts().filter((a) => a.email !== S.user.email);
    return `
      <div class="menu" role="menu">
        <div class="menu-head"><span class="avatar">${esc(initials(S.user.name))}</span><div><strong>${esc(S.user.name)}</strong><span>${esc(S.user.email)}</span></div></div>
        <div class="menu-sep"></div>
        <button class="menu-item" role="menuitem" data-action="nav" data-view="settings">${icons.settings}Settings${keyHTML('settings', 'Ctrl ')}</button>
        ${others.length ? `<div class="menu-sep"></div><div class="menu-label">Switch account</div>${others.map((a) => `
          <button class="menu-item" role="menuitem" data-action="switch-account" data-email="${esc(a.email)}"><span class="avatar xs muted">${esc(initials(a.name || a.email))}</span><span class="mi-text">${esc(a.email)}</span></button>`).join('')}` : ''}
        <button class="menu-item" role="menuitem" data-action="add-account">${icons.userPlus}Add another account</button>
        <div class="menu-sep"></div>
        <button class="menu-item" role="menuitem" data-action="signout">${icons.logout}Log out</button>
      </div>`;
  }

  const VIEW_META = {
    overview: { icon: 'grid', label: 'Overview' },
    goals: { icon: 'target', label: 'Goals' },
    planner: { icon: 'plan', label: 'Planner' },
    habits: { icon: 'repeat', label: 'Habits' },
    insights: { icon: 'chart', label: 'Insights' },
    archive: { icon: 'archive', label: 'Archive' },
    settings: { icon: 'settings', label: 'Settings' }
  };
  function topbarHTML() {
    const cy = new Date().getFullYear();
    const m = VIEW_META[S.view] || VIEW_META.overview;
    if (S.view === 'settings') {
      return `<header class="topbar"><div class="crumbs">${icons.settings}<strong>Settings</strong></div></header>`;
    }
    return `
      <header class="topbar">
        <div class="crumbs">${icons[m.icon]}<span>${m.label}</span>${icons.right}<strong class="num">${S.year}</strong></div>
        <div class="year-nav">
          <button class="icon-btn sm" data-action="year" data-d="-1" aria-label="Previous year" title="Previous year">${icons.left}</button>
          <span class="year-label">${S.year}</span>
          <button class="icon-btn sm" data-action="year" data-d="1" aria-label="Next year" title="Next year">${icons.right}</button>
          <button class="btn btn-secondary sm ${S.year !== cy ? '' : 'invisible'}" data-action="today" ${S.year === cy ? 'tabindex="-1" aria-hidden="true"' : ''}>Today</button>
        </div>
      </header>`;
  }

  /* ---------- Overview ---------- */
  function overviewHTML() {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    const ys = S.goals.filter((g) => g.year === S.year);
    const total = ys.length;
    const done = ys.filter((g) => g.done).length;
    const missed = ys.filter((g) => !g.done && monthStatus(g.year, g.month) === 'past').length;
    const proofs = ys.reduce((n, g) => n + (g.done ? g.proofCount || 0 : 0), 0);
    const monthsUsed = new Set(ys.map((g) => g.month)).size;
    const rate = total ? Math.round((done / total) * 100) : 0;

    let focus;
    if (S.year === cy) {
      const gs = goalsFor(cy, cm);
      const open = gs.filter((g) => !g.done).length;
      focus = `
        <section class="section focus">
          <div class="section-head">
            <div>
              <h2>${MONTHS[cm]} <span class="pill pill-accent"><i></i>Open now</span>${gs.length && !open ? completeBadge() : ''}</h2>
              <p class="section-sub">${daysLeftText(daysLeft(cy, cm))} · ${!gs.length ? 'Nothing planned yet' : open ? `${plural(open, 'goal')} still open` : 'Every goal complete'}</p>
            </div>
            <button class="btn btn-ghost sm" data-action="open-month" data-m="${cm}">Open month ${icons.right}</button>
          </div>
          <div class="card glass lumen">
            ${gs.length || monthStreak().best ? `<div class="month-prog">${monthBarHTML(cy, cm)}${streakHTML()}</div>` : ''}
            ${gs.length ? `<ul class="goal-list flush">${gs.map((g) => goalRow(g, 'current')).join('')}</ul>` : `
              <div class="empty-inline">
                <div><strong>No goals for ${MONTHS[cm]} yet</strong><span>Add one and fill your first segment. You can complete it any time before the month ends.</span></div>
                <button class="btn btn-primary sm" data-action="quick-add" data-m="${cm}">${icons.plus}New goal</button>
              </div>`}
          </div>
        </section>`;
    } else {
      const future = S.year > cy;
      focus = `
        <section class="section">
          <div class="card banner glass lumen">
            ${future ? icons.lock : icons.clock}
            <div><strong>${future ? `Planning ${S.year}` : `Looking back at ${S.year}`}</strong> <span>· ${future ? 'Each month unlocks on its 1st. Plan your goals now.' : 'This year has ended. Goals can no longer change.'}</span></div>
            ${future ? `<button class="btn btn-primary sm" data-action="quick-add">${icons.plus}New goal</button>` : ''}
          </div>
        </section>`;
    }

    const s = yearStats(S.year);
    const best = bestMonth(S.year);
    const soon = (S.year === cy && P.remindDeadlines)
      ? goalsFor(cy, cm).filter((g) => isOverdue(g) || isDueSoon(g)).sort((a, b) => a.deadline - b.deadline)
      : [];
    // Prompt to reflect on the most recent closed month.
    let reflectPrompt = '';
    if (S.year === cy && cm > 0) {
      const lm = cm - 1;
      if (goalsFor(cy, lm).length && !hasReflectionText(getReflection(cy, lm))) {
        reflectPrompt = `<div class="card glass lumen reflect-prompt">${icons.book}<div><strong>Reflect on ${MONTHS[lm]}</strong><span> · A few minutes looking back pays off. How did it go?</span></div><button class="btn btn-secondary sm" data-action="open-reflection" data-y="${cy}" data-m="${lm}">${icons.pencil}Write reflection</button></div>`;
      }
    }
    const habitsCard = activeHabits().length ? habitsTodayCardHTML() : '';
    const reminderCard = (list, title, cls, status) => (list.length ? `
      <div class="card glass lumen reminder ${cls}">
        ${cls ? icons.alert : icons.clock}
        <div><strong>${title}</strong><span> · ${list.slice(0, 3).map((g) => esc(g.title)).join(', ')}${list.length > 3 ? ` +${list.length - 3} more` : ''}</span></div>
        <button class="btn btn-secondary sm" data-action="review" data-status="${status}">Review</button>
      </div>` : '');
    const reminder = reminderCard(soon.filter(isOverdue), 'Some deadlines have passed', 'over', 'overdue')
      + reminderCard(soon.filter((g) => !isOverdue(g)), 'Deadlines coming up', '', 'soon')
      + reminderCard(P.remindDeadlines ? yearGoals(S.year).filter(needsDeadlineFix) : [], 'Deadlines outside their goal’s month', 'fix', 'fix');

    return `
      <header class="page-head">
        <div>
          <p class="eyebrow">${now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>${greeting()}, ${esc(S.user.name.split(' ')[0])}</h1>
          <div class="quote glass lumen" id="quote">${quoteInnerHTML()}</div>
        </div>
      </header>

      ${reminder}
      ${reflectPrompt}

      <section class="section">
        <div class="section-head"><h2>Your year at a glance</h2><span class="section-sub num">${S.year}</span></div>
        <div class="glance">
          <div class="glance-main card glass lumen">
            <div class="glance-rate">
              <div class="ring-big ${s.rate >= 100 ? 'full' : ''}" style="--p:${s.rate}"><b><span class="kpi-n" data-to="${s.rate}">${s.rate}</span><span class="pct">%</span></b></div>
              <div class="glance-rate-txt"><strong>${s.done} of ${plural(s.total, 'goal')} completed</strong><span>${total ? `${s.rate}% completion across ${plural(monthsUsed, 'month')}` : 'Add your first goal to start tracking'}</span></div>
            </div>
            <div class="glance-stats">
              <div class="gstat"><span class="gstat-n kpi-n" data-to="${s.total}">${s.total}</span><span class="gstat-l">Planned</span></div>
              <div class="gstat"><span class="gstat-n ok kpi-n" data-to="${s.done}">${s.done}</span><span class="gstat-l">Completed</span></div>
              <div class="gstat"><span class="gstat-n ${s.missed ? 'bad' : ''} kpi-n" data-to="${s.missed}">${s.missed}</span><span class="gstat-l">Missed</span></div>
              <div class="gstat"><span class="gstat-n kpi-n" data-to="${s.awaiting}">${s.awaiting}</span><span class="gstat-l">Open this month</span></div>
            </div>
          </div>
          <div class="glance-side card glass lumen">
            <div class="gside-label">${icons.trophy}<span>Best month</span></div>
            ${best
              ? `<div class="gside-big">${MONTHS[best.m]}</div><div class="gside-sub">${plural(best.done, 'goal')} completed · ${best.rate}% rate</div><button class="btn btn-ghost sm gside-btn" data-action="open-month" data-m="${best.m}">Open ${MON[best.m]} ${icons.right}</button>`
              : `<div class="gside-empty">${icons.sparkle}<span>Complete a goal and your strongest month shows up here.</span></div>`}
          </div>
        </div>
      </section>

      ${scoreCompactHTML(S.year)}

      ${focus}

      ${habitsCard}

      ${categoryMixHTML(S.year)}

      <section class="section">
        <div class="section-head">
          <h2>Monthly performance</h2>
          <button class="btn btn-ghost sm" data-action="nav" data-view="planner">Open planner ${icons.right}</button>
        </div>
        ${monthlyStripHTML(S.year)}
      </section>`;
  }

  /* ---------- Shared dashboard widgets ---------- */
  function monthlyStripHTML(year) {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    const cols = MONTHS.map((_, m) => {
      const st = monthStatus(year, m);
      const { total, done, rate } = monthStats(year, m);
      const allDone = total > 0 && done === total;
      const h = total ? Math.max(8, rate) : 0;
      const cls = allDone ? 'done' : st === 'current' ? 'now' : st === 'past' && done < total ? 'past' : '';
      return `<button class="strip-col ${st === 'current' && year === cy ? 'is-current' : ''}" data-action="open-month" data-m="${m}" title="${MONTHS[m]} ${year}: ${total ? `${done}/${total} completed (${rate}%)` : 'no goals'}">
          <span class="strip-track"><span class="strip-fill ${cls}" data-h="${h}" style="height:0%"></span></span>
          <span class="strip-m">${MON[m]}</span>
          <span class="strip-c">${total ? `${done}/${total}` : '·'}</span>
        </button>`;
    }).join('');
    return `<div class="card glass lumen strip-card"><div class="strip">${cols}</div></div>`;
  }

  const scoreBand = (s) => (s >= 70 ? 'good' : s >= 40 ? 'mid' : 'low');
  function scoreCompactHTML(year) {
    const sc = computeScore(year);
    if (!sc.hasData) return '';
    return `
      <section class="section">
        <div class="section-head"><h2>Twelve Score</h2><button class="btn btn-ghost sm" data-action="nav" data-view="insights">Full breakdown ${icons.right}</button></div>
        <div class="card glass lumen score-card">
          <div class="score-ring band-${scoreBand(sc.score)}" style="--p:${sc.score}"><b><span class="kpi-n" data-to="${sc.score}">${sc.score}</span></b><span class="score-of">/100</span></div>
          <div class="score-body">
            <div class="score-label">${scoreLabel(sc.score)}</div>
            <div class="score-pillars">
              ${sc.pillars.map((p) => `<div class="spill ${p.active ? '' : 'off'}"><span class="spill-l">${p.label}</span><span class="spill-bar"><i style="width:${Math.round((p.active ? p.val : 0) * 100)}%"></i></span><span class="spill-n">${p.active ? Math.round(p.val * 100) + '%' : '—'}</span></div>`).join('')}
            </div>
          </div>
        </div>
      </section>`;
  }
  function scoreHeroHTML(year) {
    const sc = computeScore(year);
    if (!sc.hasData) return '';
    const hist = scoreYears().map((y) => ({ y, score: computeScore(y).score }));
    const prev = hist.find((h) => h.y < year);
    const delta = prev ? sc.score - prev.score : null;
    const all = allCats();
    const byCat = {};
    sc.proven.forEach((g) => { const id = g.category && all[g.category] ? g.category : '__none'; byCat[id] = (byCat[id] || 0) + 1; });
    const contrib = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const contribRows = sc.proven.length ? contrib.map(([id, n]) => {
      const c = id === '__none' ? { name: 'Uncategorized', c: 'var(--text-3)' } : all[id];
      const share = Math.round((n / sc.proven.length) * 100);
      return `<div class="catrow"><span class="catrow-name"><i style="background:${c.c}"></i>${esc(c.name)}</span><span class="catrow-bar"><i style="width:${share}%;background:${c.c}"></i></span><span class="catrow-n">${n}</span></div>`;
    }).join('') : '';
    return `
      <section class="section">
        <div class="section-head"><h2>Twelve Score</h2>${delta != null ? `<span class="score-delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)} vs ${prev.y}</span>` : ''}</div>
        <div class="card glass lumen score-hero">
          <div class="score-ring lg band-${scoreBand(sc.score)}" style="--p:${sc.score}"><b><span class="kpi-n" data-to="${sc.score}">${sc.score}</span></b><span class="score-of">/100</span></div>
          <div class="score-hero-body">
            <div class="score-label lg">${scoreLabel(sc.score)}</div>
            <p class="score-explain">Blends three areas in a <strong>50 / 30 / 20</strong> ratio${sc.activeW < 100 ? ', across the areas you’ve started' : ''}. Depth beats volume — piling up easy goals won’t inflate it.</p>
            <div class="score-breakdown">
              ${sc.pillars.map((p) => `
                <div class="sbrk ${p.active ? '' : 'off'}">
                  <div class="sbrk-top"><span class="sbrk-l">${icons[p.icon]}${p.label} <em>${p.weight}%</em></span><span class="sbrk-pts">${p.active ? `${p.points} / ${p.weight}` : 'locked'}</span></div>
                  <div class="sbrk-bar"><i style="width:${Math.round((p.active ? p.val : 0) * 100)}%"></i></div>
                  <div class="sbrk-detail">${esc(p.detail)}</div>
                </div>`).join('')}
            </div>
          </div>
        </div>
        ${contribRows ? `<div class="score-sub"><div class="score-sub-head">${icons.tag}Where your completions came from</div><div class="card glass lumen">${contribRows}</div></div>` : ''}
        ${hist.length > 1 ? `<div class="score-sub"><div class="score-sub-head">${icons.chart}Score by year</div><div class="score-hist">${hist.map((h) => `<button class="score-hist-item ${h.y === year ? 'on' : ''}" data-action="go-year" data-y="${h.y}"><span class="shist-y">${h.y}</span><span class="shist-s band-${scoreBand(h.score)}">${h.score}</span></button>`).join('')}</div></div>` : ''}
      </section>`;
  }

  function categoryMixHTML(year) {
    const bd = categoryBreakdown(year);
    const all = allCats();
    const entries = Object.entries(bd).filter(([id]) => id !== '__none');
    const totalCategorized = entries.reduce((n, [, v]) => n + v.total, 0);
    if (!totalCategorized) return '';
    entries.sort((a, b) => b[1].total - a[1].total);
    const seg = entries.map(([id, v]) => `<span class="mix-seg" style="--cc:${all[id].c};flex:${v.total}" title="${esc(all[id].name)}: ${v.total}"></span>`).join('');
    const legend = entries.map(([id, v]) => `<button class="mix-leg" data-action="filter-cat" data-cat="${id}" style="--cc:${all[id].c}"><i></i>${esc(all[id].name)} <b>${v.done}/${v.total}</b></button>`).join('');
    return `
      <section class="section">
        <div class="section-head"><h2>By category</h2><button class="btn btn-ghost sm" data-action="nav" data-view="goals">All goals ${icons.right}</button></div>
        <div class="card glass lumen mix-card">
          <div class="mix-bar">${seg}</div>
          <div class="mix-legend">${legend}</div>
        </div>
      </section>`;
  }

  // Grow chart bars after paint so the CSS height transition animates.
  function drawSparks() {
    if (P.reduceMotion) {
      $$('.strip-fill[data-h]', root).forEach((el) => { el.style.height = el.dataset.h + '%'; });
      $$('.ins-fill[data-h]', root).forEach((el) => { el.style.height = el.dataset.h + '%'; });
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      $$('.strip-fill[data-h]', root).forEach((el) => { el.style.height = el.dataset.h + '%'; });
      $$('.ins-fill[data-h]', root).forEach((el) => { el.style.height = el.dataset.h + '%'; });
    }));
  }

  function monthCard(m) {
    const st = monthStatus(S.year, m);
    const gs = goalsFor(S.year, m);
    const done = gs.filter((g) => g.done).length;
    const pct = gs.length ? Math.round((done / gs.length) * 100) : 0;
    const allDone = gs.length > 0 && done === gs.length;
    const pill = st === 'current' ? '<span class="pill pill-accent"><i></i>Now</span>'
      : allDone ? `<span class="pill pill-success">${icons.check}Done</span>`
      : st === 'future' ? `<span class="pill">${icons.lock}Locked</span>`
      : '<span class="pill">Closed</span>';
    const items = gs.slice(0, 3).map((g) => {
      const cls = g.done ? 'done' : st === 'past' ? 'missed' : '';
      return `<li class="${cls}"><span class="mark">${g.done ? icons.check : ''}</span><span>${esc(g.title)}</span></li>`;
    }).join('');
    const more = gs.length > 3 ? `<li class="more">+${gs.length - 3} more</li>` : '';
    const empty = `<li class="ghost">${st === 'past' ? 'Nothing was planned' : 'No goals yet'}</li>`;
    return `
      <button class="mcard glass lumen tilt s-${st}" data-action="open-month" data-m="${m}">
        <div class="mc-head"><span class="mc-name">${MONTHS[m]}</span>${pill}</div>
        <div class="mc-meta">${gs.length ? `${plural(gs.length, 'goal')} · ${done} completed` : '—'}</div>
        <ul class="mc-list">${items || empty}${more}</ul>
        <div class="mc-foot"><div class="bar ${allDone ? 'success' : ''}"><i style="width:${pct}%"></i></div><span>${pct}%</span></div>
      </button>`;
  }

  function goalRow(g, st) {
    const nSteps = goalSteps(g).length;
    const dSteps = stepsDone(g);
    const stepsReady = nSteps > 0 && dSteps === nSteps;
    const stepsBadge = nSteps
      ? `<span class="g-steps ${stepsReady ? 'ready' : ''}">${stepsReady ? icons.listCheck : icons.list}${dSteps}/${nSteps}</span>`
      : '';
    let meta, check, primary = '';
    if (g.done) {
      meta = `<div class="g-meta ok">${icons.check}${hasProof(g) ? `Proven ${fmtDate(g.completedAt)}<span class="sep">·</span>${plural(g.proofCount, 'proof')}${verifyTag(g)}` : `Completed ${fmtDate(g.completedAt)}`}</div>`;
      check = st === 'current' ? `title="Undo completion">${icons.check}` : `disabled title="Locked: this month has ended">${icons.check}`;
    } else if (st === 'current') {
      const bd = blockedDeps(g);
      if (bd.length) {
        meta = `<div class="g-meta">${icons.layers}Waiting on ${bd.length === 1 ? `“${esc(bd[0].title)}”` : plural(bd.length, 'prerequisite')}</div>`;
        check = `title="Finish prerequisites first">${icons.check}`;
        primary = `<button class="btn btn-secondary sm" data-action="open-goal" data-id="${g.id}">${icons.layers}Prerequisites</button>`;
      } else if (nSteps && !stepsReady) {
        meta = `<div class="g-meta">${icons.list}${dSteps} of ${nSteps} steps done<span class="sep">·</span>finish them to complete</div>`;
        check = `title="Finish all steps first">${icons.check}`;
        primary = `<button class="btn btn-secondary sm" data-action="open-goal" data-id="${g.id}">${icons.list}Steps ${dSteps}/${nSteps}</button>`;
      } else {
        meta = nSteps
          ? `<div class="g-meta ok">${icons.check}All steps done<span class="sep">·</span>ready to complete</div>`
          : `<div class="g-meta">${icons.check}Ready to complete<span class="sep">·</span>proof optional</div>`;
        check = `title="Complete goal">${icons.check}`;
        primary = `<button class="btn btn-secondary sm" data-action="toggle" data-id="${g.id}">${icons.check}Complete</button>`;
      }
    } else if (st === 'future') {
      meta = `<div class="g-meta">${icons.lock}Unlocks ${fmtDate(new Date(g.year, g.month, 1))}${nSteps ? `<span class="sep">·</span>${dSteps}/${nSteps} steps planned` : ''}</div>`;
      check = `disabled title="You can complete this in ${MONTHS[g.month]} ${g.year}">${icons.lock}`;
      primary = `<button class="btn btn-ghost sm" data-action="open-goal" data-id="${g.id}">${icons.list}Plan steps</button>`;
    } else {
      meta = `<div class="g-meta miss">${icons.x}Missed. The month ended</div>`;
      check = `disabled title="This month has ended">${icons.lock}`;
    }
    const tags = (catOf(g) ? catChip(g) : '')
      + (g.deadline && !g.done ? `<span class="g-due ${isOverdue(g) ? 'over' : deadlineMisfit(g) ? 'fix' : ''}">${deadlineMisfit(g) ? icons.alert : icons.clock}${esc(deadlineText(g))}</span>` : '')
      + (goalLinks(g).length ? `<span class="g-due">${icons.link}${plural(goalLinks(g).length, 'link')}</span>` : '');
    return `
      <li class="goal-row ${g.done ? 'is-done' : ''} ${isOverdue(g) ? 'is-overdue' : ''} ${S.newGoalId === g.id ? 'is-new' : ''}" data-action="open-goal" data-id="${g.id}" title="Open goal and steps">
        <button class="gcheck" data-action="toggle" data-id="${g.id}" aria-label="${g.done ? 'Completed' : 'Complete'}: ${esc(g.title)}" ${check}</button>
        <div class="g-main">
          <div class="g-title">${esc(g.title)}${stepsBadge}</div>
          ${meta}
          ${tags ? `<div class="g-tags">${tags}</div>` : ''}
          ${g.done && g.note ? `<div class="g-note">${esc(g.note)}</div>` : ''}
          ${g.done ? `<div class="thumbs" data-goal="${g.id}"></div>` : ''}
        </div>
        <div class="g-actions">
          ${primary}
          <button class="icon-btn sm danger g-del" data-action="delete" data-id="${g.id}" aria-label="Delete goal" title="Delete goal">${icons.trash}</button>
        </div>
      </li>`;
  }

  /* ---------- Goals page (all goals for the year, filterable) ---------- */
  function goalsHTML() {
    const all = allCats();
    const gs = yearGoals(S.year).slice().sort((a, b) => (a.month - b.month) || (a.createdAt - b.createdAt));
    const fcat = S.filter.cat, fstat = S.filter.status;
    const match = (g) => {
      if (fcat !== 'all' && (fcat === '__none' ? g.category && all[g.category] : g.category !== fcat)) return false;
      if (fstat === 'done' && !g.done) return false;
      if (fstat === 'open' && g.done) return false;
      if (fstat === 'overdue' && !isOverdue(g)) return false;
      if (fstat === 'soon' && !isDueSoon(g)) return false;
      if (fstat === 'fix' && !needsDeadlineFix(g)) return false;
      return true;
    };
    const shown = gs.filter(match);
    const catFilters = [['all', 'All'], ...Object.entries(all).map(([id, c]) => [id, c.name]), ['__none', 'Uncategorized']]
      .map(([id, name]) => `<button class="fchip ${fcat === id ? 'on' : ''}" data-action="filter-cat" data-cat="${id}">${id !== 'all' && id !== '__none' ? `<i class="fdot" style="background:${all[id].c}"></i>` : ''}${esc(name)}</button>`).join('');
    const statFilters = [['all', 'All'], ['open', 'In progress'], ['done', 'Completed'], ['overdue', 'Overdue'], ['soon', 'Due soon'], ...(fstat === 'fix' || gs.some(needsDeadlineFix) ? [['fix', 'Deadline to fix']] : [])]
      .map(([id, name]) => `<button class="fchip ${fstat === id ? 'on' : ''}" data-action="filter-status" data-status="${id}">${esc(name)}</button>`).join('');

    let list;
    if (!gs.length) {
      list = emptyState(icons.target, `No goals for ${S.year} yet`, 'Plan a goal for any month — add milestones, a category and a deadline, then complete it in its month.', `<button class="btn btn-primary sm" data-action="quick-add">${icons.plus}New goal</button>`);
    } else if (!shown.length) {
      list = emptyState(icons.target, 'Nothing matches these filters', 'Try a different category or status.', `<button class="btn btn-secondary sm" data-action="clear-filters">Clear filters</button>`);
    } else {
      const byMonth = {};
      shown.forEach((g) => { (byMonth[g.month] = byMonth[g.month] || []).push(g); });
      list = Object.keys(byMonth).map(Number).sort((a, b) => a - b).map((m) => `
        <div class="goals-group">
          <div class="goals-group-head"><span class="month-link s-${monthStatus(S.year, m)}" data-action="open-month" data-m="${m}"><span class="ml-dot"></span>${MONTHS[m]}</span><span class="goals-group-n">${plural(byMonth[m].length, 'goal')}</span></div>
          <ul class="goal-list cards">${byMonth[m].map((g) => goalRow(g, monthStatus(S.year, m))).join('')}</ul>
        </div>`).join('');
    }

    return `
      <header class="page-head between">
        <div><h1>Goals</h1><p class="page-sub">Every goal you've planned for ${S.year}.</p></div>
        <button class="btn btn-primary" data-action="quick-add">${icons.plus}New goal</button>
      </header>
      <div class="filters">
        <div class="filter-row"><span class="filter-label">${icons.tag}Category</span><div class="fchips">${catFilters}</div></div>
        <div class="filter-row"><span class="filter-label">${icons.listCheck}Status</span><div class="fchips">${statFilters}</div></div>
      </div>
      <div class="goals-list">${list}</div>`;
  }

  /* ---------- Planner page (the 12-month grid) ---------- */
  function plannerHTML() {
    return `
      <header class="page-head between">
        <div><h1>Planner</h1><p class="page-sub">Plan across all twelve months. Each unlocks on its 1st; complete goals in their month.</p></div>
        <button class="btn btn-primary" data-action="quick-add">${icons.plus}New goal</button>
      </header>
      <div class="legend plan-legend">
        <span><i style="background:var(--accent)"></i>Open now</span>
        <span><i style="box-shadow:inset 0 0 0 1.5px var(--text-3)"></i>Locked</span>
        <span><i style="background:var(--success)"></i>Completed</span>
        <span><i style="box-shadow:inset 0 0 0 1.5px var(--danger)"></i>Missed</span>
      </div>
      <div class="mgrid">${MONTHS.map((_, m) => monthCard(m)).join('')}</div>`;
  }

  /* ---------- Insights page (analytics) ---------- */
  function insightsHTML() {
    const s = yearStats(S.year);
    const best = bestMonth(S.year);
    const all = allCats();
    const bd = categoryBreakdown(S.year);
    const awaiting = yearGoals(S.year).filter((g) => !g.done && monthStatus(g.year, g.month) === 'current').sort((a, b) => a.month - b.month);
    const overdue = yearGoals(S.year).filter((g) => isOverdue(g));

    if (!s.total) {
      return `
        <header class="page-head"><div><h1>Insights</h1><p class="page-sub">Your performance for ${S.year}.</p></div></header>
        ${emptyState(icons.chart, 'No data yet', 'Plan and complete a few goals and your charts, trends and category breakdown will appear here.', `<button class="btn btn-primary sm" data-action="nav" data-view="planner">Open planner</button>`)}`;
    }

    // Monthly completion chart
    const maxTotal = Math.max(1, ...MONTHS.map((_, m) => monthStats(S.year, m).total));
    const bars = MONTHS.map((_, m) => {
      const st = monthStats(S.year, m);
      const h = st.total ? Math.round((st.total / maxTotal) * 100) : 0;
      const dh = st.total ? Math.round((st.done / maxTotal) * 100) : 0;
      return `<button class="ins-col" data-action="open-month" data-m="${m}" title="${MONTHS[m]}: ${st.done}/${st.total} completed">
          <span class="ins-track"><span class="ins-fill plan" data-h="${h}" style="height:0%"></span><span class="ins-fill done" data-h="${dh}" style="height:0%"></span></span>
          <span class="ins-m">${MON[m]}</span>
        </button>`;
    }).join('');

    const catRows = Object.entries(bd).sort((a, b) => b[1].total - a[1].total).map(([id, v]) => {
      const c = id === '__none' ? { name: 'Uncategorized', c: 'var(--text-3)' } : all[id];
      const rate = v.total ? Math.round((v.done / v.total) * 100) : 0;
      return `<div class="catrow">
          <span class="catrow-name"><i style="background:${c.c}"></i>${esc(c.name)}</span>
          <span class="catrow-bar"><i style="width:${rate}%;background:${c.c}"></i></span>
          <span class="catrow-n">${v.done}/${v.total}</span>
        </div>`;
    }).join('');

    return `
      <header class="page-head"><div><h1>Insights</h1><p class="page-sub">Your performance for ${S.year}.</p></div></header>

      ${scoreHeroHTML(S.year)}

      <section class="ins-kpis">
        ${insKpi(s.rate + '%', 'Completion rate', `${s.done} of ${s.total}`)}
        ${insKpi(s.done, 'Completed', s.proofs ? plural(s.proofs, 'proof') + ' attached' : `in ${S.year}`)}
        ${insKpi(s.missed, 'Missed', 'from closed months', s.missed ? 'bad' : '')}
        ${insKpi(best ? MON[best.m] : '—', 'Best month', best ? `${best.rate}% rate` : 'none yet')}
      </section>

      <section class="section">
        <div class="section-head"><h2>Goals by month</h2><div class="legend"><span><i style="background:color-mix(in srgb,var(--accent) 35%,transparent)"></i>Planned</span><span><i style="background:var(--success)"></i>Completed</span></div></div>
        <div class="card glass lumen ins-chart-card"><div class="ins-chart">${bars}</div></div>
      </section>

      <section class="section">
        <div class="section-head"><h2>By category</h2></div>
        <div class="card glass lumen">${catRows || '<div class="muted-row">No categories assigned yet.</div>'}</div>
      </section>

      ${activeHabits().length ? `
      <section class="section">
        <div class="section-head"><h2>Habit consistency</h2><button class="btn btn-ghost sm" data-action="nav" data-view="habits">Habits ${icons.right}</button></div>
        <div class="card glass lumen">${activeHabits().map((h) => {
          const hst = habitStats(h);
          return `<div class="catrow"><span class="catrow-name"><i style="background:${h.color || '#6e79f2'}"></i>${esc(h.title)}</span><span class="catrow-bar"><i style="width:${hst.rate}%;background:${h.color || '#6e79f2'}"></i></span><span class="catrow-n">${hst.rate}%</span></div>`;
        }).join('')}</div>
      </section>` : ''}

      <section class="section">
        <div class="section-head"><h2>Needs attention</h2></div>
        <div class="card glass lumen">
          ${overdue.length ? `<div class="attn-head miss">${icons.alert}${plural(overdue.length, 'goal')} overdue</div><ul class="goal-list flush">${overdue.slice(0, 5).map((g) => goalRow(g, monthStatus(g.year, g.month))).join('')}</ul>` : ''}
          ${awaiting.length ? `<div class="attn-head">${icons.clock}${plural(awaiting.length, 'goal')} still open this month</div><ul class="goal-list flush">${awaiting.slice(0, 5).map((g) => goalRow(g, 'current')).join('')}</ul>`
            : (overdue.length ? '' : `<div class="muted-row">${icons.check} Nothing needs attention right now. Nice work.</div>`)}
        </div>
      </section>`;
  }
  const insKpi = (n, label, sub, cls = '') => `<div class="card glass lumen ins-kpi"><div class="ins-kpi-n ${cls}">${n}</div><div class="ins-kpi-l">${label}</div><div class="ins-kpi-s">${sub}</div></div>`;

  /* ---------- Archive page (years + closed months) ---------- */
  function archiveHTML() {
    const years = scoreYears();
    const yearChips = years.map((y) => `<button class="arch-chip ${y === S.year ? 'on' : ''}" data-action="go-year" data-y="${y}">${y}</button>`).join('');
    const hasData = yearGoals(S.year).some((g) => g.done) || S.reflections.some((r) => r.year === S.year && hasReflectionText(r));
    return `
      <header class="page-head between">
        <div><h1>Archive</h1><p class="page-sub">Your year as a timeline — every goal you completed, and what you learned.</p></div>
        ${hasData ? `<button class="btn btn-primary" data-action="open-yearbook" data-y="${S.year}">${icons.trophy}${S.year} Yearbook</button>` : ''}
      </header>
      ${years.length ? `<div class="arch-chips">${yearChips}</div>` : ''}
      ${timelineHTML(S.year)}`;
  }

  function timelineHTML(year) {
    const blocks = [];
    for (let m = 0; m < 12; m++) {
      const proven = goalsFor(year, m).filter((g) => g.done).sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
      const refl = getReflection(year, m);
      const hasR = hasReflectionText(refl);
      if (!proven.length && !hasR) continue;
      const stt = monthStats(year, m);
      blocks.push(`
        <div class="tl-block">
          <div class="tl-rail"><span class="tl-dot"></span></div>
          <div class="tl-content">
            <div class="tl-month"><button class="tl-month-btn" data-action="open-month" data-m="${m}">${MONTHS[m]}</button><span class="tl-month-meta">${stt.total ? `${stt.done}/${stt.total} completed` : ''}</span>${stt.total && stt.done === stt.total ? completeBadge() : ''}</div>
            ${proven.map((g) => `
              <div class="tl-goal">
                <div class="tl-goal-head"><span class="tl-check">${icons.check}</span><span class="tl-title">${esc(g.title)}</span>${catOf(g) ? catChip(g) : ''}</div>
                <div class="tl-meta">${icons.calendar}${g.completedAt ? fmtDate(g.completedAt) : MONTHS[m]}${hasProof(g) ? ` · ${plural(g.proofCount, 'proof')}` : ''}</div>
                ${g.note ? `<div class="tl-note">${esc(g.note)}</div>` : ''}
                ${g.proofCount ? `<div class="thumbs" data-goal="${g.id}"></div>` : ''}
              </div>`).join('')}
            ${hasR ? `<div class="tl-reflect">${icons.book}<div class="tl-reflect-body"><strong>Monthly reflection</strong>${REFLECT_Q.filter((q) => refl[q.k]).map((q) => `<div class="rp-item"><span class="rp-q">${q.q}</span><span class="rp-a">${esc(refl[q.k])}</span></div>`).join('')}</div></div>` : ''}
          </div>
        </div>`);
    }
    if (!blocks.length) return emptyState(icons.archive, `Nothing recorded for ${year} yet`, 'Complete a goal or write a monthly reflection and it becomes part of your timeline.');
    return `<div class="timeline">${blocks.join('')}</div>`;
  }

  function emptyState(icon, title, body, action = '') {
    return `<div class="empty-state card glass lumen">
      <div class="es-icon">${icon}</div>
      <strong>${title}</strong>
      <p>${body}</p>
      ${action}
    </div>`;
  }

  /* ---------- Personal Yearbook (annual report) ---------- */
  function openYearbook(year) {
    const sc = computeScore(year);
    const st = yearStats(year);
    const best = bestMonth(year);
    const all = allCats();
    const bd = categoryBreakdown(year);
    let topCat = null;
    // Rank by COMPLETED goals only; ignore categories with none; ties → higher rate → name (stable).
    Object.entries(bd).forEach(([id, v]) => {
      if (id === '__none' || v.done <= 0) return;
      const rate = v.total ? v.done / v.total : 0;
      if (!topCat) { topCat = { id, rate, ...v }; return; }
      const better = v.done > topCat.done
        || (v.done === topCat.done && rate > topCat.rate)
        || (v.done === topCat.done && rate === topCat.rate && (all[id] && all[topCat.id] && all[id].name.toLowerCase() < all[topCat.id].name.toLowerCase()));
      if (better) topCat = { id, rate, ...v };
    });
    const proven = yearGoals(year).filter((g) => g.done).sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
    const hs = activeHabits();
    let topHabit = null;
    hs.forEach((h) => { const s = habitStats(h); if (!topHabit || s.best > topHabit.best) topHabit = { h, ...s }; });
    const refls = S.reflections.filter((r) => r.year === year && hasReflectionText(r)).sort((a, b) => a.month - b.month);
    const monthsUsed = new Set(yearGoals(year).map((g) => g.month)).size;

    const stat = (n, l) => `<div class="yb-stat"><span class="yb-stat-n">${n}</span><span class="yb-stat-l">${l}</span></div>`;
    const inner = `
      <button class="icon-btn sm yb-close" data-action="close-modal" aria-label="Close" title="Close">${icons.x}</button>
      <div class="yb-scroll">
        <div class="yb-hero">
          <div class="yb-eyebrow">${icons.sparkle}Your year in review</div>
          <div class="yb-year">${year}</div>
          <div class="yb-score"><div class="score-ring lg band-${scoreBand(sc.score)}" style="--p:${sc.score}"><b>${sc.score}</b><span class="score-of">/100</span></div><div class="yb-score-label">${scoreLabel(sc.score)}<span>Twelve Score</span></div></div>
        </div>
        <div class="yb-stats">
          ${stat(st.total, 'Goals planned')}
          ${stat(st.done, 'Completed')}
          ${stat(st.missed, 'Missed')}
          ${stat(st.rate + '%', 'Completion')}
          ${stat(st.proofs, 'Proofs')}
          ${stat(monthsUsed, 'Months active')}
        </div>
        <div class="yb-cards">
          <div class="yb-card"><div class="yb-card-l">${icons.trophy}Most productive month</div><div class="yb-card-v">${best ? MONTHS[best.m] : '—'}</div><div class="yb-card-s">${best ? `${plural(best.done, 'goal')} completed · ${best.rate}%` : 'No month stood out yet'}</div></div>
          <div class="yb-card"><div class="yb-card-l">${icons.tag}Top category</div><div class="yb-card-v">${topCat ? esc(all[topCat.id].name) : proven.length ? 'Uncategorized' : '—'}</div><div class="yb-card-s">${topCat ? `${plural(topCat.done, 'goal')} completed of ${topCat.total}` : proven.length ? 'No category on your completed goals' : 'No completed goals yet'}</div></div>
          <div class="yb-card"><div class="yb-card-l">${icons.flame}Longest habit streak</div><div class="yb-card-v">${topHabit ? plural(topHabit.best, 'day') : '—'}</div><div class="yb-card-s">${topHabit ? esc(topHabit.h.title) : 'No habits yet'}</div></div>
        </div>
        ${proven.length ? `<div class="yb-section"><div class="yb-sec-head">${icons.check}${plural(proven.length, 'goal')} you completed</div><div class="yb-highlights">${proven.map((g) => `<div class="yb-hl"><span class="yb-hl-check">${icons.check}</span><span class="yb-hl-title">${esc(g.title)}</span><span class="yb-hl-month">${MON[g.month]}</span></div>`).join('')}</div></div>` : ''}
        ${refls.length ? `<div class="yb-section"><div class="yb-sec-head">${icons.book}In your words</div><div class="yb-quotes">${refls.map((r) => `<div class="yb-quote"><span class="yb-quote-m">${MONTHS[r.month]}</span><p>“${esc(r.a1 || r.a3 || r.a4 || r.a2)}”</p></div>`).join('')}</div></div>` : ''}
        <div class="yb-foot">${LOGO}<span>Made with Twelve</span><button class="btn btn-secondary sm" id="yb-copy">${icons.file}Copy summary</button></div>
      </div>`;
    const modal = openModal(inner, 'yearbook');
    $('#yb-copy', modal)?.addEventListener('click', () => {
      const lines = [
        `My ${year} in review — Twelve`,
        `Twelve Score: ${sc.score}/100 (${scoreLabel(sc.score)})`,
        `${st.done}/${st.total} goals completed (${st.rate}%) across ${plural(monthsUsed, 'month')}`,
        best ? `Most productive month: ${MONTHS[best.m]} (${best.rate}%)` : '',
        topCat ? `Top category: ${all[topCat.id].name} (${topCat.done}/${topCat.total})` : '',
        topHabit ? `Longest habit streak: ${plural(topHabit.best, 'day')} — ${topHabit.h.title}` : '',
        proven.length ? `\nCompleted: ${proven.map((g) => g.title).join(', ')}` : ''
      ].filter(Boolean).join('\n');
      copyText(lines);
    });
  }

  /* ---------- Habits page ---------- */
  function habitsTodayCardHTML() {
    const due = activeHabits().filter(dueToday);
    const doneCount = due.filter(doneToday).length;
    return `
      <section class="section">
        <div class="section-head"><h2>Today’s habits</h2><button class="btn btn-ghost sm" data-action="nav" data-view="habits">All habits ${icons.right}</button></div>
        <div class="card glass lumen habit-today">
          ${due.length ? `<div class="ht-head"><strong>${doneCount}/${due.length} done</strong><span>${doneCount === due.length ? 'All done — nice.' : 'Tap to check off'}</span></div>
          <div class="ht-chips">${due.map((h) => `<button class="ht-chip ${doneToday(h) ? 'on' : ''}" data-action="habit-check" data-id="${h.id}" style="--hc:${h.color || HABIT_COLORS[0]}"><span class="ht-tick">${icons.check}</span>${esc(h.title)}</button>`).join('')}</div>`
            : `<div class="ht-head"><strong>Nothing scheduled today</strong><span>Enjoy the rest day.</span></div>`}
        </div>
      </section>`;
  }

  function habitsHTML() {
    const hs = activeHabits();
    if (!hs.length) {
      return `
        <header class="page-head between"><div><h1>Habits</h1><p class="page-sub">Build consistency with recurring habits. They're separate from goals, but feed your Insights.</p></div>
          <button class="btn btn-primary" data-action="new-habit">${icons.plus}New habit</button></header>
        ${emptyState(icons.repeat, 'No habits yet', 'Create a daily or weekly habit — meditate, read, train — and keep the streak alive.', `<button class="btn btn-primary sm" data-action="new-habit">${icons.plus}New habit</button>`)}`;
    }
    const cons = habitConsistency();
    const due = hs.filter(dueToday);
    const doneCount = due.filter(doneToday).length;
    const todayStrip = due.length ? `
      <div class="card glass lumen habit-today">
        <div class="ht-head"><strong>Today</strong><span>${doneCount}/${due.length} done · ${DOW[new Date().getDay()]}</span></div>
        <div class="ht-chips">${due.map((h) => `
          <button class="ht-chip ${doneToday(h) ? 'on' : ''}" data-action="habit-check" data-id="${h.id}" style="--hc:${h.color || HABIT_COLORS[0]}">
            <span class="ht-tick">${icons.check}</span>${esc(h.title)}
          </button>`).join('')}</div>
      </div>` : `<div class="card glass lumen banner">${icons.check}<div><strong>Nothing scheduled today</strong> <span>· Enjoy the rest day, or add a habit.</span></div></div>`;

    return `
      <header class="page-head between">
        <div><h1>Habits</h1><p class="page-sub">${plural(hs.length, 'habit')}${cons ? ` · ${cons.rate}% kept over 30 days` : ''}.</p></div>
        <button class="btn btn-primary" data-action="new-habit">${icons.plus}New habit</button>
      </header>
      ${todayStrip}
      <div class="habit-grid">${hs.map(habitCard).join('')}</div>`;
  }

  function habitCard(h) {
    const color = h.color || HABIT_COLORS[0];
    const streak = habitStreak(h);
    const st = habitStats(h);
    const due = dueToday(h), done = doneToday(h);
    return `
      <div class="habit-card card glass lumen" style="--hc:${color}">
        <div class="habit-top">
          <button class="habit-check ${done ? 'on' : ''}" data-action="habit-check" data-id="${h.id}" ${due ? '' : 'disabled'} title="${due ? (done ? 'Mark not done today' : 'Mark done today') : 'Not scheduled today'}" aria-label="Toggle ${esc(h.title)} today">${icons.check}</button>
          <div class="habit-meta">
            <div class="habit-name">${esc(h.title)}</div>
            <div class="habit-sub">${esc(scheduleText(h))} · <span class="habit-streak">${icons.flame}${plural(streak, 'day')}</span></div>
          </div>
          <div class="habit-actions">
            <button class="icon-btn sm" data-action="edit-habit" data-id="${h.id}" aria-label="Edit habit" title="Edit">${icons.pencil}</button>
            <button class="icon-btn sm danger" data-action="del-habit" data-id="${h.id}" aria-label="Delete habit" title="Delete">${icons.trash}</button>
          </div>
        </div>
        ${habitCalendarHTML(h)}
        <div class="habit-foot">
          <span>${icons.flame}Best ${plural(st.best, 'day')}</span>
          <span>${st.rate}% kept</span>
          <span>${st.done}/${st.scheduled} done</span>
        </div>
      </div>`;
  }

  function habitCalendarHTML(h) {
    const weeks = 14;
    const log = habitLog(h);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = new Date(today); end.setDate(end.getDate() + (6 - today.getDay())); // Saturday this week
    const start = new Date(end); start.setDate(start.getDate() - (weeks * 7 - 1)); // Sunday
    const floor = (h.createdAt || Date.now()) - 86400000;
    let cells = '';
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const future = d > today;
      const before = d.getTime() < floor;
      const sched = scheduledOn(h, d);
      const done = !!log[dayKey(d)];
      let cls = 'hc-cell';
      if (future || before) cls += ' empty';
      else if (!sched) cls += ' off';
      else if (done) cls += ' done';
      else cls += ' todo';
      const clickable = !future && !before && sched;
      cells += `<span class="${cls}" ${clickable ? `data-action="habit-day" data-id="${h.id}" data-day="${dayKey(d)}"` : ''} title="${dayKey(d)}${sched ? '' : ' · off'}"></span>`;
    }
    return `<div class="hc-grid">${cells}</div>`;
  }

  async function saveHabit(h) { h.updatedAt = Date.now(); await dbWrite(['habits'], (t) => t.objectStore('habits').put(h)); Sync.push('habits', h); }
  async function addHabit({ title, schedule, color }) {
    title = String(title || '').trim().replace(/\s+/g, ' ');
    if (!title) throw new Error('Name your habit first.');
    if (schedule.type === 'weekly' && !(schedule.days || []).length) throw new Error('Pick at least one day.');
    const h = { id: uid(), email: S.user.email, title, schedule, color: color || HABIT_COLORS[0], createdAt: Date.now(), log: {}, archived: false };
    S.habits.push(h);
    await saveHabit(h);
    renderApp();
    return h;
  }
  async function updateHabit(id, patch) {
    const h = S.habits.find((x) => x.id === id);
    if (!h) return;
    if (patch.schedule?.type === 'weekly' && !(patch.schedule.days || []).length) throw new Error('Pick at least one day.');
    Object.assign(h, patch);
    await saveHabit(h);
    renderApp();
  }
  async function toggleHabitDay(id, key) {
    const h = S.habits.find((x) => x.id === id);
    if (!h) return;
    if (key > todayKey()) return; // no future
    const log = { ...habitLog(h) };
    if (log[key]) delete log[key]; else log[key] = true;
    h.log = log;
    await saveHabit(h);
    renderApp();
  }
  async function deleteHabit(id) {
    const h = S.habits.find((x) => x.id === id);
    if (!h) return;
    const ok = await confirmDialog({ title: 'Delete this habit?', icon: icons.trash, body: `<strong>“${esc(h.title)}”</strong> and its entire history will be permanently removed.`, confirm: 'Delete habit', danger: true });
    if (!ok) return;
    S.habits = S.habits.filter((x) => x.id !== id);
    await dbWrite(['habits'], (t) => t.objectStore('habits').delete(id));
    Sync.tombstone('habits', id);
    renderApp();
    toast('Habit deleted');
  }

  function openHabitEditor(id) {
    const existing = id ? S.habits.find((x) => x.id === id) : null;
    // Stored as daily | weekly + days; the form offers daily | weekdays | custom.
    const draft = existing
      ? { title: existing.title, type: existing.schedule?.type !== 'weekly' ? 'daily' : isWeekdays(existing.schedule.days || []) ? 'weekdays' : 'custom', days: (existing.schedule?.days || []).slice(), color: existing.color || HABIT_COLORS[0] }
      : { title: '', type: 'daily', days: [1, 2, 3, 4, 5], color: HABIT_COLORS[0] };
    const modal = openModal(`
      <div class="modal-icon">${icons.repeat}</div>
      <h3>${existing ? 'Edit habit' : 'New habit'}</h3>
      <label class="field"><span class="field-label">Habit</span>
        <input class="input" id="h-title" maxlength="60" placeholder="e.g. Read 20 minutes" value="${esc(draft.title)}"></label>
      <div class="field-label spaced">Repeat</div>
      <div class="seg" id="h-sched">
        <button class="seg-btn ${draft.type === 'daily' ? 'on' : ''}" data-type="daily">Every day</button>
        <button class="seg-btn ${draft.type === 'weekdays' ? 'on' : ''}" data-type="weekdays">Weekdays</button>
        <button class="seg-btn ${draft.type === 'custom' ? 'on' : ''}" data-type="custom">Custom</button>
      </div>
      <div class="h-days ${draft.type === 'custom' ? '' : 'hidden'}" id="h-days">
        ${DOW.map((d, i) => `<button class="hday ${draft.days.includes(i) ? 'on' : ''}" data-d="${i}">${d[0]}</button>`).join('')}
      </div>
      <div class="field-label spaced">Colour</div>
      <div class="h-colors" id="h-colors">
        ${HABIT_COLORS.map((c) => `<button class="hcolor ${draft.color === c ? 'on' : ''}" data-c="${c}" style="--c:${c}" aria-label="Colour"></button>`).join('')}
      </div>
      <div class="form-error" id="h-err" role="alert"></div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-primary" id="h-save">${existing ? 'Save changes' : 'Create habit'}</button>
      </div>`);
    const err = $('#h-err', modal);
    const showErr = (m) => { err.innerHTML = `${icons.alert}<span>${esc(m)}</span>`; err.classList.add('show'); };
    const clearErr = () => err.classList.remove('show');
    $('#h-title', modal).addEventListener('input', clearErr);
    $('#h-sched', modal).addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn'); if (!b) return;
      draft.type = b.dataset.type; clearErr();
      $$('.seg-btn', modal).forEach((x) => x.classList.toggle('on', x === b));
      $('#h-days', modal).classList.toggle('hidden', draft.type !== 'custom');
    });
    $('#h-days', modal).addEventListener('click', (e) => {
      const b = e.target.closest('.hday'); if (!b) return;
      const d = +b.dataset.d; clearErr();
      if (draft.days.includes(d)) draft.days = draft.days.filter((x) => x !== d); else draft.days.push(d);
      b.classList.toggle('on');
    });
    $('#h-colors', modal).addEventListener('click', (e) => {
      const b = e.target.closest('.hcolor'); if (!b) return;
      draft.color = b.dataset.c;
      $$('.hcolor', modal).forEach((x) => x.classList.toggle('on', x === b));
    });
    $('#h-save', modal).addEventListener('click', async () => {
      const title = $('#h-title', modal).value;
      let schedule;
      if (draft.type === 'daily') schedule = { type: 'daily' };
      else if (draft.type === 'weekdays') schedule = { type: 'weekly', days: [1, 2, 3, 4, 5] };
      else schedule = { type: 'weekly', days: draft.days.slice().sort() };
      try {
        if (existing) { await updateHabit(existing.id, { title: title.trim().replace(/\s+/g, ' ') || existing.title, schedule, color: draft.color }); toast('Habit updated'); }
        else { const h = await addHabit({ title, schedule, color: draft.color }); toast(`Added “${h.title}”`); }
        closeModal();
      } catch (ex) { showErr(ex.message); }
    });
    trackChanges(() => [$('#h-title', modal).value.trim(), draft.type, draft.type === 'custom' ? draft.days.slice().sort() : null, draft.color]);
    setTimeout(() => $('#h-title', modal)?.focus(), 40);
  }

  /* ---------- Monthly reflection ---------- */
  async function saveReflection(year, month, data) {
    let r = getReflection(year, month);
    if (!r) { r = { id: reflectionId(year, month), email: S.user.email, year, month }; S.reflections.push(r); }
    Object.assign(r, data, { updatedAt: Date.now() });
    await dbWrite(['reflections'], (t) => t.objectStore('reflections').put(r));
    Sync.push('reflections', r);
  }
  function openReflection(year, month) {
    const existing = getReflection(year, month) || {};
    const modal = openModal(`
      <div class="modal-icon">${icons.book}</div>
      <h3>${MONTHS[month]} ${year} reflection</h3>
      <p>A few minutes of honesty now is worth a lot later. ${P.cloudSync ? 'Synced to your account, so it’s on your other devices too.' : 'Saved on this device.'}</p>
      ${REFLECT_Q.map((q) => `
        <label class="field"><span class="field-label">${q.q}</span>
          <textarea class="input reflect-ta" id="r-${q.k}" maxlength="1000" placeholder="${esc(q.ph)}">${esc(existing[q.k] || '')}</textarea></label>`).join('')}
      <div class="modal-actions">
        <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-primary" id="r-save">${icons.check}Save reflection</button>
      </div>`, 'reflect');
    const save = $('#r-save', modal);
    const read = () => Object.fromEntries(REFLECT_Q.map((q) => [q.k, $(`#r-${q.k}`, modal).value.trim()]));
    // Nothing to save while blank, unless that clears a reflection that already exists.
    const check = () => { save.disabled = !hasReflectionText(read()) && !hasReflectionText(existing); save.title = save.disabled ? 'Write something first' : ''; };
    modal.addEventListener('input', check);
    check();
    trackChanges(read);
    save.addEventListener('click', async () => {
      const data = read();
      await saveReflection(year, month, data);
      closeModal();
      renderSheet(); renderApp();
      toast(`${MONTHS[month]} reflection ${hasReflectionText(data) ? 'saved' : 'cleared'}`);
    });
    setTimeout(() => $('#r-a1', modal)?.focus(), 40);
  }
  function reflectionBlockHTML(year, month) {
    const st = monthStatus(year, month);
    if (st === 'future') return '';
    const r = getReflection(year, month);
    const has = hasReflectionText(r);
    return `
      <div class="reflect-block">
        <div class="reflect-head">${icons.book}<div><strong>Monthly reflection</strong><span>${has ? 'Look back on how the month went.' : (st === 'past' ? 'This month has ended — capture what you learned.' : 'Jot down progress any time this month.')}</span></div>
          <button class="btn btn-secondary sm" data-action="open-reflection" data-y="${year}" data-m="${month}">${has ? `${icons.pencil}Edit` : `${icons.plus}Write`}</button></div>
        ${has ? `<div class="reflect-preview">${REFLECT_Q.filter((q) => r[q.k]).map((q) => `<div class="rp-item"><span class="rp-q">${q.q}</span><span class="rp-a">${esc(r[q.k])}</span></div>`).join('')}</div>` : ''}
      </div>`;
  }

  /* ---------- Settings ---------- */
  function settingsHTML() {
    const accounts = getAccounts();
    const engineLabel = S.voiceEngine === 'windows' ? 'Online (Windows speech service)'
      : S.voiceEngine === 'offline' ? 'Offline (built-in Windows dictation)' : 'Not tested yet';
    const voiceBanner = S.voiceEngine === 'offline'
      ? `<div class="notice voice-banner">${icons.alert}<span><strong>Using basic offline recognition.</strong> For accurate results, turn on <strong>Online speech recognition</strong> in Windows — it uses the same engine as Windows dictation.</span><button class="btn btn-secondary sm" data-action="speech-settings">Turn on</button></div>`
      : S.voiceEngine === 'windows'
      ? `<div class="notice voice-banner ok">${icons.check}<span><strong>Online recognition is on.</strong> You’re getting the most accurate voice input.</span></div>`
      : '';
    const swatches = Object.entries(THEMES).map(([k, t]) => `
      <button class="swatch ${P.theme === k ? 'selected' : ''}" data-action="set-theme" data-theme="${k}" style="--sw:${t.bg}" aria-pressed="${P.theme === k}">
        <span class="sw-preview"><i></i><i></i><b></b></span>
        <span class="sw-name">${P.theme === k ? icons.check : ''}${t.name}</span>
      </button>`).join('');
    return `
      <header class="page-head"><div><h1>Settings</h1><p class="page-sub">Manage your profile, appearance, voice input and accounts.</p></div></header>

      <section class="set-section">
        <div class="set-head"><h2>Profile</h2><p>Your Twelve account details.</p></div>
        <div class="card">
          <div class="set-row">
            <div class="set-label"><strong>Display name</strong><span>Shown in your greeting and the account menu.</span></div>
            <form class="set-control inline-form" id="name-form">
              <input class="input sm" id="set-name" maxlength="60" value="${esc(S.user.name)}" aria-label="Display name">
              <button class="btn btn-secondary sm" type="submit">Save</button>
            </form>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Email</strong><span>${esc(S.user.email)}</span></div>
            <div class="set-control"><span class="pill pill-success">${icons.check}Verified</span></div>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Password</strong><span>We’ll email you a secure link to choose a new one.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="reset-password">${icons.mail}Send reset link</button></div>
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Appearance</h2><p>Saved on this device.</p></div>
        <div class="card">
          <div class="set-block">
            <div class="set-label"><strong>Background</strong><span>Choose a theme, or pick any colour. Light colours switch the app to light mode.</span></div>
            <div class="swatches">
              ${swatches}
              <label class="swatch custom ${P.theme === 'custom' ? 'selected' : ''}" style="--sw:${P.customBg}" title="Pick a custom colour">
                <span class="sw-preview">${icons.pipette}<input type="color" id="custom-bg" value="${P.customBg}" aria-label="Custom background colour"></span>
                <span class="sw-name">${P.theme === 'custom' ? icons.check : ''}Custom</span>
              </label>
            </div>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Accent colour</strong><span>Used for buttons, progress and highlights.</span></div>
            <div class="set-control accents">
              ${Object.entries(ACCENTS).map(([k, a]) => `<button class="accent-dot ${P.accent === k ? 'selected' : ''}" style="--c:${a.c}" data-action="set-accent" data-accent="${k}" title="${a.name}" aria-label="${a.name}" aria-pressed="${P.accent === k}">${icons.check}</button>`).join('')}
              <button class="accent-dot ${P.accent === 'custom' ? 'selected' : ''}" style="--c:${esc(P.customAccent)}" data-action="set-accent" data-accent="custom" title="Custom accent" aria-label="Custom accent">${icons.check}</button>
            </div>
          </div>
          <div class="set-block">
            <div class="set-row" style="padding:0;border:0">
              <div class="set-label"><strong>Custom themes</strong><span>Design your own background + accent pair and save it.</span></div>
              <div class="set-control"><button class="btn btn-secondary sm" data-action="theme-builder">${icons.sparkle}Create theme</button></div>
            </div>
            ${P.customThemes.length ? `<div class="theme-saved">${P.customThemes.map((t) => `
              <div class="theme-chip ${P.theme === 'custom' && P.customBg === t.bg && P.accent === 'custom' && P.customAccent === t.accent ? 'on' : ''}">
                <button class="theme-apply" data-action="apply-theme" data-id="${t.id}" title="Apply ${esc(t.name)}" style="--tb:${t.bg};--ta:${t.accent}"><span class="theme-prev"><i></i><b></b></span><span class="theme-nm">${esc(t.name)}</span></button>
                <button class="icon-btn sm danger" data-action="del-theme" data-id="${t.id}" aria-label="Delete theme" title="Delete">${icons.x}</button>
              </div>`).join('')}</div>` : ''}
          </div>
          ${toggleRow('ambient', 'Ambient light', 'A soft wash of your accent colour behind the interface.')}
          ${toggleRow('celebrate', 'Celebrate completions', 'Confetti and an encouraging message for each goal, and a bigger celebration when you finish a month.')}
          ${toggleRow('reduceMotion', 'Reduce motion', 'Turn off animations and transitions.')}
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Keyboard shortcuts</h2><p>Rebind the quick actions. Press a key to set it.</p></div>
        <div class="card">
          ${shortcutRow('newGoal', 'New goal', 'Opens the quick-add palette.')}
          ${shortcutRow('voice', 'Add by voice', 'Starts voice capture in quick-add.')}
          ${shortcutRow('settings', 'Open settings', 'Used with Ctrl/⌘.', true)}
          <div class="set-row">
            <div class="set-label"><strong>Reset</strong><span>Restore the default shortcuts.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="reset-shortcuts">Reset to defaults</button></div>
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Categories</h2><p>Organize goals by area. Presets can't be removed; add your own below.</p></div>
        <div class="card">
          <div class="set-block">
            <div class="cat-grid">
              ${Object.entries(allCats()).map(([id, c]) => `
                <div class="cat-item">
                  <span class="cat-swatch" style="background:${c.c}"></span>
                  <span class="cat-nm">${esc(c.name)}</span>
                  ${c.custom ? `<button class="icon-btn sm danger" data-action="del-cat" data-cat="${id}" aria-label="Delete ${esc(c.name)}" title="Delete category">${icons.trash}</button>` : '<span class="cat-tag">Preset</span>'}
                </div>`).join('')}
            </div>
            <form class="cat-add" id="cat-form">
              <input type="color" id="cat-color" value="#6e79f2" aria-label="Category colour">
              <input class="input sm" id="cat-name" maxlength="${MAX_CAT_NAME}" autocomplete="off" placeholder="New category name…" aria-label="Category name" aria-describedby="cat-count">
              <span class="char-count" id="cat-count" aria-live="polite">0/${MAX_CAT_NAME}</span>
              <button class="btn btn-secondary sm" type="submit">${icons.plus}Add</button>
            </form>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Default category</strong><span>Pre-selected when you create a new goal.</span></div>
            <div class="set-control">
              <select class="input sm" id="default-cat" aria-label="Default category">
                <option value="">None</option>
                ${Object.entries(allCats()).map(([id, c]) => `<option value="${id}" ${P.defaultCategory === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Notifications</h2><p>${WEB ? 'Reminders in this browser. Press Send test to allow them.' : `Desktop reminders${window.twelve ? '' : ' (desktop app only)'}.`}</p></div>
        <div class="card">
          ${toggleRow('remindDeadlines', 'Deadline reminders', 'Banner + notification when a goal is due soon or overdue.')}
          ${toggleRow('notifyHabits', 'Habit reminders', 'A daily nudge about habits still due today.')}
          <div class="set-row">
            <div class="set-label"><strong>Test</strong><span>Send a sample desktop notification now.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="test-notify">Send test</button></div>
          </div>
        </div>
      </section>

      ${VERIFY_URL ? `
      <section class="set-section">
        <div class="set-head"><h2>Proof check</h2><p>${CONSENT_TEXT}</p></div>
        <div class="card"><div class="set-row">
          <div class="set-label"><strong>Check my proof images</strong><span>For people 18 or older. PDFs and videos are never sent.</span></div>
          <div class="set-control"><label class="toggle"><input type="checkbox" id="ai-toggle" ${Verify.consent() ? 'checked' : ''} aria-label="Check my proof images"><span></span></label></div>
        </div></div>
      </section>` : ''}

      <section class="set-section">
        <div class="set-head"><h2>Cloud sync</h2><p>Keep goals, habits and reflections in step across your devices. Proof files stay on each device.${WEB ? ' To see goals from the Windows app here, turn on Cloud sync there too.' : ''}</p></div>
        <div class="card">
          <div class="set-row">
            <div class="set-label"><strong>Sync this account</strong><span class="sync-line"><span class="sync-dot ${Sync.status}" id="sync-dot"></span><span id="sync-status">${syncStatusText(Sync.status)}</span></span></div>
            <div class="set-control">${window.twelve ? `<label class="toggle"><input type="checkbox" id="sync-toggle" ${P.cloudSync ? 'checked' : ''} aria-label="Cloud sync"><span></span></label>` : '<span class="pill">Desktop app only</span>'}</div>
          </div>
          ${P.cloudSync ? `<div class="set-row"><div class="set-label"><strong>Sync now</strong><span>Pull and push the latest changes.</span></div><div class="set-control"><button class="btn btn-secondary sm" data-action="sync-now">Sync now</button></div></div>` : ''}
          ${Sync.status === 'needs-setup' ? `
            <div class="notice voice-banner">${icons.alert}<span><strong>One-time setup in Firebase.</strong> Create a Firestore database (Production mode), then replace its Rules with the ones below and Publish. Then switch sync off and on.</span><button class="btn btn-secondary sm" data-action="sync-console">Open Firebase</button></div>
            <pre class="rules-box" id="rules-box">${esc(FIRESTORE_RULES)}</pre>
            <div class="set-footer"><button class="btn btn-secondary sm" data-action="copy-rules">${icons.file}Copy rules</button><button class="btn btn-secondary sm" data-action="sync-console">${icons.link}Open Firebase console</button></div>` : ''}
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Updates</h2><p>Twelve ${VERSION}. ${WEB ? 'The website is always the newest version.' : 'New versions download and install automatically.'}</p></div>
        <div class="card">
          <div class="set-row">
            ${WEB ? `<div class="set-label"><strong>Twelve for Windows</strong><span>The same goals in a desktop app.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="open-link" data-url="https://github.com/Rain77890/twelve/releases/latest">Download</button></div>` : `<div class="set-label"><strong>App updates</strong><span id="upd-status">${window.twelve && window.twelve.updates ? 'Up to date' : 'Available in the installed desktop app'}</span></div>
            <div class="set-control" id="upd-ctl"><button class="btn btn-secondary sm" data-action="update-check" ${window.twelve && window.twelve.updates ? '' : 'disabled'}>Check for updates</button></div>`}
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Data &amp; export</h2><p>Export your progress, or back up and restore everything on this device.</p></div>
        <div class="card">
          <div class="set-row">
            <div class="set-label"><strong>Export goals (CSV)</strong><span>A spreadsheet of every goal, for ${S.year}.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="export-csv">${icons.file}Export CSV</button></div>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Year report (PDF)</strong><span>A printable ${S.year} report with your score and highlights.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="export-pdf">${icons.file}Export PDF</button></div>
          </div>
          <div class="set-row">
            <div class="set-label"><strong>Backup &amp; restore</strong><span>Save a full backup file, or restore one — great for moving to a new ${WEB ? 'browser' : 'PC'}.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="backup">Back up</button><button class="btn btn-secondary sm" data-action="restore">Restore…</button></div>
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Voice input</h2><p>Add goals by speaking. ${P.shortcuts.voice ? `Press ${keyHTML('voice')} anywhere, or use` : 'Use'} the microphone button.</p></div>
        ${voiceBanner}
        <div class="card">
          <div class="set-block">
            <div class="set-row" style="padding:0;border:0">
              <div class="set-label"><strong>Test your microphone</strong><span>Say a goal like “Build Jarvis in January”.</span></div>
              <div class="set-control"><button class="btn btn-secondary sm" data-action="voice-test" id="voice-test-btn">${icons.mic}Start test</button></div>
            </div>
            <div class="voice-out" id="voice-out"></div>
          </div>
          ${toggleRow('voiceAutoAdd', 'Add instantly when a month is spoken', 'Skip the review step if you say the month, e.g. “… in March”.')}
          <div class="set-row">
            ${WEB ? '<div class="set-label"><strong>How it works</strong><span>Your browser turns speech into text. Chrome, Edge and Safari may send the recording to Google, Microsoft or Apple to do it.</span></div>' : `<div class="set-label"><strong>Recognition engine</strong><span><span id="engine-label" style="display:inline;margin:0">${engineLabel}</span>. For the best accuracy, turn on “Online speech recognition” in Windows.</span></div>
            <div class="set-control"><button class="btn btn-secondary sm" data-action="speech-settings">Open Windows settings</button></div>`}
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Accounts</h2><p>Accounts you’ve used ${WEB ? 'in this browser' : 'on this computer'}.</p></div>
        <div class="card">
          ${accounts.map((a) => {
            const me = a.email === S.user.email;
            return `
              <div class="account-row">
                <span class="avatar ${me ? '' : 'muted'}">${esc(initials(a.name || a.email))}</span>
                <span class="ar-text"><strong>${esc(me ? S.user.name : (a.name || a.email.split('@')[0]))}</strong><span>${esc(a.email)}</span></span>
                ${me ? '<span class="pill pill-accent">Current</span>' : `
                  <button class="btn btn-secondary sm" data-action="switch-account" data-email="${esc(a.email)}">Switch</button>
                  <button class="icon-btn sm" data-action="forget-account" data-email="${esc(a.email)}" title="Remove from this device" aria-label="Remove ${esc(a.email)} from this device">${icons.x}</button>`}
              </div>`;
          }).join('')}
          <div class="set-footer">
            <button class="btn btn-secondary sm" data-action="add-account">${icons.userPlus}Add another account</button>
            <button class="btn btn-ghost sm" data-action="signout">${icons.logout}Log out</button>
          </div>
        </div>
      </section>

      <section class="set-section">
        <div class="set-head"><h2>Danger zone</h2><p>Actions here can’t be undone.</p></div>
        <div class="card danger-card">
          <div class="set-row">
            <div class="set-label"><strong>Delete account</strong><span>Permanently deletes your Twelve account and every goal and proof stored for it on this device.</span></div>
            <div class="set-control"><button class="btn btn-danger-outline sm" data-action="delete-account">${icons.trash}Delete account…</button></div>
          </div>
        </div>
      </section>

      <p class="app-version">Twelve ${VERSION}</p>`;
  }
  const toggleRow = (key, title, desc) => `
    <div class="set-row">
      <div class="set-label"><strong>${title}</strong><span>${desc}</span></div>
      <div class="set-control"><label class="toggle"><input type="checkbox" data-pref="${key}" ${P[key] ? 'checked' : ''} aria-label="${esc(title)}"><span></span></label></div>
    </div>`;
  const shortcutLabel = (v) => String(v || '').toUpperCase();
  const SHORTCUT_NAMES = { newGoal: 'New goal', voice: 'Add by voice', settings: 'Open settings' };
  // How a shortcut is shown next to its button; nothing at all when it isn't set.
  const keyHTML = (key, mod = '') => (P.shortcuts[key] ? `<kbd>${mod}${esc(shortcutLabel(P.shortcuts[key]))}</kbd>` : '');
  const keyHint = (key) => (P.shortcuts[key] ? ` (${shortcutLabel(P.shortcuts[key])})` : '');
  const shortcutRow = (key, title, desc, withMod) => `
    <div class="set-row">
      <div class="set-label"><strong>${title}</strong><span>${desc}</span></div>
      <div class="set-control"><button class="btn btn-secondary sm kbd-btn" data-action="rebind" data-key="${key}">${P.shortcuts[key] ? `${withMod ? 'Ctrl + ' : ''}${keyHTML(key)}` : 'Not set'}</button></div>
    </div>`;

  function bindSettings() {
    $('#name-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('#set-name').value.trim().replace(/\s+/g, ' ');
      if (!name) { toast('Name can’t be empty.', 'err'); return; }
      if (name === S.user.name) return;
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        await FB.updateProfile(auth.currentUser, { displayName: name });
        S.user.name = name;
        rememberAccount(S.user);
        renderApp();
        toast('Name updated');
      } catch (ex) {
        btn.disabled = false;
        toast(authMessage(ex), 'err');
      }
    });
    $$('[data-pref]').forEach((input) => input.addEventListener('change', () => {
      P[input.dataset.pref] = input.checked;
      savePrefs();
    }));
    const picker = $('#custom-bg');
    if (picker) {
      picker.addEventListener('input', () => {
        P.theme = 'custom';
        P.customBg = picker.value;
        savePrefs();
        const sw = picker.closest('.swatch');
        sw.style.setProperty('--sw', picker.value);
        $$('.swatch').forEach((s) => s.classList.toggle('selected', s === sw));
      });
      picker.addEventListener('change', () => renderApp());
    }
    $('#cat-name')?.addEventListener('input', (e) => {
      const n = e.target.value.length, el = $('#cat-count'), full = n >= MAX_CAT_NAME;
      el.textContent = `${n}/${MAX_CAT_NAME}${full ? ' (limit)' : ''}`;
      el.classList.toggle('full', full);
    });
    $('#cat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#cat-name').value.trim().replace(/\s+/g, ' ');
      if (!name) { toast('Name your category first.', 'err'); return; }
      const lower = name.toLowerCase();
      if (Object.values(allCats()).some((c) => c.name.toLowerCase() === lower)) { toast('A category with that name already exists.', 'err'); return; }
      if (P.customCats.length >= 20) { toast('You can keep up to 20 custom categories.', 'err'); return; }
      P.customCats = [...P.customCats, { id: 'c_' + uid().slice(0, 8), name, c: $('#cat-color').value }];
      savePrefs();
      renderApp();
      toast(`Added “${name}”`);
    });
    $('#default-cat')?.addEventListener('change', (e) => { P.defaultCategory = e.target.value; savePrefs(); });
    $('#ai-toggle')?.addEventListener('change', (e) => { Verify.setConsent(e.target.checked); toast(e.target.checked ? 'Proof check on' : 'Proof check off'); });
    $('#sync-toggle')?.addEventListener('change', async (e) => {
      if (e.target.checked) { await Sync.enable(); toast(Sync.status === 'needs-setup' ? 'Almost there — finish the Firebase setup below.' : 'Cloud sync on'); }
      else { Sync.disable(); toast('Cloud sync off'); }
      renderApp();
    });
  }

  async function runVoiceTest() {
    const btn = $('#voice-test-btn');
    const out = $('#voice-out');
    if (!btn || !out) return;
    if (Voice.active) { Voice.cancel(); return; }
    const show = (cls, inner) => { out.className = `voice-out show ${cls}`; out.innerHTML = inner; };
    btn.innerHTML = `${icons.stop}Stop`;
    show('', '<span class="spinner"></span>Starting microphone…');
    const res = await Voice.listen(
      (s) => { if (s.state === 'listening' && out.isConnected) show('', `<span class="levels"><i></i><i></i><i></i><i></i></span>Listening${s.engine === 'offline' ? ' (offline)' : ''}… speak now`); },
      (text) => { if (out.isConnected) show('', `<span class="levels"><i></i><i></i><i></i><i></i></span><span>“${esc(text)}”</span>`); }
    );
    if (!btn.isConnected) return;
    btn.innerHTML = `${icons.mic}Start test`;
    if (res.cancelled) { out.className = 'voice-out'; return; }
    if (res.ok && res.text) {
      const p = parseVoice(res.text);
      show('ok', `${icons.check}<span>Heard “${esc(res.text)}”${p.month != null ? ` → <strong>${esc(p.title || '…')}</strong> in ${MONTHS[p.month]} ${p.year}` : ''}</span>`);
    } else {
      show('err', `${icons.alert}<span>${esc(voiceErrorText(res))}</span>`);
    }
    const eng = $('#engine-label');
    if (eng && S.voiceEngine) eng.textContent = S.voiceEngine === 'windows' ? 'Online (Windows speech service)' : 'Offline (built-in Windows dictation)';
  }

  /* ---------- Custom theme builder ---------- */
  function openThemeBuilder() {
    const draft = { bg: P.theme === 'custom' ? P.customBg : currentBg(), accent: currentAccent(), name: '' };
    const modal = openModal(`
      <div class="modal-icon">${icons.sparkle}</div>
      <h3>Create a theme</h3>
      <p>Pick a background and an accent. Light backgrounds switch the app to light mode.</p>
      <div class="tb-row"><span class="field-label">Background</span><input type="color" id="tb-bg" value="${esc(draft.bg)}"></div>
      <div class="tb-row"><span class="field-label">Accent</span><input type="color" id="tb-ac" value="${esc(draft.accent)}"></div>
      <div class="tb-preview" id="tb-prev"><span class="tbp-dot"></span><span class="tbp-bar"><i></i></span><button class="tbp-btn">Button</button></div>
      <label class="field"><span class="field-label">Name</span><input class="input" id="tb-name" maxlength="24" placeholder="e.g. Sunset"></label>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-secondary" id="tb-apply">Apply only</button>
        <button class="btn btn-primary" id="tb-save">Save &amp; apply</button>
      </div>`);
    const prev = $('#tb-prev', modal);
    const sync = () => { prev.style.setProperty('--tb', $('#tb-bg', modal).value); prev.style.setProperty('--ta', $('#tb-ac', modal).value); };
    sync();
    $('#tb-bg', modal).addEventListener('input', sync);
    $('#tb-ac', modal).addEventListener('input', sync);
    const apply = () => { P.theme = 'custom'; P.customBg = $('#tb-bg', modal).value; P.accent = 'custom'; P.customAccent = $('#tb-ac', modal).value; savePrefs(); };
    $('#tb-apply', modal).addEventListener('click', () => { apply(); closeModal(); renderApp(); toast('Theme applied'); });
    $('#tb-save', modal).addEventListener('click', () => {
      const name = $('#tb-name', modal).value.trim() || 'My theme';
      if (P.customThemes.length >= 12) { toast('Up to 12 saved themes.', 'err'); return; }
      P.customThemes = [...P.customThemes, { id: 't_' + uid().slice(0, 8), name, bg: $('#tb-bg', modal).value, accent: $('#tb-ac', modal).value }];
      apply();
      closeModal(); renderApp(); toast(`Saved “${name}”`);
    });
    setTimeout(() => $('#tb-name', modal)?.focus(), 40);
  }
  function applyCustomTheme(id) {
    const t = P.customThemes.find((x) => x.id === id);
    if (!t) return;
    P.theme = 'custom'; P.customBg = t.bg; P.accent = 'custom'; P.customAccent = t.accent;
    savePrefs(); renderApp();
  }
  function deleteCustomTheme(id) {
    P.customThemes = P.customThemes.filter((x) => x.id !== id);
    savePrefs(); renderApp();
  }

  /* ---------- Keyboard shortcut rebinding ---------- */
  let rebinding = null;
  function startRebind(key, btn) {
    if (rebinding) rebinding(); // another row was waiting for a key
    const label = btn.innerHTML;
    btn.classList.add('capturing');
    btn.innerHTML = '<kbd>Press a key…</kbd>';
    const onKey = async (e) => {
      e.preventDefault(); e.stopPropagation();
      rebinding();
      if (e.key === 'Escape') { renderApp(); return; }
      let k = e.key.toLowerCase();
      if (k === ' ') k = 'space';
      if (k.length !== 1) { toast('Pick a letter, number or punctuation key.', 'err'); renderApp(); return; }
      // Open settings is used with Ctrl, so it can't clash with the single-key shortcuts.
      const other = Object.keys(SHORTCUT_NAMES).find((o) => o !== key && P.shortcuts[o] === k && (o === 'settings') === (key === 'settings'));
      if (other) {
        const ok = await confirmDialog({ title: 'Replace this shortcut?', icon: icons.alert, confirm: 'Replace', body: `<strong>${esc(shortcutLabel(k))}</strong> is used by <strong>${SHORTCUT_NAMES[other]}</strong>. If you use it for ${SHORTCUT_NAMES[key]}, ${SHORTCUT_NAMES[other]} will have no shortcut until you set a new one.` });
        if (!ok) { renderApp(); return; }
        P.shortcuts[other] = '';
      }
      P.shortcuts[key] = k;
      savePrefs(); renderApp(); toast('Shortcut updated');
    };
    rebinding = () => { window.removeEventListener('keydown', onKey, true); rebinding = null; btn.classList.remove('capturing'); btn.innerHTML = label; };
    window.addEventListener('keydown', onKey, true);
  }

  /* ---------- Notifications ---------- */
  async function testNotify() {
    if (WEB) {
      const shown = await window.twelve.notify({ title: 'Twelve', body: 'Notifications are working 🎉', ask: true });
      toast(shown ? 'Sent a test notification' : 'This browser isn’t allowing notifications for Twelve.', shown ? undefined : 'err');
      return;
    }
    if (window.twelve?.notify) { window.twelve.notify({ title: 'Twelve', body: 'Notifications are working 🎉' }); toast('Sent a test notification'); }
    else toast('Notifications work in the desktop app.', 'err');
  }
  function reminderMessages() {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    const msgs = [];
    if (P.remindDeadlines) {
      const due = goalsFor(cy, cm).filter((g) => !g.done && deadlineOK(g) && deadlineDays(g.deadline) <= 2);
      const over = due.filter(isOverdue);
      if (over.length) msgs.push({ title: 'Deadline passed', body: over.length === 1 ? `“${over[0].title}” is overdue.` : `${over.length} goals are overdue.` });
      else if (due.length) msgs.push({ title: 'Deadline soon', body: due.length === 1 ? `“${due[0].title}” is due soon.` : `${due.length} goals are due soon.` });
    }
    if (P.notifyHabits) {
      const d = habitsDueCount();
      if (d) msgs.push({ title: 'Habits today', body: `${plural(d, 'habit')} still to check off today.` });
    }
    return msgs;
  }
  function maybeNotifyDaily() {
    if (!window.twelve?.notify || (WEB && !window.twelve.canNotify())) return;
    const today = todayKey();
    if (localStorage.getItem('twelve.notified') === today) return;
    const msgs = reminderMessages();
    if (!msgs.length) return;
    localStorage.setItem('twelve.notified', today);
    // Send at most two, spaced slightly.
    msgs.slice(0, 2).forEach((m, i) => setTimeout(() => window.twelve.notify(m), 1200 + i * 1500));
  }

  /* ---------- Export & backup ---------- */
  function goalsCSV(year) {
    const rows = [['Title', 'Category', 'Month', 'Year', 'Status', 'Completed', 'Deadline', 'Proofs', 'Steps done', 'Steps total']];
    const all = allCats();
    yearGoals(year).slice().sort((a, b) => a.month - b.month).forEach((g) => {
      const status = g.done ? (hasProof(g) ? 'Proven' : 'Completed') : monthStatus(g.year, g.month) === 'past' ? 'Missed' : monthStatus(g.year, g.month) === 'future' ? 'Planned' : 'In progress';
      rows.push([g.title, g.category && all[g.category] ? all[g.category].name : '', MONTHS[g.month], g.year, status,
        g.done && g.completedAt ? new Date(g.completedAt).toISOString().slice(0, 10) : '',
        g.deadline ? toDateInput(g.deadline) : '', g.proofCount || 0, stepsDone(g), goalSteps(g).length]);
    });
    // Spreadsheets run text starting with these as a formula; a leading apostrophe marks it as plain text.
    const plain = (s) => (/^\s*[=+\-@]/.test(s) ? `'${s}` : s);
    return rows.map((r) => r.map((c) => { const s = plain(String(c ?? '')); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');
  }
  async function exportCSV() {
    if (!window.twelve?.fileSave) { toast('Export works in the desktop app.', 'err'); return; }
    const res = await window.twelve.fileSave({ name: `twelve-${S.year}-goals.csv`, content: goalsCSV(S.year), filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }] });
    if (res && res.ok) toast('Goals exported');
  }
  async function exportPDF() {
    if (!window.twelve?.exportPDF) { toast('PDF export works in the desktop app.', 'err'); return; }
    const res = await window.twelve.exportPDF({ name: `twelve-${S.year}-report.pdf`, html: reportHTML(S.year) });
    if (res && res.ok) toast(WEB ? 'In the print window, choose “Save as PDF”' : 'Report saved');
  }
  function reportHTML(year) {
    const sc = computeScore(year), st = yearStats(year), best = bestMonth(year), all = allCats();
    const proven = yearGoals(year).filter((g) => g.done).sort((a, b) => a.month - b.month);
    const acc = currentAccent();
    const row = (g) => `<tr><td>${esc(g.title)}</td><td>${g.category && all[g.category] ? esc(all[g.category].name) : ''}</td><td>${MONTHS[g.month]}</td></tr>`;
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;font-family:'Segoe UI',Arial,sans-serif;}
      body{margin:0;padding:40px;color:#1a1a1f;}
      h1{font-size:40px;margin:0;letter-spacing:-1px;}
      .sub{color:#666;margin:4px 0 24px;}
      .score{display:inline-block;background:${acc};color:#fff;font-weight:700;font-size:22px;padding:8px 16px;border-radius:12px;}
      .grid{display:flex;gap:14px;margin:24px 0;flex-wrap:wrap;}
      .stat{border:1px solid #e3e3e8;border-radius:12px;padding:14px 18px;min-width:120px;}
      .stat b{display:block;font-size:24px;}
      .stat span{color:#666;font-size:12px;}
      h2{font-size:16px;margin:24px 0 10px;border-bottom:2px solid ${acc};display:inline-block;padding-bottom:4px;}
      table{width:100%;border-collapse:collapse;font-size:13px;}
      td{padding:7px 6px;border-bottom:1px solid #eee;}
    </style></head><body>
      <h1>${year} in review</h1>
      <div class="sub">Twelve — personal progress report</div>
      <div class="score">Twelve Score ${sc.score}/100 · ${scoreLabel(sc.score)}</div>
      <div class="grid">
        <div class="stat"><b>${st.total}</b><span>Goals planned</span></div>
        <div class="stat"><b>${st.done}</b><span>Completed</span></div>
        <div class="stat"><b>${st.missed}</b><span>Missed</span></div>
        <div class="stat"><b>${st.rate}%</b><span>Completion</span></div>
        <div class="stat"><b>${best ? MONTHS[best.m] : '—'}</b><span>Best month</span></div>
      </div>
      <h2>Goals completed (${proven.length})</h2>
      <table><tbody>${proven.map(row).join('') || '<tr><td>None yet</td></tr>'}</tbody></table>
    </body></html>`;
  }
  async function backupData() {
    if (!window.twelve?.fileSave) { toast('Backup works in the desktop app.', 'err'); return; }
    const email = S.user.email;
    const goals = await dbByIndex('goals', 'email', email);
    const habits = await dbByIndex('habits', 'email', email);
    const reflections = await dbByIndex('reflections', 'email', email);
    const allProofs = (await dbAll('proofs')).filter((p) => p.email === email);
    const proofs = [];
    for (const p of allProofs) proofs.push({ id: p.id, goalId: p.goalId, email: p.email, order: p.order, name: p.name, type: p.type, size: p.size, addedAt: p.addedAt, blob64: await blobToBase64(p.blob) });
    const payload = { app: 'twelve', fmt: 1, version: VERSION, exportedAt: Date.now(), email, prefs: P, goals, habits, reflections, proofs, celebrated: Object.keys(Celebrated.mine()) };
    const res = await window.twelve.fileSave({ name: `twelve-backup-${toDateInput(Date.now())}.json`, content: JSON.stringify(payload), filters: [{ name: 'Twelve backup', extensions: ['json'] }] });
    if (res && res.ok) toast('Backup saved');
  }
  async function restoreData() {
    if (!window.twelve?.fileOpen) { toast('Restore works in the desktop app.', 'err'); return; }
    const res = await window.twelve.fileOpen({ filters: [{ name: 'Twelve backup', extensions: ['json'] }] });
    if (!res || !res.ok) return;
    let data;
    try { data = JSON.parse(res.content); } catch { toast('That file isn’t a valid backup.', 'err'); return; }
    if (!data || data.app !== 'twelve' || !Array.isArray(data.goals)) { toast('That file isn’t a Twelve backup.', 'err'); return; }
    const ok = await confirmDialog({ title: 'Restore this backup?', icon: icons.archive, danger: true,
      body: `This replaces the goals, habits, reflections and proof on this device for <strong>${esc(S.user.email)}</strong> with the backup’s contents.`, confirm: 'Restore' });
    if (!ok) return;
    const email = S.user.email;
    const syncing = Sync.on && Sync.available();
    // Pause live sync so onSnapshot/reconcile can't overwrite the restore mid-flight.
    if (Sync.on) Sync.stop();
    const ts = Date.now();
    try {
      // Everything that can fail on a damaged file happens before anything is removed.
      const proofs = (data.proofs || []).map((p) => ({ id: p.id, goalId: p.goalId, email, order: p.order, name: p.name, type: p.type, size: p.size, addedAt: p.addedAt, blob: base64ToBlob(p.blob64, p.type) }));
      const old = {};
      for (const k of ['goals', 'habits', 'reflections']) old[k] = (await dbByIndex(k, 'email', email)).map((r) => r.id);
      old.proofs = (await Promise.all(old.goals.map((id) => dbByIndex('proofs', 'goalId', id)))).flat().map((p) => p.id);
      // Clear and insert in ONE transaction, so an interruption leaves either the old data or
      // the backup, never an empty account. Records are stamped fresh so they win locally.
      await dbWrite(['goals', 'proofs', 'habits', 'reflections'], (t) => {
        for (const k in old) old[k].forEach((id) => t.objectStore(k).delete(id));
        (data.goals || []).forEach((g) => t.objectStore('goals').put({ ...g, email, updatedAt: ts }));
        (data.habits || []).forEach((h) => t.objectStore('habits').put({ ...h, email, updatedAt: ts }));
        (data.reflections || []).forEach((r) => t.objectStore('reflections').put({ ...r, email, id: `${email}:${r.year}:${r.month}`, updatedAt: ts }));
        proofs.forEach((p) => t.objectStore('proofs').put(p));
      });
      // Only now is local data the truth. If the app closes here, the next start finishes the job.
      if (syncing) localStorage.setItem(RESTORE_PENDING_KEY, email);
      // These are choices made on this device, not part of the backup's contents.
      if (data.prefs && typeof data.prefs === 'object') { P = { ...DEFAULT_PREFS, ...data.prefs, cloudSync: P.cloudSync, aiConsent: P.aiConsent }; P.shortcuts = { ...DEFAULT_SHORTCUTS, ...(P.shortcuts || {}) }; savePrefs(); }
    } catch (ex) {
      console.error('restore write failed', ex);
      toast('Restore failed. The backup file is damaged, so your data was left as it was.', 'err');
      if (syncing) Sync.start();
      return;
    }
    S.goals = await dbByIndex('goals', 'email', email);
    S.habits = await dbByIndex('habits', 'email', email);
    S.reflections = await dbByIndex('reflections', 'email', email);
    // Backups from before 2.7 don't have this; their complete months are treated as already celebrated.
    Celebrated.add(Array.isArray(data.celebrated) ? data.celebrated.map(String) : Celebrated.completeMonths());
    for (const list of S.proofCache.values()) list.forEach((pp) => URL.revokeObjectURL(pp.url));
    S.proofCache.clear();
    S.animate = true;
    renderApp();
    if (syncing) {
      // Sync.start() sees RESTORE_PENDING_KEY and runs pushAuthoritative() before any
      // reconcile, so the cloud becomes the restored snapshot (cloud-only items tombstoned,
      // cloud tombstones/newer edits overridden).
      await Sync.start();
      toast(localStorage.getItem(RESTORE_PENDING_KEY) ? 'Backup restored — finishing cloud sync…' : 'Backup restored and synced');
    } else {
      toast('Backup restored');
    }
  }

  /* ======================================================================
     Month sheet
     ====================================================================== */
  function openSheet(m) {
    S.open = m;
    S.menu = false;
    if (!$('.sheet', sheetHost)) {
      sheetHost.innerHTML = '<div class="scrim" data-action="close-sheet"></div><aside class="sheet" role="dialog" aria-modal="true"></aside>';
      requestAnimationFrame(() => requestAnimationFrame(() => sheetHost.classList.add('open')));
    }
    renderSheet();
    syncSidebarActive();
    setTimeout(() => $('#goal-input')?.focus(), 200);
  }
  function closeSheet(instant) {
    if (S.open === null && !sheetHost.innerHTML) return;
    S.open = null;
    sheetHost.classList.remove('open');
    syncSidebarActive();
    if (instant) sheetHost.innerHTML = '';
    else setTimeout(() => { if (S.open === null) sheetHost.innerHTML = ''; }, 340);
  }
  function syncSidebarActive() {
    $$('.month-link').forEach((el) => el.classList.toggle('active', +el.dataset.m === S.open));
  }

  function renderSheet() {
    const sheet = $('.sheet', sheetHost);
    if (!sheet || S.open === null) return;
    const m = S.open, y = S.year;
    const st = monthStatus(y, m);
    const gs = goalsFor(y, m);
    const done = gs.filter((g) => g.done).length;
    const pill = st === 'current' ? '<span class="pill pill-accent"><i></i>Open now</span>'
      : st === 'future' ? `<span class="pill">${icons.lock}Locked</span>` : '<span class="pill">Closed</span>';
    const sub = st === 'current' ? `Complete these goals by ${fmtLong(new Date(y, m + 1, 0))}. ${daysLeftText(daysLeft(y, m))}.`
      : st === 'future' ? `Unlocks ${fmtLong(new Date(y, m, 1))}. Plan now, complete it then.`
      : 'This month has ended. Goals can no longer be added or completed.';
    const prevScroll = $('.sheet-body', sheet)?.scrollTop || 0;

    sheet.innerHTML = `
      <header class="sheet-head">
        <div class="crumbs">${icons.calendar}<span class="num">${y}</span>${icons.right}<strong>${MONTHS[m]}</strong></div>
        <button class="icon-btn sm" data-action="sheet-nav" data-d="-1" aria-label="Previous month" title="Previous month" ${m === 0 ? 'disabled' : ''}>${icons.left}</button>
        <button class="icon-btn sm" data-action="sheet-nav" data-d="1" aria-label="Next month" title="Next month" ${m === 11 ? 'disabled' : ''}>${icons.right}</button>
        <button class="icon-btn sm" data-action="close-sheet" aria-label="Close" title="Close (Esc)">${icons.x}</button>
      </header>
      <div class="sheet-title">
        <h2>${MONTHS[m]} ${pill}${gs.length && done === gs.length ? completeBadge() : ''}</h2>
        <p>${sub}</p>
      </div>
      <div class="sheet-body">
        ${monthBarHTML(y, m)}
        ${st !== 'past' ? `
          <form class="add-row" id="add-goal">
            <div class="input-wrap">
              <input class="input" id="goal-input" maxlength="140" autocomplete="off" placeholder="Add a goal for ${MONTHS[m]}…" aria-label="New goal">
              <button type="button" class="icon-btn sm" id="sheet-mic" title="Dictate (voice)" aria-label="Dictate goal">${icons.mic}</button>
            </div>
            <button class="btn btn-primary" type="submit">${icons.plus}Add</button>
          </form>` : ''}
        ${gs.length ? `<ul class="goal-list cards">${gs.map((g) => goalRow(g, st)).join('')}</ul>` : `
          <div class="empty">
            <div class="e-icon">${st === 'past' ? icons.clock : icons.flag}</div>
            <strong>${st === 'past' ? 'No goals were set' : 'No goals yet'}</strong>
            ${st === 'past' ? 'Nothing was planned for this month.' : `What do you want to achieve in ${MONTHS[m]}? Add a goal above to start its progress bar.`}
          </div>`}
        ${reflectionBlockHTML(y, m)}
      </div>`;
    $('.sheet-body', sheet).scrollTop = prevScroll;

    const input = $('#goal-input', sheet);
    $('#add-goal', sheet)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const again = monthProgress(y, m).complete;
        await addGoal(y, m, input.value);
        if (again) toast(reopenedText(m));
        $('#goal-input')?.focus();
        const body = $('.sheet-body', sheetHost);
        if (body) body.scrollTop = body.scrollHeight;
      } catch (ex) {
        toast(ex.message, 'err');
        input.focus();
      }
    });
    $('#sheet-mic', sheet)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (Voice.active) { Voice.cancel(); return; }
      btn.classList.add('is-on');
      btn.innerHTML = icons.stop;
      input.placeholder = 'Starting microphone…';
      const res = await Voice.listen(
        (s) => { if (s.state === 'listening' && input.isConnected) input.placeholder = s.engine === 'offline' ? 'Listening (offline)… speak now' : 'Listening… speak now'; },
        (text) => { if (input.isConnected) input.value = text; }
      );
      if (!btn.isConnected) return;
      btn.classList.remove('is-on');
      btn.innerHTML = icons.mic;
      input.placeholder = `Add a goal for ${MONTHS[m]}…`;
      if (res.cancelled) return;
      if (res.ok && res.text) {
        input.value = parseVoice(res.text).title || res.text;
        input.focus();
        if (P.voiceAutoAdd) $('#add-goal', sheet).requestSubmit();
      } else {
        toast(voiceErrorText(res), 'err');
      }
    });
    hydrateThumbs(sheet);
  }

  /* ======================================================================
     Goals
     ====================================================================== */
  async function addGoal(year, month, rawTitle, opts = {}) {
    const title = String(rawTitle || '').trim().replace(/\s+/g, ' ');
    if (!title) throw new Error('Give your goal a name first.');
    if (monthStatus(year, month) === 'past') throw new Error(`${MONTHS[month]} ${year} has ended. Pick a current or future month.`);
    if (opts.deadline && !deadlineFits(opts.deadline, year, month)) throw new Error(deadlineRule(year, month));
    const category = opts.category && allCats()[opts.category] ? opts.category : (P.defaultCategory && allCats()[P.defaultCategory] ? P.defaultCategory : '');
    const goal = { id: uid(), email: S.user.email, year, month, title, done: false, createdAt: Date.now(), updatedAt: Date.now(), category, deadline: opts.deadline || null };
    await dbWrite(['goals'], (t) => t.objectStore('goals').put(goal));
    S.goals.push(goal);
    Sync.push('goals', goal);
    S.newGoalId = goal.id;
    if (S.open === null && S.view === 'overview') S.year = year;
    renderSheet();
    renderApp();
    return goal;
  }

  const reopenedText = (m) => `New goal added. Finish it to complete ${MONTHS[m]} again.`;

  /* ---------- Rewards ---------- */
  // p: { done, total, left, month }. "first" and "middle" always have at least 2 goals left.
  const CHEERS = {
    first: [
      (p) => `Great start! 1 down, ${p.left} to go.`,
      (p) => `First one done! ${p.left} more this month.`,
      (p) => `You’re off the mark! 1 of ${p.total} done.`,
      (p) => `Nice opening move. ${p.left} goals left.`,
      (p) => `Starting is the hardest part, and you’ve done it. ${p.left} to go.`,
      (p) => `Strong first step! 1 of ${p.total} complete.`,
      (p) => `One finished already. ${p.left} more to complete ${p.month}.`,
      (p) => `${p.month} is under way! 1 done, ${p.left} to go.`
    ],
    middle: [
      (p) => `You’re on a roll! ${p.done} of ${p.total} done.`,
      (p) => `Another one done! ${p.left} to go.`,
      (p) => `Great momentum! ${p.done} down, ${p.left} to go.`,
      (p) => `Look at that bar fill up. ${p.done} of ${p.total} complete.`,
      (p) => `Steady progress! ${p.left} goals left this month.`,
      (p) => `That’s ${p.done} goals done. Keep going!`,
      (p) => `You’re making ${p.month} count. ${p.done} of ${p.total} done.`,
      (p) => `Nicely done! Only ${p.left} more to complete ${p.month}.`
    ],
    last: [
      () => 'So close! Just one more goal this month.',
      (p) => `${p.done} of ${p.total} done. One to go!`,
      (p) => `Nearly there! One goal stands between you and a complete ${p.month}.`,
      () => 'Final stretch! Only one goal left.',
      (p) => `One more and ${p.month} is complete.`,
      () => 'You can see the finish line. One goal left!',
      (p) => `Almost a full month! ${p.done} down, 1 to go.`,
      () => 'Just one left. You’ve got this!'
    ]
  };
  function cheerFor(year, m) {
    const p = { ...monthProgress(year, m), month: MONTHS[m] };
    const stage = p.left === 1 ? 'last' : p.done === 1 ? 'first' : 'middle';
    const last = safeJSON(localStorage.getItem('twelve.lastCheer'), {}); // remembered, so a restart can't repeat one
    const options = CHEERS[stage].map((_, i) => i).filter((i) => i !== last[stage]);
    const pick = options[Math.floor(Math.random() * options.length)];
    localStorage.setItem('twelve.lastCheer', JSON.stringify({ ...last, [stage]: pick }));
    return CHEERS[stage][pick](p);
  }
  // Called only when the user completes a goal here, never for goals arriving by sync or restore.
  function reward(goal) {
    const { year, month } = goal, p = monthProgress(year, month);
    if (!P.celebrate) { toast(`“${goal.title}” is ${hasProof(goal) ? 'proven' : 'complete'}${isVerified(goal) ? ' and verified' : ''}`); return; }
    if (p.complete && !Celebrated.has(year, month)) {
      const ids = Celebrated.add([Celebrated.id(year, month)]);
      if (Sync.on && Sync.available()) Celebrated.push(ids).catch(() => { /* the next sync sends it */ });
      openCelebration(goal, p);
      confetti(true);
      return;
    }
    confetti();
    toast(p.complete ? `${MONTHS[month]} is complete again. Nicely done!` : cheerFor(year, month), 'cheer');
  }
  function openCelebration(goal, p) {
    const { cur, best } = monthStreak(), name = MONTHS[goal.month];
    const modal = openModal(`
      <div class="cel-icon">${icons.trophy}</div>
      <h3 id="cel-title">${name} complete!</h3>
      <p id="cel-text">You finished a full month of work.</p>
      <div class="cel-stats">
        <div><strong>${p.done}</strong><span>${p.done === 1 ? 'goal' : 'goals'} completed</span></div>
        <div><strong>${cur}</strong><span>month streak</span></div>
      </div>
      ${cur > 1 && cur === best ? '<p class="cel-best">Your best streak yet!</p>' : ''}
      <button class="btn btn-primary cel-go" data-action="close-modal">Continue</button>`, 'celebration');
    modal.setAttribute('aria-labelledby', 'cel-title');
    modal.setAttribute('aria-describedby', 'cel-text');
    // Keep the keyboard and screen readers in here, then hand focus back to the goal.
    root.inert = sheetHost.inert = true;
    modalCleanup = () => {
      root.inert = sheetHost.inert = false;
      const back = [sheetHost, root].map((h) => $(`.gcheck[data-id="${goal.id}"]`, h)).find(Boolean);
      if (back) back.focus({ preventScroll: true });
    };
    $('.cel-go', modal).focus();
  }

  async function proofsFor(goalId) {
    if (!S.proofCache.has(goalId)) {
      const list = (await dbByIndex('proofs', 'goalId', goalId)).sort((a, b) => a.order - b.order);
      list.forEach((p) => { p.url = URL.createObjectURL(p.blob); });
      S.proofCache.set(goalId, list);
    }
    return S.proofCache.get(goalId);
  }
  function dropProofCache(goalId) {
    (S.proofCache.get(goalId) || []).forEach((p) => URL.revokeObjectURL(p.url));
    S.proofCache.delete(goalId);
  }
  function thumbHTML(p) {
    const k = kindOf(p.type);
    if (k === 'image') return `<img src="${p.url}" alt="${esc(p.name)}" draggable="false">`;
    if (k === 'video') return `<video src="${p.url}" muted preload="metadata"></video><span class="kind">VIDEO</span>`;
    return `${icons.file}<span class="kind">${k === 'pdf' ? 'PDF' : 'FILE'}</span>`;
  }
  async function hydrateThumbs(scope) {
    for (const el of $$('.thumbs[data-goal]', scope)) {
      const list = await proofsFor(el.dataset.goal);
      if (!el.isConnected) continue;
      el.innerHTML = list.map((p, i) =>
        `<button class="thumb" data-action="view-proof" data-goal="${el.dataset.goal}" data-i="${i}" title="${esc(p.name)}">${thumbHTML(p)}</button>`).join('');
    }
  }

  /* ======================================================================
     Modals
     ====================================================================== */
  let modalCleanup = null;
  let openFrame = 0;
  let modalDirty = null; // set by forms: returns true when closing would lose something
  // The form's current values as text; a form is dirty when this differs from when it opened.
  const trackChanges = (snapshot) => { const before = JSON.stringify(snapshot()); modalDirty = () => JSON.stringify(snapshot()) !== before; };
  let discard = null; // the open "Discard changes?" question: { answer, settle }

  // Asked on top of the form, which stays as it is underneath.
  function askDiscard() {
    const back = document.activeElement;
    const host = document.createElement('div');
    host.id = 'discard-host'; host.className = 'open';
    host.innerHTML = `<div class="scrim" data-keep></div><div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="discard-t" aria-describedby="discard-d">
      <div class="modal-icon danger">${icons.alert}</div>
      <h3 id="discard-t">Discard changes?</h3>
      <p id="discard-d">What you’ve entered here hasn’t been saved.</p>
      <div class="modal-actions">
        <button class="btn btn-danger-outline" id="discard-yes">Discard</button>
        <button class="btn btn-primary" id="discard-no" data-keep>Keep editing</button>
      </div></div>`;
    modalHost.after(host);
    modalHost.inert = true;
    let settle;
    const answer = new Promise((resolve) => {
      settle = (yes) => { discard = null; host.remove(); modalHost.inert = false; if (!yes && back && back.isConnected) back.focus(); resolve(yes); };
    });
    discard = { answer, settle };
    $$('[data-keep]', host).forEach((b) => b.addEventListener('click', () => settle(false)));
    $('#discard-yes', host).addEventListener('click', () => settle(true));
    $('#discard-no', host).focus();
    return answer;
  }
  // Every way the user can dismiss a form goes through here. `then` runs once it has closed.
  async function requestCloseModal(then) {
    if (discard) return;
    if (modalDirty && modalDirty() && !(await askDiscard())) return;
    closeModal();
    if (then) then();
  }

  function openModal(inner, variant = '') {
    cancelAnimationFrame(openFrame);
    if (modalCleanup) { const c = modalCleanup; modalCleanup = null; c(); }
    if (discard) discard.settle(false);
    modalDirty = null;
    modalHost.className = variant ? `${variant}-mode` : '';
    modalHost.innerHTML = `<div class="scrim" data-action="close-modal"></div><div class="modal ${variant}" role="dialog" aria-modal="true">${inner}</div>`;
    openFrame = requestAnimationFrame(() => { openFrame = requestAnimationFrame(() => modalHost.classList.add('open')); });
    return $('.modal', modalHost);
  }
  function closeModal() {
    if (!modalHost.innerHTML) return;
    cancelAnimationFrame(openFrame); // closed before it finished opening: don't let a late frame reopen it
    modalHost.classList.remove('open');
    if (discard) discard.settle(false);
    modalDirty = null;
    if (modalCleanup) { const c = modalCleanup; modalCleanup = null; c(); }
    const snapshot = modalHost.firstElementChild;
    setTimeout(() => { if (!modalHost.classList.contains('open') && modalHost.firstElementChild === snapshot) { modalHost.innerHTML = ''; modalHost.className = ''; } }, 240);
  }
  const modalOpen = () => modalHost.classList.contains('open');

  /* ---------- Quick add (palette) ---------- */
  function openQuickAdd({ month, listen = false } = {}) {
    const now = new Date(), cy = now.getFullYear(), cm = now.getMonth();
    const q = { year: Math.max(S.year, cy), month: null, listening: false, category: (P.defaultCategory && allCats()[P.defaultCategory]) ? P.defaultCategory : '', deadline: null };
    if (month != null && monthStatus(q.year, month) !== 'past') q.month = month;
    else q.month = q.year === cy ? cm : 0;
    const cats = allCats();

    const modal = openModal(`
      <div class="pal-input">
        ${icons.target}
        <input class="pal-field" id="qa-title" maxlength="140" autocomplete="off" placeholder="What do you want to achieve?" aria-label="Goal">
        <button class="icon-btn mic-btn" id="qa-mic" title="Speak your goal" aria-label="Speak your goal">${icons.mic}</button>
      </div>
      <div class="pal-status" id="qa-status" hidden></div>
      <div class="pal-body">
        <div class="pal-row">
          <span class="pal-label">Month</span>
          <div class="pal-year">
            <button class="icon-btn sm" id="qa-py" aria-label="Previous year">${icons.left}</button>
            <span id="qa-year"></span>
            <button class="icon-btn sm" id="qa-ny" aria-label="Next year">${icons.right}</button>
          </div>
        </div>
        <div class="pal-months" id="qa-months"></div>
        <div class="pal-row pal-row-extra">
          <span class="pal-label">${icons.tag}Category</span>
          <div class="pal-cats" id="qa-cats">
            <button class="chip cat ${!q.category ? 'selected' : ''}" data-cat="">None</button>
            ${Object.entries(cats).map(([id, c]) => `<button class="chip cat ${q.category === id ? 'selected' : ''}" data-cat="${id}" style="--cc:${c.c}"><i></i>${esc(c.name)}</button>`).join('')}
          </div>
        </div>
        <div class="pal-row pal-row-extra pal-row-dl">
          <span class="pal-label">${icons.clock}Deadline <span class="pal-opt">optional</span></span>
          <span class="pal-dl-err" id="qa-deadline-err" role="alert"></span>
          <input type="date" class="input sm pal-date" id="qa-deadline" aria-label="Deadline" aria-describedby="qa-deadline-err">
        </div>
      </div>
      <div class="pal-foot">
        <span class="pal-hint" id="qa-hint">${icons.mic}Try saying “Build Jarvis in January”</span>
        <div class="pal-btns">
          <button class="btn btn-ghost sm" data-action="close-modal">Cancel</button>
          <button class="btn btn-primary sm" id="qa-add">Add goal <kbd>↵</kbd></button>
        </div>
      </div>`, 'palette');

    const input = $('#qa-title', modal), mic = $('#qa-mic', modal), status = $('#qa-status', modal);
    const setStatus = (cls, inner) => {
      if (!inner) { status.hidden = true; return; }
      status.hidden = false; status.className = `pal-status ${cls}`; status.innerHTML = inner;
    };
    const clearErr = () => { if (status.classList.contains('err')) setStatus(); };
    const draw = () => {
      $('#qa-year', modal).textContent = q.year;
      $('#qa-py', modal).disabled = q.year <= cy;
      $('#qa-months', modal).innerHTML = MON.map((name, m) => {
        const st = monthStatus(q.year, m);
        return `<button class="chip ${q.month === m ? 'selected' : ''} ${st === 'current' ? 'now' : ''}" data-m="${m}" ${st === 'past' ? 'disabled title="This month has ended"' : `title="${MONTHS[m]} ${q.year}"`}>${name}</button>`;
      }).join('');
      const dl = $('#qa-deadline', modal);
      if (dl && q.month != null) { dl.min = toDateInput(new Date(q.year, q.month, 1).getTime()); dl.max = toDateInput(new Date(q.year, q.month + 1, 0).getTime()); }
      checkDeadline();
    };
    // Runs when the month changes and when a deadline has been entered. Shown beside the field, in
    // space that is always there, so nothing moves. Returns false when the deadline can't be used.
    const checkDeadline = () => {
      const el = $('#qa-deadline', modal);
      const msg = el.validity.badInput ? 'Finish the date, or clear it.'
        : q.deadline && q.month != null && !deadlineFits(q.deadline, q.year, q.month) ? `Must be in ${MONTHS[q.month]} ${q.year}. Change or clear it.` : '';
      const out = $('#qa-deadline-err', modal);
      if (out.textContent !== msg) out.textContent = msg;
      el.setAttribute('aria-invalid', String(!!msg));
      return !msg;
    };
    const selectMonth = (year, m) => {
      if (monthStatus(year, m) === 'past') return false;
      q.year = year; q.month = m; draw(); return true;
    };
    draw();

    $('#qa-months', modal).addEventListener('click', (e) => {
      const c = e.target.closest('.chip');
      if (!c || c.disabled) return;
      q.month = +c.dataset.m; clearErr(); draw(); input.focus();
    });
    $('#qa-py', modal).addEventListener('click', () => {
      q.year -= 1;
      if (q.month != null && monthStatus(q.year, q.month) === 'past') q.month = q.year === cy ? cm : null;
      draw();
    });
    $('#qa-ny', modal).addEventListener('click', () => { q.year += 1; if (q.month == null) q.month = 0; clearErr(); draw(); });
    $('#qa-cats', modal).addEventListener('click', (e) => {
      const c = e.target.closest('.chip.cat'); if (!c) return;
      q.category = c.dataset.cat || ''; q._catTouched = true;
      $$('.chip.cat', modal).forEach((x) => x.classList.toggle('selected', x === c));
    });
    $('#qa-deadline', modal).addEventListener('change', (e) => { q.deadline = fromDateInput(e.target.value); });
    onFinish($('#qa-deadline', modal), checkDeadline);
    // On-device assistant: quietly suggest a category from the goal's wording.
    input.addEventListener('input', () => {
      // Bug 6: clear the "name required" error the moment a valid (non-whitespace) name is entered.
      if (input.value.trim()) clearErr();
      if (q._catTouched || P.defaultCategory) return;
      const c = assist.category(input.value);
      if (c !== q.category) {
        q.category = c;
        $$('.chip.cat', modal).forEach((x) => x.classList.toggle('selected', (x.dataset.cat || '') === c));
      }
    });

    const submit = async () => {
      if (q.listening || discard) return;
      if (!input.value.trim()) { setStatus('err', `${icons.alert}Give your goal a name first.`); input.focus(); return; }
      if (q.month == null) { setStatus('err', `${icons.alert}Pick a month.`); return; }
      if (!checkDeadline()) { $('#qa-deadline', modal).focus(); return; }
      try {
        const again = monthProgress(q.year, q.month).complete;
        const g = await addGoal(q.year, q.month, input.value, { category: q.category, deadline: q.deadline });
        closeModal();
        toast(again ? reopenedText(g.month) : `Added “${g.title}” to ${MONTHS[g.month]} ${g.year}`);
      } catch (ex) {
        setStatus('err', `${icons.alert}${esc(ex.message)}`);
      }
    };
    $('#qa-add', modal).addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });

    const improveChip = () => (usingOfflineVoice()
      ? ` <button class="pal-fix" data-action="speech-settings">Improve accuracy</button>` : '');
    const startListening = async () => {
      if (q.listening) { Voice.cancel(); return; }
      q.listening = true;
      input.classList.add('partial');
      mic.classList.add('is-on'); mic.innerHTML = icons.stop; mic.title = 'Stop listening';
      setStatus('', '<span class="spinner"></span>Starting microphone…');
      const res = await Voice.listen(
        (s) => {
          if (s.state === 'listening' && status.isConnected) {
            const eng = s.engine === 'offline' ? 'Listening (offline)…' : 'Listening…';
            setStatus('', `<span class="levels"><i></i><i></i><i></i><i></i></span><span>${eng} say your goal and the month</span>`);
          }
        },
        (text) => { if (input.isConnected) { input.value = text; input.classList.add('partial'); } }
      );
      q.listening = false;
      input.classList.remove('partial');
      if (!mic.isConnected) return;
      mic.classList.remove('is-on'); mic.innerHTML = icons.mic; mic.title = 'Speak your goal';
      if (res.cancelled) { setStatus(); return; }
      if (!res.ok || !res.text) { setStatus('err', `${icons.alert}<span>${esc(voiceErrorText(res))}${improveChip()}</span>`); return; }
      const p = parseVoice(res.text);
      input.value = p.title || res.text;
      let monthNote = '';
      if (p.month != null) {
        monthNote = selectMonth(p.year, p.month) ? ` · set to ${MONTHS[p.month]} ${p.year}` : ` · ${MONTHS[p.month]} ${p.year} has ended`;
      }
      setStatus('ok', `${icons.check}<span>Heard “${esc(res.text)}”${monthNote}. Edit if needed, then add.${improveChip()}</span>`);
      checkDeadline();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      if (P.voiceAutoAdd && p.month != null && q.month === p.month && q.year === p.year) submit();
    };
    mic.addEventListener('click', startListening);
    modalCleanup = () => { if (q.listening) Voice.cancel(); };
    trackChanges(() => [input.value.trim(), q.year, q.month, q.category, q.deadline, $('#qa-deadline', modal).validity.badInput]);

    setTimeout(() => input.focus(), 30);
    if (listen) startListening();
  }

  /* ---------- Proof check (optional; asks our server, which asks Gemini) ---------- */
  // A goal's `checks` hold one entry per attached file: { proofId, status, confidence, reason, at, model }.
  // status: verified | unsure | unavailable | declined | skipped. An "unrelated" image is never stored.
  const VERIFY_URL = window.TWELVE_VERIFY_URL || '';
  const Verify = {
    consent: () => (P.aiConsent || {})[S.user.email], // true | false | undefined (not asked yet)
    setConsent(v) { P.aiConsent = { ...P.aiConsent, [S.user.email]: v }; savePrefs(); },
    // Smaller, and re-encoding drops hidden details such as the photo's location.
    async shrink(blob) {
      const bmp = await createImageBitmap(blob);
      const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      return blobToBase64(await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82)));
    },
    async check(goal, file, note, signal) {
      const done = (status, reason, extra) => ({ status, reason, at: Date.now(), ...extra });
      if (kindOf(file.type) !== 'image') return done('skipped', 'Only images can be checked.');
      if (!this.consent()) return done('declined', 'Proof check is off.');
      let data;
      try { data = await this.shrink(file); } catch { return done('unavailable', 'This image type can’t be checked.'); }
      try {
        const cat = catOf(goal);
        const res = await fetch(VERIFY_URL, {
          method: 'POST',
          signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
          body: JSON.stringify({ title: goal.title, category: cat ? cat.name : '', steps: goalSteps(goal).map((s) => s.title.slice(0, 140)), note: note || '', image: { mime: 'image/jpeg', data } })
        });
        const r = await res.json();
        if (!res.ok) return done('unavailable', r.message || 'The proof check isn’t available right now.');
        const status = { related: 'verified', unrelated: 'unrelated', unsure: 'unsure' }[r.verdict];
        if (!status) throw new Error('bad verdict');
        return done(status, String(r.reason || ''), { confidence: r.confidence, model: r.model });
      } catch { return done('unavailable', signal && signal.aborted ? 'The check was skipped.' : 'Couldn’t reach the proof check.'); }
    }
  };
  const isVerified = (g) => (g.checks || []).some((c) => c.status === 'verified');
  // Shown only for goals that went through the feature, so older goals look the same as before.
  const verifyTag = (g) => (hasProof(g) && (g.checks || []).length ? `<span class="sep">·</span><span class="v-tag ${isVerified(g) ? 'yes' : ''}" title="${esc((g.checks.find((c) => c.status === 'verified') || g.checks[0]).reason)}">${isVerified(g) ? `${icons.shield}Verified` : 'Not verified'}</span>` : '');
  const canRecheck = (g) => !!VERIFY_URL && g.done && hasProof(g) && !isVerified(g) && monthStatus(g.year, g.month) === 'current';

  // "Check proof" on a goal that is already complete.
  async function recheckProof(g, btn) {
    if (Verify.consent() !== true) {
      const ok = await confirmDialog({ title: 'Check your proof?', icon: icons.shield, body: CONSENT_TEXT, confirm: 'I’m 18 or older, check it' });
      if (!ok) { openGoalDetail(g.id); return; }
      Verify.setConsent(true);
      openGoalDetail(g.id); btn = $('[data-action="detail-recheck"]', modalHost);
    }
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Checking'; }
    const files = await dbByIndex('proofs', 'goalId', g.id);
    if (!files.some((p) => kindOf(p.type) === 'image')) { toast('There’s no image of this proof on this device to check.', 'err'); renderDetail(); return; }
    const email = S.user.email, stamp = g.completedAt;
    const checks = await Promise.all(files.map(async (p) => ({ proofId: p.id, ...(await Verify.check(g, p.blob, g.note)) })));
    // The goal may have been undone, deleted or signed out of while we waited.
    const cur = S.user && S.user.email === email && S.goals.find((x) => x.id === g.id);
    if (!cur || !cur.done || cur.completedAt !== stamp) return;
    const bad = checks.filter((c) => c.status === 'unrelated');
    if (bad.length) await dbWrite(['proofs'], (t) => bad.forEach((c) => t.objectStore('proofs').delete(c.proofId)));
    cur.checks = checks.filter((c) => c.status !== 'unrelated');
    cur.proofCount = files.length - bad.length;
    dropProofCache(cur.id);
    await saveGoal(cur);
    refreshAfterStep();
    if (bad.length) toast(`Removed from proof: ${bad[0].reason}`, 'err');
    else toast(isVerified(cur) ? 'Proof verified' : cur.checks.find((c) => c.status !== 'skipped').reason, isVerified(cur) ? 'ok' : 'err');
  }

  const CONSENT_TEXT = 'Twelve can check that your image matches your goal. To do that, a smaller copy of the image goes to <strong>Google’s Gemini</strong> with the goal’s name, category, steps and note. Google may use them to improve its products, and people at Google may see them, so don’t check anything private. This is optional: you can attach proof without it, and change your mind in Settings.';

  /* ---------- Proof ---------- */
  // A file's type comes from its extension, so look at what is really inside. Returns what's wrong, or ''.
  const VIDEO_START = /^(?:.{4}(?:ftyp|moov|mdat|wide|free|skip|pnot)|\x1a\x45\xdf\xa3|RIFF.{4}AVI |OggS|FLV|\x30\x26\xb2\x75|\x00\x00\x01[\xb0-\xbf]|\x47.{187}\x47|.{4}\x47.{191}\x47)/s;
  async function fileProblem(file) {
    if (!file.size) return 'is empty';
    const kind = kindOf(file.type);
    if (kind === 'file') return 'isn’t an image, video or PDF';
    if (file.size > MAX_FILE) return 'is over 50 MB';
    try {
      if (kind === 'image') {
        const url = URL.createObjectURL(file), img = new Image();
        img.src = url;
        try { await img.decode(); } finally { URL.revokeObjectURL(url); }
        return '';
      }
      const start = new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer());
      if (kind === 'pdf') return start.includes('%PDF-') ? '' : 'isn’t a real PDF';
      return VIDEO_START.test(start) ? '' : 'isn’t a real video';
    } catch { return kind === 'image' ? 'can’t be opened as an image' : 'can’t be read'; }
  }

  function openProof(goal) {
    const pending = [];
    let busy = 0, saving = false; // busy: batches of files still being looked at
    let closed = false, checking = null; // checking: AbortController while images are being checked
    const modal = openModal(`
      <div class="modal-icon">${icons.check}</div>
      <h3>Complete “${esc(goal.title)}”</h3>
      <p>Attach a screenshot, photo, video or PDF if you'd like to record how you finished — <strong>proof is optional</strong>.</p>
      <label class="drop" id="drop" tabindex="0">
        <input type="file" id="file-in" multiple accept="image/*,video/*,application/pdf" hidden>
        <span class="d-icon">${icons.upload}</span>
        <strong>Drop files or click to browse</strong>
        <span>Paste a screenshot with <kbd>Ctrl</kbd> <kbd>V</kbd> · up to ${MAX_FILES} files, 50 MB each</span>
      </label>
      <div class="pending" id="pending"></div>
      <div class="v-notes" id="v-notes" role="status"></div>
      <div class="v-consent" id="v-consent" hidden>
        <strong>${icons.shield}Check your proof?</strong>
        <p>${CONSENT_TEXT}</p>
        <div><button class="btn btn-secondary sm" id="v-no">No, just attach it</button><button class="btn btn-primary sm" id="v-yes">I’m 18 or older, check it</button></div>
      </div>
      <label class="field-label spaced" for="proof-note">Note <span class="subtle" style="font-weight:400">Optional</span></label>
      <textarea class="input" id="proof-note" maxlength="500" placeholder="What did you do? Links, details…"></textarea>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="proof-cancel">Cancel</button>
        <button class="btn btn-primary" id="proof-submit">${icons.check}Mark complete</button>
      </div>`);

    const drop = $('#drop', modal), input = $('#file-in', modal), list = $('#pending', modal), submit = $('#proof-submit', modal);
    const draw = () => {
      list.innerHTML = pending.map((p, i) => `
        <div class="thumb" title="${esc(p.file.name)}">${thumbHTML({ type: p.file.type, url: p.url, name: p.file.name })}
          ${p.check && p.check.status === 'unrelated' ? '<span class="kind bad">NO MATCH</span>' : ''}
          <button class="rm" data-i="${i}" aria-label="Remove ${esc(p.file.name)}">${icons.x}</button></div>`).join('');
      const bad = pending.filter((p) => p.check && p.check.status === 'unrelated');
      $('#v-notes', modal).innerHTML = bad.map((p) => `<div>${icons.alert}<span><strong>This image won’t count as proof.</strong> ${esc(p.check.reason)}</span></div>`).join('')
        + (bad.length ? '<p>Attach a different image, or complete the goal without it.</p>' : '');
      // proof is optional — the Mark complete button stays enabled with zero files
      // (but wait for files still being read, so none is left out)
      submit.disabled = busy > 0;
      submit.innerHTML = busy ? '<span class="spinner"></span>Reading files' : `${icons.check}${pending.length > bad.length ? 'Mark complete' : 'Complete without proof'}`;
      $('#proof-cancel', modal).textContent = 'Cancel';
    };
    // Browse, paste and drag-and-drop all end up here.
    const add = async (files) => {
      const batch = [...files]; // the browser empties the original list
      if (checking || saving || discard || !batch.length) return;
      busy++; draw();
      const rejected = [];
      for (const f of batch) {
        const problem = pending.length < MAX_FILES ? await fileProblem(f) : '';
        if (closed) return;
        if (problem) { rejected.push(`“${f.name || 'Pasted file'}” ${problem}`); continue; }
        if (pending.length >= MAX_FILES) { toast(`You can attach up to ${MAX_FILES} files.`, 'err'); break; }
        pending.push({ file: f, url: URL.createObjectURL(f) });
      }
      busy--;
      if (rejected.length) toast(`Not attached: ${rejected.slice(0, 3).join('; ')}${rejected.length > 3 ? `; and ${rejected.length - 3} more` : ''}.`, 'err');
      draw();
    };
    input.addEventListener('change', () => { add(input.files); input.value = ''; });
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => add(e.dataTransfer.files));
    list.addEventListener('click', (e) => {
      const b = e.target.closest('.rm');
      if (!b || checking || saving) return;
      const [p] = pending.splice(+b.dataset.i, 1);
      URL.revokeObjectURL(p.url);
      draw();
    });
    const onPaste = (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); add(files); }
    };
    document.addEventListener('paste', onPaste);
    modalCleanup = () => { closed = true; checking?.abort(); document.removeEventListener('paste', onPaste); pending.forEach((p) => URL.revokeObjectURL(p.url)); };

    // While checking, Cancel becomes "Skip check": the goal still completes, just not verified.
    $('#proof-cancel', modal).addEventListener('click', () => { if (checking) checking.abort(); else requestCloseModal(); });
    modalDirty = () => pending.length > 0 || busy > 0 || !!$('#proof-note', modal).value.trim();
    $('#v-yes', modal).addEventListener('click', () => { Verify.setConsent(true); $('#v-consent', modal).hidden = true; submit.click(); });
    $('#v-no', modal).addEventListener('click', () => { Verify.setConsent(false); $('#v-consent', modal).hidden = true; submit.click(); });

    submit.addEventListener('click', async () => {
      const toCheck = VERIFY_URL ? pending.filter((p) => !p.check) : [];
      if (toCheck.some((p) => kindOf(p.file.type) === 'image')) {
        if (Verify.consent() === undefined) { $('#v-consent', modal).hidden = false; $('#v-consent', modal).scrollIntoView({ block: 'nearest' }); return; }
        if (Verify.consent()) {
          submit.disabled = true; submit.innerHTML = '<span class="spinner"></span>Checking proof'; $('#proof-cancel', modal).textContent = 'Skip check';
          checking = new AbortController();
        }
      }
      if (toCheck.length) {
        const text = $('#proof-note', modal).value.trim();
        await Promise.all(toCheck.map(async (p) => { p.check = await Verify.check(goal, p.file, text, checking && checking.signal); }));
        checking = null;
        if (discard) await discard.answer; // don't complete the goal while asking whether to discard it
        if (closed) return;
        draw();
        // Say why, and let them choose: another image, or complete without this one.
        if (toCheck.some((p) => p.check.status === 'unrelated')) return;
      }
      if (monthStatus(goal.year, goal.month) !== 'current') {
        toast(`You can only complete this goal during ${MONTHS[goal.month]} ${goal.year}.`, 'err');
        closeModal(); renderSheet(); renderApp();
        return;
      }
      saving = true;
      goal = S.goals.find((x) => x.id === goal.id) || goal; // a sync may have replaced it while this was open
      submit.disabled = true;
      submit.innerHTML = '<span class="spinner"></span>Saving';
      const note = $('#proof-note', modal).value.trim();
      const keep = pending.filter((p) => !(p.check && p.check.status === 'unrelated')); // never saved as proof
      const proofs = keep.map((p, i) => ({
        id: uid(), goalId: goal.id, email: S.user.email, order: i,
        name: p.file.name || `proof-${i + 1}`, type: p.file.type, size: p.file.size, blob: p.file, addedAt: Date.now()
      }));
      const updated = { ...goal, done: true, completedAt: Date.now(), updatedAt: Date.now(), note, proofCount: proofs.length, checks: keep.map((p, i) => p.check && { proofId: proofs[i].id, ...p.check }).filter(Boolean) };
      try {
        await dbWrite(['goals', 'proofs'], (t) => {
          proofs.forEach((p) => t.objectStore('proofs').put(p));
          t.objectStore('goals').put(updated);
        });
      } catch (ex) {
        toast(pending.length ? 'Couldn’t save your proof. Try smaller files.' : 'Couldn’t save. Try again.', 'err');
        saving = false;
        submit.disabled = false; submit.innerHTML = `${icons.check}Mark complete`;
        return;
      }
      Object.assign(goal, updated);
      Sync.push('goals', goal);
      dropProofCache(goal.id);
      closeModal();
      S.filled = `${goal.year}-${goal.month}`; // animate its segment, this once
      renderSheet();
      renderApp();
      S.filled = null;
      reward(goal);
      const failed = goal.checks.find((c) => c.status === 'unavailable');
      if (failed && !isVerified(goal)) toast(`Not verified: ${failed.reason} You can check it again from the goal.`, 'err');
    });
  }

  function confirmDialog({ title, body, confirm, danger, icon }) {
    return new Promise((resolve) => {
      const modal = openModal(`
        <div class="modal-icon ${danger ? 'danger' : ''}">${icon || icons.alert}</div>
        <h3>${title}</h3>
        <p>${body}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-r="0">Cancel</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${confirm}</button>
        </div>`);
      let settled = false;
      const finish = (v) => { if (settled) return; settled = true; modalCleanup = null; closeModal(); resolve(v); };
      modalCleanup = () => { if (!settled) { settled = true; resolve(false); } };
      $$('[data-r]', modal).forEach((b) => b.addEventListener('click', () => finish(b.dataset.r === '1')));
      setTimeout(() => $('[data-r="1"]', modal)?.focus(), 40);
    });
  }

  function openDeleteAccount() {
    const email = S.user.email;
    const modal = openModal(`
      <div class="modal-icon danger">${icons.trash}</div>
      <h3>Delete your account?</h3>
      <p>This permanently deletes <strong>${esc(email)}</strong> along with every goal and proof stored for it on this device. This can’t be undone.</p>
      <label class="field"><span class="field-label">Enter your password to confirm</span>
        <input class="input" type="password" id="del-pass" autocomplete="current-password" placeholder="Your password"></label>
      <div class="form-error" id="del-err" role="alert"></div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button class="btn btn-danger" id="del-go">Delete account</button>
      </div>`);
    const pass = $('#del-pass', modal), go = $('#del-go', modal), err = $('#del-err', modal);
    const showErr = (msg) => { err.innerHTML = `${icons.alert}<span>${esc(msg)}</span>`; err.classList.remove('show'); void err.offsetWidth; err.classList.add('show'); };
    pass.addEventListener('input', () => err.classList.remove('show'));
    const run = async () => {
      if (!pass.value) { showErr('Enter your password.'); pass.focus(); return; }
      go.disabled = true; go.innerHTML = '<span class="spinner"></span>Deleting';
      try {
        const u = auth.currentUser;
        await FB.reauthenticateWithCredential(u, FB.EmailAuthProvider.credential(u.email, pass.value));
        forgetAccount(email);
        await FB.deleteUser(u); // triggers onAuthStateChanged → sign-in screen
        await deleteLocalData(email);
        toast('Your account has been deleted');
      } catch (ex) {
        if (!go.isConnected) { toast(authMessage(ex), 'err'); return; }
        go.disabled = false; go.textContent = 'Delete account';
        const wrong = ['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(ex.code);
        showErr(wrong ? 'Incorrect password.' : authMessage(ex));
        if (S.user) rememberAccount(S.user);
      }
    };
    go.addEventListener('click', run);
    pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
    setTimeout(() => pass.focus(), 40);
  }

  async function removeProofs(goalId) {
    const list = await dbByIndex('proofs', 'goalId', goalId);
    await dbWrite(['proofs'], (t) => list.forEach((p) => t.objectStore('proofs').delete(p.id)));
    dropProofCache(goalId);
  }

  async function toggleGoal(id) {
    const g = S.goals.find((x) => x.id === id);
    if (!g) return;
    const st = monthStatus(g.year, g.month);
    if (st !== 'current') {
      toast(st === 'future' ? `This goal unlocks on ${fmtLong(new Date(g.year, g.month, 1))}.` : 'This month has ended.', 'err');
      return;
    }
    if (!g.done) {
      if (!canProve(g)) {
        openGoalDetail(id);
        const bd = blockedDeps(g);
        toast(bd.length ? `First finish ${bd.length === 1 ? `“${bd[0].title}”` : `${bd.length} prerequisite goals`}, then complete “${g.title}”.` : `Finish all ${goalSteps(g).length} steps first, then complete “${g.title}”.`, 'err');
        return;
      }
      openProof(g);
      return;
    }
    if (await undoCompletion(g)) { renderSheet(); renderApp(); toast('Completion undone'); }
  }

  async function undoCompletion(g) {
    const ok = await confirmDialog({
      title: 'Undo completion?', icon: icons.undo,
      body: `<strong>“${esc(g.title)}”</strong> will go back to not done${hasProof(g) ? ', and its proof will be deleted' : ''}.${hasSteps(g) ? ' Its steps are kept.' : ''}`,
      confirm: 'Undo completion', danger: true
    });
    if (!ok) return false;
    await removeProofs(g.id);
    Object.assign(g, { done: false, completedAt: null, note: '', proofCount: 0, checks: [], updatedAt: Date.now() });
    await dbWrite(['goals'], (t) => t.objectStore('goals').put(g));
    Sync.push('goals', g);
    return true;
  }

  /* ---------- Steps (checklist within a goal) ---------- */
  async function saveGoal(g) { g.updatedAt = Date.now(); await dbWrite(['goals'], (t) => t.objectStore('goals').put(g)); Sync.push('goals', g); }
  function refreshAfterStep() { renderDetail(); renderSheet(); renderApp(); }

  async function addStep(goalId, rawTitle) {
    const g = S.goals.find((x) => x.id === goalId);
    if (!g) return;
    if (g.done) throw new Error('This goal is already complete. Undo it first to change its steps.');
    if (monthStatus(g.year, g.month) === 'past') throw new Error('This month has ended. Steps can no longer change.');
    const title = String(rawTitle || '').trim().replace(/\s+/g, ' ');
    if (!title) throw new Error('Name this step first.');
    const steps = goalSteps(g).slice();
    if (steps.length >= MAX_STEPS) throw new Error(`A goal can have up to ${MAX_STEPS} steps.`);
    steps.push({ id: uid(), title, done: false });
    g.steps = steps;
    await saveGoal(g);
    refreshAfterStep();
  }
  async function toggleStep(goalId, stepId) {
    const g = S.goals.find((x) => x.id === goalId);
    if (!g || g.done || monthStatus(g.year, g.month) === 'past') return;
    g.steps = goalSteps(g).map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
    await saveGoal(g);
    refreshAfterStep();
  }
  async function renameStep(goalId, stepId, rawTitle) {
    const g = S.goals.find((x) => x.id === goalId);
    if (!g || g.done || monthStatus(g.year, g.month) === 'past') return;
    const title = String(rawTitle || '').trim().replace(/\s+/g, ' ');
    if (!title) return;
    g.steps = goalSteps(g).map((s) => (s.id === stepId ? { ...s, title } : s));
    await saveGoal(g);
  }
  async function deleteStep(goalId, stepId) {
    const g = S.goals.find((x) => x.id === goalId);
    if (!g || g.done || monthStatus(g.year, g.month) === 'past') return;
    g.steps = goalSteps(g).filter((s) => s.id !== stepId);
    await saveGoal(g);
    refreshAfterStep();
  }

  /* ---------- Category / deadline / links ---------- */
  async function setGoalCategory(g, catId) {
    if (monthStatus(g.year, g.month) === 'past') return;
    g.category = catId && allCats()[catId] ? catId : '';
    await saveGoal(g);
    renderSheet(); renderApp();
  }
  // Returns false, saving nothing, when the date is outside the goal's month.
  async function setGoalDeadline(g, val) {
    if (monthStatus(g.year, g.month) === 'past') return true;
    const ts = fromDateInput(val);
    if (ts && !deadlineFits(ts, g.year, g.month)) return false;
    if (ts === (g.deadline || null)) return true;
    g.deadline = ts;
    await saveGoal(g);
    renderSheet(); renderApp();
    return true;
  }
  async function addGoalLink(g, rawUrl) {
    if (monthStatus(g.year, g.month) === 'past') return;
    let u = String(rawUrl || '').trim();
    if (!u) return;
    if (!URL_RE.test(u)) u = 'https://' + u;
    try { new URL(u); } catch { throw new Error('Enter a valid link, like https://example.com'); }
    const links = goalLinks(g).slice();
    if (links.length >= 20) throw new Error('Up to 20 links per goal.');
    links.push(u);
    g.links = links;
    await saveGoal(g);
    renderDetail(); renderSheet(); renderApp();
  }
  async function removeGoalLink(g, i) {
    if (monthStatus(g.year, g.month) === 'past') return;
    const links = goalLinks(g).slice();
    links.splice(i, 1);
    g.links = links;
    await saveGoal(g);
    renderDetail(); renderSheet(); renderApp();
  }

  /* ---------- Dependencies & assistant ---------- */
  async function addGoalDep(g, depId) {
    if (monthStatus(g.year, g.month) === 'past' || !depId || depId === g.id) return;
    if (goalDeps(g).includes(depId)) return;
    if (wouldCycle(g.id, depId)) { toast('That would create a dependency loop.', 'err'); return; }
    g.deps = [...goalDeps(g), depId];
    await saveGoal(g);
    renderDetail(); renderSheet(); renderApp();
  }
  async function removeGoalDep(g, depId) {
    if (monthStatus(g.year, g.month) === 'past') return;
    g.deps = goalDeps(g).filter((x) => x !== depId);
    await saveGoal(g);
    renderDetail(); renderSheet(); renderApp();
  }
  async function assistMilestones(id) {
    const g = S.goals.find((x) => x.id === id);
    if (!g || g.done || monthStatus(g.year, g.month) === 'past') return;
    const existing = goalSteps(g).map((s) => s.title.toLowerCase());
    const sug = assist.milestones(g.title).filter((s) => !existing.includes(s.toLowerCase()));
    const room = MAX_STEPS - goalSteps(g).length;
    if (!sug.length || room <= 0) { toast('Already has a full set of steps.'); return; }
    const added = sug.slice(0, room).map((title) => ({ id: uid(), title, done: false }));
    g.steps = [...goalSteps(g), ...added];
    await saveGoal(g);
    renderDetail(); renderSheet(); renderApp();
    toast(`Added ${plural(added.length, 'suggested step')}`);
  }

  /* ---------- Goal detail page ---------- */
  function openGoalDetail(id) {
    const g = S.goals.find((x) => x.id === id);
    if (!g) return;
    S.detailId = id;
    S.menu = false;
    const modal = openModal('<div class="detail"></div>', 'detail');
    modalCleanup = () => { if (commitDeadline) commitDeadline(true); commitDeadline = null; detailStale = false; S.detailId = null; };
    modal.addEventListener('focusout', () => setTimeout(() => { if (detailStale) renderDetail(); }));
    renderDetail();
  }

  function detailInner(g) {
    const st = monthStatus(g.year, g.month);
    const steps = goalSteps(g);
    const dC = steps.filter((s) => s.done).length;
    const pct = steps.length ? Math.round((dC / steps.length) * 100) : 0;
    const editable = st !== 'past' && !g.done;   // can add / rename / remove / tick steps
    const metaEditable = st !== 'past';          // category / deadline / links (even once done, within its month)
    const links = goalLinks(g);
    const pill = g.done ? `<span class="pill pill-success">${icons.check}${hasProof(g) ? 'Proven' : 'Completed'}</span>`
      : st === 'current' ? '<span class="pill pill-accent"><i></i>Open now</span>'
      : st === 'future' ? `<span class="pill">${icons.lock}Locked</span>`
      : '<span class="pill">Closed</span>';

    // Footer: how the whole goal gets completed.
    let foot;
    if (g.done) {
      foot = `<div class="detail-note">${icons.check}<span>Completed ${fmtLong(g.completedAt)}${hasProof(g) ? ` with ${plural(g.proofCount, 'proof')}` : ''}.${verifyTag(g)}</span></div>
        ${canRecheck(g) ? `<button class="btn btn-secondary" data-action="detail-recheck">${icons.shield}Check proof</button>` : ''}
        <button class="btn btn-secondary" data-action="detail-undo">${icons.undo}Undo completion</button>`;
    } else if (st === 'current') {
      const ready = canProve(g);
      const bd = blockedDeps(g);
      const msg = ready ? (steps.length ? 'All steps done — ready to complete. Attach proof if you like.' : 'Ready to complete. Attach proof if you like — it\u2019s optional.')
        : bd.length ? `Finish ${bd.length === 1 ? `“${esc(bd[0].title)}”` : `${bd.length} prerequisite goals`} first${steps.length && !allStepsDone(g) ? ', and tick every step' : ''}.`
        : `Tick all ${steps.length} steps, then you can complete this goal.`;
      foot = `<div class="detail-note">${ready ? icons.check : (bd.length ? icons.layers : icons.list)}<span>${msg}</span></div>
        <button class="btn btn-primary" data-action="detail-complete" ${ready ? '' : 'disabled'}>${icons.check}Complete goal</button>`;
    } else if (st === 'future') {
      foot = `<div class="detail-note">${icons.lock}<span>This goal unlocks on ${fmtLong(new Date(g.year, g.month, 1))}. Plan its steps now; complete it then.</span></div>`;
    } else {
      foot = `<div class="detail-note miss">${icons.x}<span>${MONTHS[g.month]} ${g.year} has ended. This goal can no longer be completed.</span></div>`;
    }

    const stepList = steps.length ? `<ul class="step-list" id="step-list">${steps.map((s) => `
      <li class="step-row ${s.done ? 'done' : ''}" data-step-row="${s.id}">
        <button class="gcheck step-check" data-step="${s.id}" ${editable ? '' : 'disabled'} aria-label="${s.done ? 'Done' : 'Not done'}: ${esc(s.title)}" title="${editable ? (s.done ? 'Mark not done' : 'Mark done') : 'Locked'}">${s.done ? icons.check : ''}</button>
        <span class="step-title" ${editable ? 'contenteditable="true" spellcheck="false"' : ''} data-step-title="${s.id}">${esc(s.title)}</span>
        ${editable ? `<button class="icon-btn sm danger step-del" data-step="${s.id}" aria-label="Delete step" title="Delete step">${icons.trash}</button>` : ''}
      </li>`).join('')}</ul>` : `
      <div class="step-empty">${icons.listCheck}<div><strong>No steps yet</strong><span>${editable ? 'Break this goal into smaller steps, or just complete it.' : 'This goal had no steps.'}</span></div></div>`;

    return `
      <header class="detail-head">
        <div class="crumbs">${icons.calendar}<span class="num">${g.year}</span>${icons.right}<span>${MONTHS[g.month]}</span></div>
        <div class="detail-head-actions">
          ${!g.done && st !== 'past' ? `<button class="icon-btn sm danger" data-action="detail-delete" aria-label="Delete goal" title="Delete goal">${icons.trash}</button>` : ''}
          <button class="icon-btn sm" data-action="close-modal" aria-label="Close" title="Close (Esc)">${icons.x}</button>
        </div>
      </header>
      <div class="detail-title">
        <h2>${esc(g.title)} ${pill}</h2>
        ${steps.length ? `<div class="detail-progress"><div class="bar ${dC === steps.length ? 'success' : ''}"><i style="width:${pct}%"></i></div><span>${dC} of ${steps.length} steps done</span></div>` : ''}
      </div>
      <div class="detail-body">
        ${detailPropsHTML(g, metaEditable)}

        ${(metaEditable || depGoals(g).length) ? depsBlockHTML(g, metaEditable) : ''}

        <div class="step-head"><span class="pal-label">${icons.list}Milestones</span><div class="step-head-r">${steps.length ? `<span class="step-sub">All must be ticked to complete the goal</span>` : ''}${editable ? `<button class="btn btn-ghost sm assist-btn" data-action="assist-steps" data-id="${g.id}" title="Suggest milestones (on-device)">${icons.sparkle}Suggest</button>` : ''}</div></div>
        ${stepList}
        ${editable ? `
          <form class="step-form" id="step-form">
            <div class="input-wrap">
              <input class="input" id="step-input" maxlength="140" autocomplete="off" placeholder="Add a milestone…" aria-label="New milestone">
            </div>
            <button class="btn btn-secondary" type="submit">${icons.plus}Add</button>
          </form>` : ''}

        <div class="step-head" style="margin-top:16px"><span class="pal-label">${icons.link}Links</span><span class="step-sub">Attach supporting links as evidence</span></div>
        ${links.length ? `<ul class="link-list" id="link-list">${links.map((u, i) => `
          <li class="link-row">
            <button class="link-open" data-action="open-link" data-url="${esc(u)}" title="${esc(u)}">${icons.link}<span>${esc(u.replace(/^https?:\/\//, ''))}</span></button>
            ${metaEditable ? `<button class="icon-btn sm danger" data-link-rm="${i}" aria-label="Remove link" title="Remove link">${icons.x}</button>` : ''}
          </li>`).join('')}</ul>` : `<div class="muted-row sm">${metaEditable ? 'No links yet.' : 'No links were attached.'}</div>`}
        ${metaEditable ? `
          <form class="step-form" id="link-form">
            <div class="input-wrap"><input class="input" id="link-input" type="url" autocomplete="off" placeholder="https://…" aria-label="Add a link"></div>
            <button class="btn btn-secondary" type="submit">${icons.plus}Add link</button>
          </form>` : ''}
      </div>
      <footer class="detail-foot">${foot}</footer>`;
  }

  function detailPropsHTML(g, metaEditable) {
    const all = allCats();
    const minDate = toDateInput(new Date(g.year, g.month, 1).getTime());
    const maxDate = toDateInput(new Date(g.year, g.month + 1, 0).getTime());
    return `
      <div class="detail-props">
        <label class="prop">
          <span class="prop-l">${icons.tag}Category</span>
          <select class="input sm" id="g-cat" ${metaEditable ? '' : 'disabled'} aria-label="Category">
            <option value="">No category</option>
            ${Object.entries(all).map(([id, c]) => `<option value="${id}" ${g.category === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </label>
        <label class="prop">
          <span class="prop-l">${icons.clock}Deadline</span>
          <input type="date" class="input sm" id="g-deadline" value="${g.deadline ? esc(toDateInput(g.deadline)) : ''}" min="${minDate}" max="${maxDate}" ${metaEditable ? '' : 'disabled'} aria-label="Deadline">
        </label>
        <div class="form-error ${metaEditable && deadlineMisfit(g) ? 'show' : ''}" id="g-deadline-err" role="alert">${icons.alert}<span>${deadlineRule(g.year, g.month)}</span></div>
      </div>`;
  }

  function depsBlockHTML(g, editable) {
    const deps = depGoals(g);
    const candidates = S.goals.filter((x) => x.id !== g.id && x.year === g.year && !goalDeps(g).includes(x.id) && !wouldCycle(g.id, x.id));
    return `
      <div class="step-head"><span class="pal-label">${icons.layers}Depends on</span><span class="step-sub">Prerequisite goals to finish first</span></div>
      ${deps.length ? `<ul class="dep-list" id="dep-list">${deps.map((d) => `
        <li class="dep-row ${d.done ? 'done' : ''}">
          <span class="dep-status">${d.done ? icons.check : icons.lock}</span>
          <span class="dep-title">${esc(d.title)}</span><span class="dep-mon">${MON[d.month]}</span>
          ${editable ? `<button class="icon-btn sm danger" data-dep-rm="${d.id}" aria-label="Remove prerequisite" title="Remove">${icons.x}</button>` : ''}
        </li>`).join('')}</ul>` : `<div class="muted-row sm">${editable ? 'No prerequisites.' : 'No prerequisites.'}</div>`}
      ${editable && candidates.length ? `<select class="input sm dep-add" id="dep-add" aria-label="Add a prerequisite"><option value="">Add a prerequisite…</option>${candidates.map((x) => `<option value="${x.id}">${esc(x.title)} · ${MON[x.month]}</option>`).join('')}</select>` : ''}`;
  }

  let commitDeadline = null; // saves what has been typed in the open goal window's deadline field
  let detailStale = false;   // something changed (such as a sync) while a field was being typed in
  function renderDetail() {
    if (S.detailId == null) return;
    const modal = $('.modal', modalHost);
    if (!modal) return;
    const g = S.goals.find((x) => x.id === S.detailId);
    if (!g) { closeModal(); return; }
    // Redrawing would remove the field being typed in and save it half-finished, so wait until it's left.
    if (document.activeElement?.matches('#g-deadline, .step-title') && modal.contains(document.activeElement)) { detailStale = true; return; }
    detailStale = false;
    const inputHadFocus = document.activeElement && document.activeElement.id === 'step-input';
    const prevVal = $('#step-input', modal)?.value || '';
    modal.innerHTML = detailInner(g);
    bindDetail(g, modal);
    if (g.done) hydrateThumbs(modal);
    const input = $('#step-input', modal);
    if (input && inputHadFocus) { input.value = prevVal; input.focus(); }
  }

  function bindDetail(g, modal) {
    const st = monthStatus(g.year, g.month);
    const editable = st !== 'past' && !g.done;

    $('#step-form', modal)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#step-input', modal);
      const val = input.value;
      input.value = '';
      try { await addStep(g.id, val); }
      catch (ex) { toast(ex.message, 'err'); const i = $('#step-input', modalHost); if (i) { i.value = val; i.focus(); } }
    });

    const listEl = $('#step-list', modal);
    if (listEl && editable) {
      listEl.addEventListener('click', (e) => {
        const chk = e.target.closest('.step-check');
        if (chk && !chk.disabled) { toggleStep(g.id, chk.dataset.step); return; }
        const del = e.target.closest('.step-del');
        if (del) { deleteStep(g.id, del.dataset.step); }
      });
      // Inline rename: save on blur / Enter.
      $$('.step-title[contenteditable]', listEl).forEach((el) => {
        el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); el.blur(); } });
        el.addEventListener('blur', () => {
          const txt = el.textContent.trim();
          const cur = goalSteps(g).find((s) => s.id === el.dataset.stepTitle);
          if (!txt) { renderDetail(); return; }
          if (cur && txt !== cur.title) renameStep(g.id, el.dataset.stepTitle, txt);
        });
      });
    }

    $('#g-cat', modal)?.addEventListener('change', (e) => setGoalCategory(g, e.target.value));
    const dl = $('#g-deadline', modal), dlErr = $('#g-deadline-err', modal);
    let dlChanged = false;
    ['input', 'change'].forEach((ev) => dl.addEventListener(ev, () => { dlChanged = true; }));
    const commit = async (closing) => {
      const partial = dl.validity.badInput;
      if (commitDeadline !== commit || (!dlChanged && !partial)) return;
      dlChanged = false;
      const cur = S.goals.find((x) => x.id === g.id); // a sync may have replaced it
      if (!cur) return;
      const ok = !partial && await setGoalDeadline(cur, dl.value);
      const msg = `Not saved. ${partial ? 'Finish the deadline’s date, or clear it.' : deadlineRule(g.year, g.month)}`;
      $('span', dlErr).textContent = msg;
      dlErr.classList.toggle('show', !ok);
      if (!ok && closing === true) toast(`Deadline not saved. ${partial ? 'The date wasn’t finished.' : `It must be in ${MONTHS[g.month]} ${g.year}.`}`, 'err');
    };
    commitDeadline = commit;
    onFinish(dl, commit);
    $('#link-form', modal)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#link-input', modal);
      try { await addGoalLink(g, input.value); } catch (ex) { toast(ex.message, 'err'); }
    });
    $('#link-list', modal)?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-link-rm]');
      if (rm) removeGoalLink(g, +rm.dataset.linkRm);
    });
    const depAdd = $('#dep-add', modal);
    if (depAdd) onFinish(depAdd, () => { if (depAdd.isConnected && depAdd.value) addGoalDep(g, depAdd.value); });
    $('#dep-list', modal)?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-dep-rm]');
      if (rm) removeGoalDep(g, rm.dataset.depRm);
    });

    $('[data-action="detail-complete"]', modal)?.addEventListener('click', () => {
      if (!canProve(g)) { toast(blockedDeps(g).length ? 'Finish the prerequisite goals first.' : 'Finish every step first.', 'err'); return; }
      openProof(g); // replaces this modal; on success the sheet/overview refresh
    });
    $('[data-action="detail-undo"]', modal)?.addEventListener('click', async () => {
      if (await undoCompletion(g)) { renderDetail(); renderSheet(); renderApp(); toast('Completion undone'); }
    });
    $('[data-action="detail-recheck"]', modal)?.addEventListener('click', (e) => recheckProof(g, e.currentTarget));
    $('[data-action="detail-delete"]', modal)?.addEventListener('click', () => { deleteGoal(g.id); });
  }

  async function deleteGoal(id) {
    const g = S.goals.find((x) => x.id === id);
    if (!g) return;
    const ok = await confirmDialog({
      title: 'Delete this goal?', icon: icons.trash,
      body: `<strong>“${esc(g.title)}”</strong>${hasProof(g) ? ' and its proof' : ''} will be permanently removed.`,
      confirm: 'Delete goal', danger: true
    });
    if (!ok) return;
    await removeProofs(g.id);
    await dbWrite(['goals'], (t) => t.objectStore('goals').delete(g.id));
    S.goals = S.goals.filter((x) => x.id !== id);
    Sync.tombstone('goals', id);
    renderSheet(); renderApp();
    toast('Goal deleted');
  }

  /* ======================================================================
     Lightbox
     ====================================================================== */
  let lb = null;
  async function openLightbox(goalId, i) {
    const list = await proofsFor(goalId);
    lb = { list, i };
    lightboxHost.innerHTML = '<div class="scrim" data-action="close-lb"></div><div class="lb"></div>';
    drawLightbox();
    requestAnimationFrame(() => requestAnimationFrame(() => lightboxHost.classList.add('open')));
  }
  function drawLightbox() {
    const { list, i } = lb;
    const p = list[i];
    const k = kindOf(p.type);
    const media = k === 'image' ? `<img class="lb-media" src="${p.url}" alt="${esc(p.name)}">`
      : k === 'video' ? `<video class="lb-media" src="${p.url}" controls autoplay></video>`
      : `<iframe class="lb-media" src="${p.url}" title="${esc(p.name)}"></iframe>`;
    $('.lb', lightboxHost).innerHTML = `
      ${media}
      <div class="lb-bar"><span>${esc(p.name)} · ${i + 1} of ${list.length} · ${fmtSize(p.size)}</span>
        <button class="icon-btn sm" data-action="close-lb" aria-label="Close">${icons.x}</button></div>
      ${list.length > 1 ? `
        <button class="lb-nav prev" data-action="lb-nav" data-d="-1" aria-label="Previous">${icons.left}</button>
        <button class="lb-nav next" data-action="lb-nav" data-d="1" aria-label="Next">${icons.right}</button>` : ''}`;
  }
  function closeLightbox() {
    lightboxHost.classList.remove('open');
    lb = null;
    setTimeout(() => { if (!lb) lightboxHost.innerHTML = ''; }, 240);
  }

  /* ======================================================================
     Feedback
     ====================================================================== */
  function copyText(text) {
    const done = () => toast('Summary copied to clipboard');
    const fail = () => toast('Couldn’t copy — select and copy manually.', 'err');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {
        try { legacyCopy(text); done(); } catch { fail(); }
      });
    } else {
      try { legacyCopy(text); done(); } catch { fail(); }
    }
  }
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }

  function toast(msg, kind = 'ok') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = `<span class="t-icon">${kind === 'err' ? icons.x : kind === 'cheer' ? icons.sparkle : icons.check}</span><span>${esc(msg)}</span>`;
    toastHost.appendChild(el);
    while (toastHost.children.length > 3) toastHost.firstElementChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, kind === 'ok' ? 2800 : 4200);
  }

  function confetti(big) {
    if (P.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.createElement('canvas');
    c.className = 'confetti';
    const dpr = devicePixelRatio || 1;
    c.width = innerWidth * dpr; c.height = innerHeight * dpr;
    document.body.appendChild(c);
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const accent = currentAccent();
    const colors = [accent, accent, '#3ecf8e', '#ffffff', '#e8a93a'];
    const ox = innerWidth / 2, oy = innerHeight * 0.4, length = big ? 240 : 90, spread = big ? 13 : 7, ms = big ? 2800 : 1500;
    const parts = Array.from({ length }, () => {
      const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * spread;
      return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, r: Math.random() * Math.PI, vr: (Math.random() - .5) * .25, w: 4 + Math.random() * 5, h: 2 + Math.random() * 3, c: colors[(Math.random() * colors.length) | 0] };
    });
    const t0 = performance.now();
    (function frame(t) {
      const life = (t - t0) / ms;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += 0.24; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - life); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      }
      if (life < 1) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }

  /* ======================================================================
     Global events
     ====================================================================== */
  function goView(view) {
    S.menu = false;
    if (S.view !== view) { S.view = view; S.animate = true; closeSheet(); }
    renderApp();
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (S.menu && !e.target.closest('.menu') && a?.dataset.action !== 'account-menu') { S.menu = false; renderApp(); }
    if (!a || a.disabled) return;
    const d = a.dataset;
    switch (d.action) {
      case 'account-menu': S.menu = !S.menu; renderApp(); break;
      case 'nav': goView(d.view); break;
      case 'this-month': {
        const now = new Date();
        if (S.view !== 'overview') goView('overview');
        if (S.year !== now.getFullYear()) { S.year = now.getFullYear(); renderApp(); }
        openSheet(now.getMonth());
        break;
      }
      case 'quick-add': openQuickAdd({ month: d.m != null ? +d.m : (S.open ?? undefined) }); break;
      case 'voice-add': openQuickAdd({ month: S.open ?? undefined, listen: true }); break;
      case 'open-month': openSheet(+d.m); break;
      case 'open-goal': openGoalDetail(d.id); break;
      case 'assist-steps': assistMilestones(d.id); break;
      case 'open-link': { const u = d.url || ''; if (/^https?:\/\//i.test(u)) { if (window.twelve?.openExternal) window.twelve.openExternal(u); else window.open(u, '_blank', 'noopener'); } break; }
      case 'new-habit': openHabitEditor(); break;
      case 'edit-habit': openHabitEditor(d.id); break;
      case 'del-habit': deleteHabit(d.id); break;
      case 'habit-check': toggleHabitDay(d.id, todayKey()); break;
      case 'habit-day': toggleHabitDay(d.id, d.day); break;
      case 'open-reflection': openReflection(+d.y, +d.m); break;
      case 'open-yearbook': openYearbook(+d.y); break;
      case 'filter-cat': if (S.view !== 'goals') { S.filter.cat = d.cat; goView('goals'); } else { S.filter.cat = d.cat; renderApp(); } break;
      case 'review': S.filter = { cat: 'all', status: d.status }; goView('goals'); break;
      case 'filter-status': S.filter.status = d.status; renderApp(); break;
      case 'clear-filters': S.filter = { cat: 'all', status: 'all' }; renderApp(); break;
      case 'go-year': S.year = +d.y; S.animate = true; renderApp(); break;
      case 'close-sheet': closeSheet(); break;
      case 'sheet-nav': {
        const n = S.open + +d.d;
        if (n >= 0 && n < 12) { S.open = n; renderSheet(); syncSidebarActive(); }
        break;
      }
      case 'year': S.year += +d.d; closeSheet(); renderApp(); break;
      case 'today': S.year = new Date().getFullYear(); renderApp(); break;
      case 'toggle': toggleGoal(d.id); break;
      case 'delete': deleteGoal(d.id); break;
      case 'view-proof': openLightbox(d.goal, +d.i); break;
      case 'close-modal': requestCloseModal(); break;
      case 'close-lb': closeLightbox(); break;
      case 'lb-nav': lb.i = (lb.i + +d.d + lb.list.length) % lb.list.length; drawLightbox(); break;
      case 'signout': S.menu = false; signOut(); break;
      case 'switch-account': S.menu = false; switchAccount(d.email); break;
      case 'add-account': S.menu = false; addAccount(); break;
      case 'forget-account': forgetAccount(d.email); renderApp(); toast('Removed from this device'); break;
      case 'delete-account': openDeleteAccount(); break;
      case 'del-cat': {
        const cat = allCats()[d.cat];
        confirmDialog({ title: 'Delete category?', icon: icons.trash, body: `<strong>“${esc(cat ? cat.name : 'This category')}”</strong> will be removed. Goals using it become uncategorized; nothing else changes.`, confirm: 'Delete category', danger: true })
          .then((ok) => { if (!ok) return; P.customCats = P.customCats.filter((c) => c.id !== d.cat); if (P.defaultCategory === d.cat) P.defaultCategory = ''; savePrefs(); renderApp(); toast('Category deleted'); });
        break;
      }
      case 'set-theme': P.theme = d.theme; savePrefs(); renderApp(); break;
      case 'set-accent': P.accent = d.accent; savePrefs(); renderApp(); break;
      case 'theme-builder': openThemeBuilder(); break;
      case 'apply-theme': applyCustomTheme(d.id); break;
      case 'del-theme': deleteCustomTheme(d.id); break;
      case 'rebind': startRebind(d.key, a); break;
      case 'reset-shortcuts': P.shortcuts = { ...DEFAULT_SHORTCUTS }; savePrefs(); renderApp(); toast('Shortcuts reset'); break;
      case 'test-notify': testNotify(); break;
      case 'update-check': {
        const el = $('#upd-status');
        if (el) el.textContent = 'Checking…';
        (async () => {
          const r = window.twelve?.updates ? await window.twelve.updates.check() : { ok: false };
          if (el) { if (r && r.dev) el.textContent = 'Dev build — updates disabled'; else if (r && !r.ok) el.textContent = 'Couldn’t check — try later'; }
        })();
        break;
      }
      case 'update-install': window.twelve?.updates?.install(); break;
      case 'sync-now': toast('Syncing…'); Sync.start().then(() => { if (Sync.status === 'synced') toast('Synced'); renderApp(); }); break;
      case 'sync-console': window.twelve?.openExternal?.(firestoreConsoleURL()); toast('Opened Firebase. Create a Firestore database, paste the rules, Publish, then toggle sync.'); break;
      case 'copy-rules': copyText(FIRESTORE_RULES); break;
      case 'export-csv': exportCSV(); break;
      case 'export-pdf': exportPDF(); break;
      case 'backup': backupData(); break;
      case 'restore': restoreData(); break;
      case 'voice-test': runVoiceTest(); break;
      case 'speech-settings': window.twelve?.openSpeechSettings?.(); toast('Opened Windows speech settings. Turn on “Online speech recognition”, then try again.'); break;
      case 'new-quote': loadQuote(true); break;
      case 'reset-password':
        a.disabled = true;
        FB.sendPasswordResetEmail(auth, S.user.email)
          .then(() => toast(`Reset link sent to ${S.user.email}`))
          .catch((ex) => toast(authMessage(ex), 'err'))
          .finally(() => { a.disabled = false; });
        break;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (discard) { if (e.key === 'Escape') discard.settle(false); return; }
    if (e.key === 'Escape') {
      if (lb) closeLightbox();
      else if (modalOpen()) requestCloseModal();
      else if (S.menu) { S.menu = false; renderApp(); }
      else if (S.open !== null) closeSheet();
      return;
    }
    if (lb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      lb.i = (lb.i + (e.key === 'ArrowLeft' ? -1 : 1) + lb.list.length) % lb.list.length;
      drawLightbox();
      return;
    }
    if (S.screen !== 'app') return;
    if (rebinding) return; // capture is handled by its own listener
    const sc = P.shortcuts || DEFAULT_SHORTCUTS;
    if ((e.ctrlKey || e.metaKey) && sc.settings && e.key.toLowerCase() === sc.settings) { e.preventDefault(); requestCloseModal(() => goView('settings')); return; }
    if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey || modalOpen() || lb) return;
    const k = e.key.toLowerCase();
    if (sc.newGoal && k === sc.newGoal) { e.preventDefault(); openQuickAdd({ month: S.open ?? undefined }); }
    else if (sc.voice && k === sc.voice) { e.preventDefault(); openQuickAdd({ month: S.open ?? undefined, listen: true }); }
  });

  // Keep month locks honest if the app stays open across midnight / month change.
  let lastKey = '';
  setInterval(() => {
    const d = new Date();
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (lastKey && key !== lastKey && S.user) { renderApp(); renderSheet(); }
    lastKey = key;
  }, 30000);

  // Prevent dropping files onto the window from navigating away.
  ['dragover', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => { if (!e.target.closest?.('#drop')) e.preventDefault(); }));

  // Liquid-glass: a specular highlight that tracks the pointer, plus a subtle 3D tilt on cards.
  let tilted = null;
  const resetTilt = () => { if (tilted) { tilted.style.transform = ''; tilted = null; } };
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('.lumen');
    if (tilted && tilted !== el) resetTilt();
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    if (el.classList.contains('tilt') && !P.reduceMotion) {
      el.style.transform = `perspective(900px) rotateX(${((0.5 - py) * 4.5).toFixed(2)}deg) rotateY(${((px - 0.5) * 4.5).toFixed(2)}deg)`;
      tilted = el;
    }
  }, { passive: true });
  document.addEventListener('pointerdown', resetTilt, { passive: true });
  window.addEventListener('online', () => { if (Sync.on && Sync.status === 'error') Sync.start(); });
  window.addEventListener('blur', resetTilt);

  /* ======================================================================
     Boot
     ====================================================================== */
  // Live auto-update status → Settings row (when open).
  if (window.twelve && window.twelve.updates && window.twelve.updates.onStatus) {
    window.twelve.updates.onStatus((s) => {
      const el = $('#upd-status'), ctl = $('#upd-ctl');
      const v = s.info && s.info.version ? ` ${s.info.version}` : '';
      const text = { checking: 'Checking…', available: `Update${v} found — downloading…`, downloading: `Downloading…${s.info && s.info.percent != null ? ' ' + s.info.percent + '%' : ''}`, none: 'Up to date', ready: `Update${v} ready`, error: 'Couldn’t check — will retry' }[s.state];
      if (el && text) el.textContent = text;
      if (ctl && s.state === 'ready') ctl.innerHTML = '<button class="btn btn-primary sm" data-action="update-install">Restart &amp; update</button>';
      if (s.state === 'ready') toast(`Update${v} ready — restart to apply`);
    });
  }

  (function boot() {
    localStorage.removeItem(LEGACY_SESSION_KEY);
    sessionStorage.removeItem(LEGACY_SESSION_KEY);
    if (!auth) { renderAuth(); S.booted = true; return; }
    root.innerHTML = `<div class="drag-strip"></div><div class="boot">${LOGO}</div>`;
    FB.onAuthStateChanged(auth, (u) => { route(u).catch((ex) => { console.error(ex); renderAuth(); }); });
  })();
})();
