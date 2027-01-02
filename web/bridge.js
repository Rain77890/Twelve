// The website's stand-in for preload.js and desktop/: gives src/app.js the same `window.twelve`,
// built from what browsers offer. Bundled by web/build.js; it then loads the app itself.
import QUOTES from '../desktop/quotes.json';

/* ---------------- Voice input (Web Speech API: Chrome, Edge, Safari) ---------------- */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function makeVoice() {
  const on = { status: new Set(), partial: new Set() };
  const tell = (kind, data) => on[kind].forEach((cb) => cb(data));
  const sub = (kind) => (cb) => { on[kind].add(cb); return () => on[kind].delete(cb); };
  const ERRORS = {
    'not-allowed': 'Microphone access is blocked. Allow it for this site in your browser, then try again.',
    'service-not-allowed': 'Voice input is blocked in this browser. Try Chrome or Edge, or type it instead.',
    'audio-capture': 'No microphone found. Connect one and try again.',
    network: 'Voice input needs an internet connection.',
    'language-not-supported': 'Voice input doesn’t support your browser’s language.'
  };
  let current = null;
  return {
    onStatus: sub('status'),
    onPartial: sub('partial'),
    listen: () => new Promise((resolve) => {
      current?.cancel();
      const rec = new Recognition();
      let text = '', error = null, cancelled = false;
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.onstart = () => tell('status', { state: 'listening', engine: 'browser' });
      rec.onresult = (e) => { text = [...e.results].map((r) => r[0].transcript).join(' ').trim(); tell('partial', { text }); };
      rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') error = ERRORS[e.error] || 'Voice input failed. Try again, or type it instead.'; };
      const timer = setTimeout(() => rec.stop(), 30000);
      const me = { cancel() { cancelled = true; rec.abort(); } };
      rec.onend = () => {
        clearTimeout(timer);
        if (current === me) current = null;
        resolve(cancelled ? { ok: false, cancelled: true } : error ? { ok: false, error } : { ok: true, text, engine: 'browser' });
      };
      current = me;
      try { rec.start(); } catch { clearTimeout(timer); current = null; resolve({ ok: false, error: 'Voice input couldn’t start. Try again.' }); }
    }),
    cancel: () => current?.cancel()
  };
}

/* ---------------- Files, PDF, notifications ---------------- */
function fileSave({ name, content }) {
  const a = document.createElement('a');
  // The mark at the start tells Excel the file is UTF-8, so names with accents survive.
  a.href = URL.createObjectURL(new Blob([/\.csv$/.test(name) ? '\uFEFF' : '', content], { type: 'application/octet-stream' }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return Promise.resolve({ ok: true });
}

function fileOpen({ filters = [] } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.hidden = true;
    input.accept = filters.flatMap((f) => f.extensions).map((x) => '.' + x).join(',');
    const done = (r) => { input.remove(); resolve(r); };
    input.onchange = async () => {
      try { done({ ok: true, content: await input.files[0].text() }); } catch (e) { done({ ok: false, error: e.message }); }
    };
    input.addEventListener('cancel', () => done({ ok: false }));
    document.body.append(input); input.click();
  });
}

// Browsers can't write a PDF directly, but every print window offers "Save as PDF".
function exportPDF({ name, html }) {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe'), title = document.title;
    frame.title = 'Report'; frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    frame.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    frame.onload = () => {
      document.title = name.replace(/\.pdf$/, ''); // browsers suggest this as the file name
      try { frame.contentWindow.focus(); frame.contentWindow.print(); resolve({ ok: true }); } catch { resolve({ ok: false }); }
      document.title = title;
      setTimeout(() => { URL.revokeObjectURL(frame.src); frame.remove(); }, 60000);
    };
    document.body.append(frame);
  });
}

const canNotify = () => 'Notification' in window && Notification.permission === 'granted';
// Resolves to whether it was shown. Only asks for permission with { ask: true }, after a click.
async function notify({ title, body, ask }) {
  if (ask && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  if (!canNotify()) return false;
  try { new Notification(title, { body, icon: 'icon.png' }); return true; } catch { return false; } // phones refuse these
}

window.twelve = {
  web: true,
  voice: Recognition ? makeVoice() : undefined,
  quotes: { random: async () => QUOTES[Math.floor(Math.random() * QUOTES.length)] },
  openExternal: (url) => { if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener'); },
  fileSave, fileOpen, exportPDF, notify, canNotify,
  setTitleBar: ({ background }) => document.querySelector('meta[name="theme-color"]').setAttribute('content', background)
};

/* ---------------- One tab at a time ----------------
   Each tab keeps its own copy of the goals in memory, so an old tab could save over newer changes.
   The Windows app allows one window for the same reason. */
function startApp() {
  for (const src of ['firebase-config.js', 'vendor/firebase-auth.js', 'app.min.js']) {
    const s = document.createElement('script');
    s.src = src; s.async = false; // keeps them in order
    s.onerror = () => message('Twelve couldn’t load', 'Check your connection, then try again.', 'Try again', () => location.reload());
    document.body.append(s);
  }
  // Ask the browser not to clear goals when space runs low. Firefox would show a question, so it isn't asked there.
  if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {});
}
function message(title, text, label, action) {
  const box = document.createElement('div');
  box.className = 'web-message';
  const h = document.createElement('h1'), p = document.createElement('p'), b = document.createElement('button');
  h.textContent = title; p.textContent = text; b.textContent = label; b.className = 'btn btn-primary lg'; b.onclick = action;
  box.append(h, p, b);
  document.getElementById('root').replaceChildren(box);
  b.focus();
}
function hold(options) {
  return new Promise((resolve) => {
    navigator.locks.request('twelve-tab', options, (lock) => {
      resolve(!!lock);
      if (lock) return new Promise(() => {}); // kept until this tab closes
    }).catch(() => location.reload()); // another tab took over: stop everything here and show the message
  });
}
(async () => {
  if (!navigator.locks) return startApp();
  for (let i = 0; i < 5; i++) { // after a refresh the old page can hold on for a moment
    if (await hold({ ifAvailable: true })) return startApp();
    await new Promise((r) => setTimeout(r, 200));
  }
  message('Twelve is open in another tab', 'It runs in one tab at a time, so your changes don’t overwrite each other.', 'Use it here', async () => {
    await hold({ steal: true });
    document.getElementById('root').replaceChildren();
    startApp();
  });
})();
