// Test-only preload: a fixed calendar date, a fake cloud, and stand-ins for native dialogs.
const { ipcRenderer } = require('electron');

// Clock: shifted to noon on 15 June 2026 and still ticking, so results don't depend on today's date.
const offset = Number(process.argv.find((a) => a.startsWith('--clock-offset=')).split('=')[1]);
const RealDate = Date;
window.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
  static now() { return RealDate.now() + offset; }
};

window.__cloud = {
  list: (path) => ipcRenderer.invoke('cloud:list', path),
  set: (path, data, merge) => ipcRenderer.invoke('cloud:set', path, data, merge),
  isOffline: () => ipcRenderer.invoke('cloud:offline'),
  onChange: (cb) => { const h = (_e, path) => cb(path); ipcRenderer.on('cloud:changed', h); return () => ipcRenderer.removeListener('cloud:changed', h); }
};

// Fake proof-check server. __verify.reply decides the answer; __verify.sent records requests.
window.__verify = { sent: [], reply: async () => ({ verdict: 'related', confidence: 0.9, reason: 'Looks right.', model: 'fake' }) };
const realFetch = window.fetch.bind(window);
window.fetch = async (url, o) => {
  if (url !== 'https://verify.test/verify') return realFetch(url, o);
  window.__verify.sent.push({ auth: o.headers.Authorization, ...JSON.parse(o.body) });
  const r = await Promise.race([window.__verify.reply(window.__verify.sent.length), new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('aborted'))))]);
  return new Response(JSON.stringify(r), { status: r.error ? 429 : 200 });
};

window.twelve = {
  quotes: { random: async () => ({ text: 'Test quote', author: 'Nobody', source: 'test' }) },
  voice: { onStatus: () => () => {}, onPartial: () => () => {}, listen: async () => ({ ok: false }), cancel() {} },
  openSpeechSettings() {}, openExternal() {}, notify() {}, setTitleBar() {},
  fileSave: (o) => ipcRenderer.invoke('file:save', o),
  fileOpen: () => ipcRenderer.invoke('file:open'),
  exportPDF: (o) => ipcRenderer.invoke('file:save', { name: o.name, content: o.html })
};

if (!localStorage.getItem('twelve.prefs')) localStorage.setItem('twelve.prefs', JSON.stringify({ celebrate: false, reduceMotion: true }));
