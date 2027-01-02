// `npm run test:web`: builds the website against test/fake-firebase.js and uses it in Microsoft Edge.
// Each `device()` is a separate browser profile; they share one pretend cloud. No real account is touched.
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn, execFileSync } = require('child_process');

const EDGE = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((p) => path.join(p || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(fs.existsSync);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twelve-web-')), site = path.join(tmp, 'site'), shots = path.join(tmp, 'shots'), downloads = path.join(tmp, 'downloads');
[shots, downloads].forEach((d) => fs.mkdirSync(d));
execFileSync(process.execPath, [path.join(__dirname, 'build.js'), '--fake', '--out', site], { stdio: 'inherit' });
fs.writeFileSync(path.join(site, 'firebase-config.js'), "window.TWELVE_FIREBASE_CONFIG = { apiKey: 'test', projectId: 'test' };\nwindow.TWELVE_VERIFY_URL = '';\n");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, got) => { ok ? passed++ : failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}`); if (!ok && got !== undefined) console.log('        got:', JSON.stringify(got)); };

/* ---- the site, with the hosting headers from firebase.json, and the pretend cloud ---- */
const headers = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8')).hosting[0].headers[0].headers.map((h) => [h.key, h.value]));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const cloud = new Map(), listeners = new Set();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/cloud/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(':\n\n'); listeners.add(res); req.on('close', () => listeners.delete(res)); return; }
  if (url.pathname === '/cloud/list') { const p = url.searchParams.get('path') + '/'; res.end(JSON.stringify([...cloud].filter(([k]) => k.startsWith(p)).map(([k, data]) => ({ id: k.slice(p.length), data })))); return; }
  if (url.pathname === '/cloud/set') { let b = ''; for await (const c of req) b += c; const { path: p, data } = JSON.parse(b); cloud.set(p, data); listeners.forEach((l) => l.write(`data: ${p.split('/').slice(0, -1).join('/')}\n\n`)); res.end('{}'); return; }
  const file = path.join(site, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], ...headers }); res.end(fs.readFileSync(file));
});
const stubs = `
  if (window === top) {
    const events = new EventSource('/cloud/events'), subs = new Set(); events.onmessage = (e) => subs.forEach((f) => f(e.data));
    window.__cloud = { list: async (p) => (await fetch('/cloud/list?path=' + encodeURIComponent(p))).json(), set: async (path, data) => { await fetch('/cloud/set', { method: 'POST', body: JSON.stringify({ path, data }) }); }, isOffline: async () => false, onChange: (f) => { subs.add(f); return () => subs.delete(f); } };
    window.webkitSpeechRecognition = window.SpeechRecognition = class { start() { setTimeout(() => this.onstart(), 20); setTimeout(() => { if (this.off) return; const say = window.__say || {}; if (say.error) this.onerror({ error: say.error }); else if (say.text) this.onresult({ results: [[{ transcript: say.text }]] }); this.onend(); }, 250); } stop() {} abort() { this.off = true; this.onerror({ error: 'aborted' }); this.onend(); } };
  }
  window.print = () => { top.__printed = { title: top.document.title, text: document.body.innerText }; };
  window.$ = undefined;`;

/* ---- Edge, over its debugging protocol ---- */
let send, browser;
const handlers = new Set(), errors = [];
async function launch() {
  browser = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'edge')}`, '--no-first-run', '--mute-audio', 'about:blank']);
  const ws = new WebSocket(await new Promise((r) => browser.stderr.on('data', (d) => { const m = /ws:\/\/\S+/.exec(d); if (m) r(m[0]); })));
  await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w[1](new Error(d.error.message)) : w[0](d.result); } else handlers.forEach((h) => h(d)); };
  send = (method, params = {}, sessionId) => new Promise((...w) => { waiting.set(++id, w); ws.send(JSON.stringify({ id, method, params, sessionId })); });
}
async function device({ context, width = 1280, height = 800, touch = false, prefs } = {}) {
  context ||= (await send('Target.createBrowserContext')).browserContextId;
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: context });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => send(method, params, sessionId), origin = `http://localhost:${server.address().port}`;
  handlers.add((e) => {
    if (e.sessionId !== sessionId) return;
    if (e.method === 'Runtime.exceptionThrown') errors.push(e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') errors.push(`${e.params.entry.text} ${e.params.entry.url || ''}`);
    if (e.method === 'Page.fileChooserOpened') s('DOM.setFileInputFiles', { files: [d.pick], backendNodeId: e.params.backendNodeId });
  });
  const d = {
    context, pick: null,
    async js(code) { const r = await s('Runtime.evaluate', { expression: `(async()=>{const $=(s,e=document)=>e.querySelector(s),$$=(s,e=document)=>[...e.querySelectorAll(s)];${code}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
    async until(expr, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (await d.js(`return !!(${expr})`).catch(() => false)) return; throw new Error(`timed out waiting for ${expr}; page says: ${(await d.js('return document.body.innerText')).slice(0, 300)}`); },
    // A real click at the element's position, so anything covering it is noticed.
    async click(sel) { await d.until(`$(${JSON.stringify(sel)})`); await d.js(`$(${JSON.stringify(sel)}).scrollIntoView({block:'center'})`); await wait(250); const [x, y] = await d.js(`const r=$(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]`); if (!await d.js(`const e=$(${JSON.stringify(sel)}), h=document.elementFromPoint(${x},${y}); return !!h&&(e.contains(h)||h.contains(e))`)) throw new Error(`${sel} is covered or off the screen`); for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await wait(250); },
    async type(sel, text) { await d.click(sel); await s('Input.insertText', { text }); await wait(80); },
    text: (sel = 'body') => d.js(`return $(${JSON.stringify(sel)})?.innerText ?? ''`),
    toast: () => d.js(`return $$('.toast').pop()?.innerText.trim()`),
    shot: async (name) => { await wait(350); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await s('Page.captureScreenshot')).data, 'base64')); },
    open: async () => { await s('Page.navigate', { url: origin }); await wait(300); },
    nav: (view) => d.click(`[data-action=nav][data-view=${view}]`),
    addGoal: async (title) => { await d.click('[data-action=quick-add]'); await d.type('#qa-title', title); await d.click('#qa-add'); await d.until(`!$('#modal-host.open')`); await wait(350); },
    settle: () => d.until(`$('.page-head, .hero, .shell')`),
    close: () => send('Target.closeTarget', { targetId })
  };
  for (const m of ['Page', 'Runtime', 'Log', 'DOM']) await s(m + '.enable');
  await s('Page.addScriptToEvaluateOnNewDocument', { source: stubs + (prefs ? `;if(window===top&&!localStorage.getItem('twelve.prefs'))localStorage.setItem('twelve.prefs',${JSON.stringify(JSON.stringify(prefs))})` : '') });
  await s('Page.setInterceptFileChooserDialog', { enabled: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: context });
  await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await s('Emulation.setTouchEmulationEnabled', { enabled: true });
  await d.open();
  return d;
}
const downloaded = async (re) => { for (let i = 0; i < 60; i++) { const f = fs.readdirSync(downloads).find((n) => re.test(n)); if (f) return path.join(downloads, f); await wait(100); } throw new Error('no download ' + re); };
const cloudTitles = () => [...cloud].filter(([k, v]) => k.includes('/goals/') && !v.deleted).map(([, v]) => v.title).sort().join();

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await launch();

  console.log('\nOn a computer');
  const a = await device(); await a.settle(); await wait(500);
  check('the app opens, with sync on from the start', await a.js(`return JSON.parse(localStorage.getItem('twelve.prefs')||'{}').cloudSync !== false`));
  await a.addGoal('First web goal'); await a.addGoal('Second, with "quotes"'); await wait(500);
  check('goals reach the account', cloudTitles() === 'First web goal,Second, with "quotes"', cloudTitles()); await a.shot('computer');
  await a.nav('goals'); await a.click('.goal-row [data-action=toggle]'); await a.click('#proof-submit'); await a.until(`!$('#proof-submit')`); await wait(500);
  check('completing a goal', [...cloud.values()].filter((v) => v.done).length === 1); check('...and a message', !!await a.toast(), await a.toast());
  await a.open(); await a.settle(); await a.nav('goals'); check('still there after a refresh', /First web goal/.test(await a.text()) && await a.js(`return $$('.goal-row').length`) === 2);

  console.log('\nSettings');
  await a.nav('settings'); await wait(300); const set = await a.text();
  check('no Windows-only controls or wording', !/Windows settings|Check for updates|Desktop app only|desktop app only|this computer/.test(set), set.match(/.*(Windows settings|Check for updates|esktop app only|this computer).*/)?.[0]);
  check('sync says it is on', /Synced|Up to date/i.test(await a.text('#sync-status')), await a.text('#sync-status')); await a.shot('settings');
  await a.click('[data-action=export-csv]'); const csv = fs.readFileSync(await downloaded(/goals\.csv$/), 'utf8'); check('CSV downloads', /First web goal/.test(csv) && /"Second, with ""quotes"""/.test(csv) && csv.startsWith('\uFEFFTitle'), csv);
  await a.click('[data-action=backup]'); const backup = await downloaded(/backup.*\.json$/); check('backup downloads', JSON.parse(fs.readFileSync(backup, 'utf8')).goals.length === 2);
  await a.click('[data-action=export-pdf]'); await a.until('window.__printed'); const pr = await a.js('return window.__printed'); check('the report opens for printing, with a file name', /in review/.test(pr.text) && /^twelve-\d+-report$/.test(pr.title), pr);
  const permit = (setting) => send('Browser.setPermission', { permission: { name: 'notifications' }, setting, browserContextId: a.context });
  await permit('granted'); await a.click('[data-action=test-notify]'); await wait(200); check('notifications allowed: sends one', /Sent a test/.test(await a.toast()), await a.toast());
  await permit('denied'); await a.click('[data-action=test-notify]'); await wait(200); check('notifications refused: says so', /isn’t allowing/.test(await a.toast()), await a.toast());
  await a.js(`window.__say={text:'run a marathon in March'}`); await a.click('#voice-test-btn'); await a.until(`/marathon/i.test($('#voice-out').innerText)`); await wait(300); check('voice: hears a goal and its month', /March/.test(await a.text('#voice-out')), await a.text('#voice-out'));
  await a.js(`window.__say={error:'not-allowed'}`); await a.click('#voice-test-btn'); await wait(600); check('voice: blocked microphone is explained', /Allow it for this site/.test(await a.text('#voice-out')), await a.text('#voice-out'));

  console.log('\nA second tab');
  const a2 = await device({ context: a.context }); await a2.until(`$('.web-message')`); check('is told Twelve is already open', /open in another tab/.test(await a2.text())); await a2.shot('second-tab');
  await a2.click('.web-message button'); await a2.settle(); check('"Use it here" opens it', true); await a.until(`$('.web-message')`); check('...and the first tab stops', /open in another tab/.test(await a.text()) && await a.js(`return !$('.shell')`));
  await a.close();

  console.log('\nRestoring a backup');
  await a2.addGoal('Added after the backup'); await a2.nav('settings'); a2.pick = backup; await a2.click('[data-action=restore]'); await a2.click('.modal [data-r="1"]'); await a2.until(`/restored/i.test($('#toasts').innerText)`); await wait(800);
  check('brings back the two goals, in the account too', cloudTitles() === 'First web goal,Second, with "quotes"', cloudTitles());

  console.log('\nOn a phone');
  const p = await device({ width: 390, height: 780, touch: true }); await p.settle(); await wait(900);
  check('another device has the goals', /2/.test(await p.text('.glance')) && await p.js(`return $$('.goal-row').length`) >= 1, await p.text('.glance')); await p.shot('phone-overview');
  for (const view of ['overview', 'goals', 'planner', 'habits', 'insights', 'archive', 'settings']) { await p.nav(view); await wait(350); const o = await p.js(`const c=$('.content'); return [c.scrollWidth-c.clientWidth, document.documentElement.scrollWidth-innerWidth]`); check(`${view} fits the width`, o[0] <= 1 && o[1] <= 1, o); await p.shot('phone-' + view); }
  await p.addGoal('From the phone'); await wait(500); check('a goal added on the phone reaches the account', /From the phone/.test(cloudTitles()));
  await a2.nav('goals'); await a2.until(`/From the phone/.test(document.body.innerText)`); check('...and the computer', true);
  await p.nav('goals'); check('delete buttons show without a mouse', await p.js(`const e=$('.g-del'); return !e || getComputedStyle(e).opacity==='1'`));
  await p.click('.goal-row .g-title'); await wait(400); check('the goal window fits', await p.js(`const r=$('.modal').getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight+1`)); await p.shot('phone-goal'); await p.click('.modal [data-action=close-modal]');
  await p.nav('planner'); await p.click('.content [data-action=open-month]'); await wait(500); check('the month panel fits', await p.js(`const r=$('.sheet').getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth+1`)); await p.shot('phone-month'); await p.click('.sheet [data-action=close-sheet]'); await wait(450);
  await p.click('[data-action=quick-add]'); await p.shot('phone-new-goal'); check('fields are big enough that iPhones don’t zoom', await p.js(`return parseFloat(getComputedStyle($('#qa-title')).fontSize)>=16`)); await p.js(`document.querySelector('.modal [data-action=close-modal]')?.click()`); await wait(400);
  await p.click('.account-btn'); await wait(300); check('the account menu is on the screen', await p.js(`const r=$('.menu').getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight`)); await p.shot('phone-menu');
  check('...in front of the page', await p.js(`return $$('.menu .menu-item').every(e=>{const r=e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})`));
  check('no errors in the browser console', !errors.length, errors);
}
main().catch((e) => { failed++; console.log(' FAIL  ran to the end\n       ', e.message, '\n        errors:', errors); }).finally(async () => {
  console.log(`${passed} passed, ${failed} failed\nScreenshots: ${shots}`);
  try { await send('Browser.close'); } catch { browser?.kill(); }
  server.closeAllConnections(); server.close(); process.exit(failed ? 1 : 0);
});
