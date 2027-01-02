const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path'), fs = require('fs');

const OUT = process.argv.find((a) => /twelve-test-/.test(a) && fs.existsSync(path.join(a, 'index.html')));
const SETTLE = process.argv.includes('--fast') ? 5000 : 65000; // how long a restore must survive
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // keep covered windows painting
app.setPath('userData', path.join(OUT, 'userdata'));
app.on('window-all-closed', () => {});
const OFFSET = new Date(2026, 5, 15, 12).getTime() - Date.now(); // the app sees 15 June 2026
const now = () => Date.now() + OFFSET;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- results ---- */
let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || detail === undefined ? '' : `\n        got: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}

/* ---- fake cloud ---- */
const cloud = { docs: new Map(), offline: false, queue: [] };
const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
const deepMerge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = isMap(b[k]) && isMap(o[k]) ? deepMerge(o[k], b[k]) : b[k]; return o; };
const applySet = (p, data, merge) => {
  cloud.docs.set(p, merge && cloud.docs.has(p) ? deepMerge(cloud.docs.get(p), data) : data);
  const coll = p.slice(0, p.lastIndexOf('/'));
  BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send('cloud:changed', coll); });
};
const setOffline = (v) => { cloud.offline = v; if (!v) cloud.queue.splice(0).forEach((run) => run()); };
const cloudDocs = (kind) => [...cloud.docs].filter(([p]) => p.startsWith(`users/test-uid/${kind}/`)).map(([, d]) => d);
const cloudReset = () => { cloud.docs.clear(); cloud.offline = false; cloud.queue = []; };
ipcMain.handle('cloud:list', (_e, coll) => [...cloud.docs].filter(([p]) => p.startsWith(coll + '/')).map(([p, data]) => ({ id: p.slice(coll.length + 1), data })));
ipcMain.handle('cloud:offline', () => cloud.offline);
ipcMain.handle('cloud:set', (_e, p, data, merge) => (cloud.offline
  ? new Promise((res) => cloud.queue.push(() => { applySet(p, data, merge); res(); }))
  : applySet(p, data, merge)));

/* ---- fake file dialogs ---- */
const files = { saved: [], open: null };
ipcMain.handle('file:save', (_e, o) => { files.saved.push(o); return { ok: true, path: o.name }; });
ipcMain.handle('file:open', () => (files.open ? { ok: true, content: files.open } : { ok: false }));

/* ---- a "device": one window with its own storage ---- */
const pageErrors = [];
// `date` starts this window on another day; windows with the same name share their storage.
async function device(name, date) {
  const offset = date ? date.getTime() - Date.now() : OFFSET;
  const win = new BrowserWindow({
    // Off-screen, so the windows don't get in the way (or get closed) while the tests run.
    width: 1280, height: 860, x: -6000, y: 0, show: false, skipTaskbar: true, closable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false, nodeIntegration: false, sandbox: false, partition: name, backgroundThrottling: false, additionalArguments: [`--clock-offset=${offset}`] }
  });
  win.showInactive();
  win.webContents.on('console-message', (e) => { if (e.level === 'error' && !/restore write failed/.test(e.message)) pageErrors.push(`${name}: ${e.message}`); });
  await win.loadFile(path.join(OUT, 'index.html'));
  const d = {
    win,
    js: (code) => win.webContents.executeJavaScript(`(async()=>{const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];${code}})()`),
    async until(expr, ms = 6000) {
      for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (await d.js(`return !!(${expr})`)) return;
      throw new Error(`${name}: timed out waiting for ${expr}; page state: ${JSON.stringify(await d.js(`const raf=await Promise.race([new Promise(r=>requestAnimationFrame(()=>r('running'))),new Promise(r=>setTimeout(()=>r('stalled'),500))]); return {frames:raf, visibility:document.visibilityState, modal:$('#modal-host').className, status:$('#qa-status')?.innerText, title:$('#qa-title')?.value, goals:$$('.goal-row .g-title').map(e=>e.textContent)}`))}`);
    },
    async click(sel) { await d.until(`$(${JSON.stringify(sel)}) && !$(${JSON.stringify(sel)}).disabled`); await d.js(`$(${JSON.stringify(sel)}).click()`); await wait(120); },
    async type(sel, text) { await d.js(`const el=$(${JSON.stringify(sel)}); el.value=${JSON.stringify(text)}; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));`); await wait(60); },
    // Real mouse and keyboard input, rather than events made up by the page.
    async cdp(method, params) { const g = win.webContents.debugger; if (!g.isAttached()) { g.attach(); await g.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); } return g.sendCommand(method, params); },
    async mouse(x, y) { for (const type of ['mousePressed', 'mouseReleased']) await d.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await wait(400); },
    async key(key, modifiers = 0) { const code = { Escape: 27, Enter: 13 }[key] || key.toUpperCase().charCodeAt(0), text = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined; for (const type of ['keyDown', 'keyUp']) await d.cdp('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code, modifiers, ...(type === 'keyDown' && text ? { text } : {}) }); await wait(400); },
    async keys(list) { for (const key of list) { const special = { Tab: 9, Delete: 46, Backspace: 8, ArrowDown: 40, ArrowUp: 38 }[key]; for (const type of ['keyDown', 'keyUp']) await d.cdp('Input.dispatchKeyEvent', { type, key, code: special ? key : 'Digit' + key, windowsVirtualKeyCode: special || key.charCodeAt(0), ...(type === 'keyDown' && !special ? { text: key } : {}) }); await wait(40); } await wait(150); },
    // Clicks the day, the first part of a dd-mm-yyyy date field.
    async clickDay(sel) { await d.until(`$('${sel}')`); await wait(300); await d.until(`(()=>{const e=$('${sel}'),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+12,r.top+r.height/2))})()`); /* on a busy PC the window can still be opening */ const [x, y] = await d.js(`const e=$('${sel}'), r=e.getBoundingClientRect(); return [r.left+parseFloat(getComputedStyle(e).paddingLeft)+6, r.top+r.height/2]`); await d.mouse(x, y); },
    text: (sel) => d.js(`return $(${JSON.stringify(sel)})?.innerText ?? null`),
    async nav(view) { await d.js(`document.querySelector('.modal [data-action=close-modal], .modal [data-r="0"]')?.click()`); await wait(300); await d.click(`[data-action=nav][data-view=${view}]`); await wait(200); },
    rows: (store) => d.js(`const db=await new Promise(r=>{const q=indexedDB.open('twelve',2);q.onsuccess=()=>r(q.result);}); const o=await new Promise(r=>{const q=db.transaction('${store}').objectStore('${store}').getAll();q.onsuccess=()=>r(q.result);}); db.close(); return o.map(x=>({...x,blob:x.blob?x.blob.size:undefined}));`),
    titles: async (store = 'goals') => (await d.rows(store)).map((r) => r.title).sort(),
    async put(store, rec) { await d.js(`const db=await new Promise(r=>{const q=indexedDB.open('twelve',2);q.onsuccess=()=>r(q.result);}); await new Promise(r=>{const t=db.transaction('${store}','readwrite');t.objectStore('${store}').put(${JSON.stringify(rec)});t.oncomplete=r;}); db.close();`); },
    async reload() { await win.loadFile(path.join(OUT, 'index.html')); await d.until(`$('.page-head')`); await wait(400); },
    async shot(file) { await wait(400); try { fs.writeFileSync(path.join(SHOTS, `${file}.png`), (await win.webContents.capturePage()).toPNG()); } catch (ex) { console.log(`      (no screenshot ${file}: ${ex.message})`); } },
    async addGoal(title, deadline) {
      await d.click('[data-action=quick-add]'); await d.type('#qa-title', title);
      if (deadline) await d.type('#qa-deadline', deadline);
      await d.click('#qa-add'); await d.until(`!$('#modal-host.open')`); await wait(300);
    },
    clickGoal: (title, sel) => d.js(`const r=$$('.goal-row').find(r=>$('.g-title',r).textContent.startsWith(${JSON.stringify(title)})); (${JSON.stringify(sel || '')} ? $(${JSON.stringify(sel || 'x')},r) : r).click()`).then(() => wait(250)),
    async deleteGoal(title) { await d.clickGoal(title, '[data-action=delete]'); await d.click('.modal [data-r="1"]'); await wait(350); },
    async complete(title, withProof) {
      await d.clickGoal(title, '[data-action=toggle]'); await d.until(`$('#proof-submit')`);
      if (withProof) await d.js(`const c=document.createElement('canvas');c.width=c.height=20; const b=await new Promise(r=>c.toBlob(r,'image/png')); const dt=new DataTransfer(); dt.items.add(new File([b],'p.png',{type:'image/png'})); $('#drop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true}));`);
      await d.click('#proof-submit'); await d.until(`!$('#proof-submit')`); await wait(400);
    },
    prefs: async (o) => { await d.js(`localStorage.setItem('twelve.prefs', JSON.stringify({...JSON.parse(localStorage.getItem('twelve.prefs')), ...${JSON.stringify(o)}}))`); await d.reload(); },
    async undo(title) { await d.clickGoal(title, '[data-action=toggle]'); await d.click('.modal [data-r="1"]'); await wait(450); },
    async backup() { files.saved = []; await d.nav('settings'); await d.click('[data-action=backup]'); await wait(500); return files.saved[0].content; },
    async restore(content) { files.open = content; await d.nav('settings'); await d.click('[data-action=restore]'); await d.click('.modal [data-r="1"]'); await wait(1200); },
    async syncOn() { await d.nav('settings'); await d.click('#sync-toggle'); await d.until(`$('#sync-status')?.textContent==='Synced'`); }
  };
  await d.until(`$('.page-head')`);
  if (name !== 'Check') { await d.js(`localStorage.setItem('twelve.prefs', JSON.stringify({...JSON.parse(localStorage.getItem('twelve.prefs')), aiConsent: {'test@example.com': false}}))`); await d.reload(); }
  return d;
}
const T = now();
const goalRec = (id, title, extra = {}) => ({ id, email: 'test@example.com', year: 2026, month: 5, title, done: false, createdAt: T, updatedAt: T, category: '', deadline: null, ...extra });
const has = (list, x) => list.includes(x);

/* ====================================================================== */
async function restoreWithSync() {
  console.log('\n1. Restore with cloud sync on');
  cloudReset();
  const a = await device('A'); await a.syncOn();
  const b = await device('B'); await b.syncOn();

  await a.nav('goals');
  await a.addGoal('Kept goal'); await a.addGoal('Deleted goal');
  await a.complete('Kept goal', true);
  await a.nav('habits');
  for (const h of ['Deleted habit', 'Kept habit']) { await a.click('[data-action=new-habit]'); await a.type('#h-title', h); await a.click('#h-save'); await wait(400); }
  await a.nav('overview'); await a.click('[data-action=open-month][data-m="5"]');
  await a.click('.sheet [data-action=open-reflection]'); await a.type('#r-a1', 'Original reflection'); await a.click('#r-save'); await wait(400);
  await a.click('.sheet [data-action=close-sheet]'); await wait(400);
  const backup = await a.backup();

  await a.nav('goals'); await a.deleteGoal('Deleted goal'); await a.addGoal('Created after backup');
  await a.nav('habits');
  await a.js(`$$('.habit-card').find(c=>c.textContent.includes('Deleted habit')).querySelector('[data-action=del-habit]').click()`); await a.click('.modal [data-r="1"]'); await wait(400);
  await a.nav('overview'); await a.click('[data-action=open-month][data-m="5"]');
  await a.click('.sheet [data-action=open-reflection]'); await a.type('#r-a1', 'Edited after backup'); await a.click('#r-save'); await wait(400);
  await a.click('.sheet [data-action=close-sheet]'); await wait(800);
  check('setup: the deletion reached device B', !has(await b.titles(), 'Deleted goal'), await b.titles());

  // the cloud's deletion record may come from a device whose clock runs ahead
  for (const [p, d] of cloud.docs) if (d.deleted) cloud.docs.set(p, { ...d, updatedAt: d.updatedAt + 3600000 });

  await a.restore(backup);
  console.log(`      waiting ${SETTLE / 1000}s after the restore...`);
  await wait(SETTLE);
  const verify = async (label, d, isSource) => {
    const g = await d.rows('goals'), titles = g.map((x) => x.title);
    check(`${label}: deleted goal is back`, has(titles, 'Deleted goal'), titles);
    check(`${label}: goal created after the backup stays removed`, !has(titles, 'Created after backup'), titles);
    const kept = g.find((x) => x.title === 'Kept goal');
    check(`${label}: completed goal is still completed`, !!kept && kept.done && kept.proofCount === 1, kept);
    check(`${label}: deleted habit is back`, has(await d.titles('habits'), 'Deleted habit'), await d.titles('habits'));
    const r = await d.rows('reflections');
    check(`${label}: reflection is the backed-up one`, r.length === 1 && r[0].a1 === 'Original reflection', r);
    if (isSource) { const p = await d.rows('proofs'); check(`${label}: proof file is intact`, p.length === 1 && p[0].blob > 0 && p[0].goalId === (kept || {}).id, p); }
  };
  await verify('device A', a, true);
  await verify('device B', b);
  await a.click('[data-action=sync-now]'); await wait(1500);
  await verify('after Sync now', a, true);
  await a.reload(); await wait(1500);
  await verify('after restart', a, true);
  const c = await device('C'); await c.syncOn(); await wait(800);
  await verify('new device C', c);

  // merge:true also kept old keys inside a habit's log
  await a.nav('habits');
  const tick = () => a.js(`$$('.habit-card').find(c=>c.textContent.includes('Kept habit')).querySelector('[data-action=habit-check]').click()`);
  await tick(); await wait(500); await tick(); await wait(600);
  const log = (cloudDocs('habits').find((h) => h.title === 'Kept habit') || {}).log;
  check('un-ticking a habit reaches the cloud', log && !Object.keys(log).length, log);
  [a, b, c].forEach((d) => d.win.destroy());
}

async function restoreEdgeCases() {
  console.log('\n1b. Restore when things go wrong');
  cloudReset();
  const a = await device('E');
  await a.nav('goals'); await a.addGoal('Goal one'); await a.addGoal('Goal two');
  const backup = await a.backup();

  const broken = JSON.parse(backup); delete broken.goals[1].id;
  await a.restore(JSON.stringify(broken));
  check('sync off: a damaged backup leaves existing data alone', (await a.titles()).join() === 'Goal one,Goal two', await a.titles());
  await a.syncOn(); await a.restore(JSON.stringify(broken));
  check('a damaged backup leaves existing data alone', (await a.titles()).join() === 'Goal one,Goal two', await a.titles());
  check('...and does not delete anything from the cloud', cloudDocs('goals').filter((d) => !d.deleted).length === 2, cloudDocs('goals'));

  await a.nav('goals'); await a.deleteGoal('Goal two'); await a.addGoal('Goal three'); await wait(400);
  setOffline(true);
  await a.restore(backup);
  check('restored while offline: data is right locally', (await a.titles()).join() === 'Goal one,Goal two', await a.titles());
  await a.reload();
  setOffline(false); await a.js(`window.dispatchEvent(new Event('online'))`); await wait(3000);
  check('...and still right after reconnecting', (await a.titles()).join() === 'Goal one,Goal two', await a.titles());
  check('...in the cloud too', cloudDocs('goals').filter((d) => !d.deleted).map((d) => d.title).sort().join() === 'Goal one,Goal two', cloudDocs('goals'));

  const noSync = JSON.parse(backup); noSync.prefs.cloudSync = false;
  await a.restore(JSON.stringify(noSync)); await a.reload(); await a.nav('settings');
  check('restoring a backup made with sync off keeps sync on', await a.js(`return $('#sync-toggle').checked`));
  a.win.destroy();
}

async function stalledFrames() {
  console.log('\nNew goal form when the screen stalls');
  const d = await device('Stall');
  // Hold animation frames back, as a busy computer would, then let them run after the form closes.
  await d.js(`window.__q=new Map(); let id=0; window.__raf=window.requestAnimationFrame; window.requestAnimationFrame=(cb)=>{window.__q.set(++id,cb);return id;}; window.cancelAnimationFrame=(i)=>window.__q.delete(i);`);
  await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'Added during a stall');
  await d.js(`$('#qa-add').click()`); await wait(60);
  await d.js(`for(let i=0;i<4;i++){const c=[...window.__q.values()];window.__q.clear();c.forEach(f=>f(performance.now()));}`); await wait(600);
  check('the goal is added once', (await d.titles()).join() === 'Added during a stall', await d.titles());
  check('the form closes', await d.js(`return !$('#modal-host').classList.contains('open') && !$('#qa-title')`));
  d.win.destroy();
}

async function deadlineBanner() {
  console.log('\n3. Overview deadline banners (today is 15 June)');
  const d = await device('Banner');
  for (const [t, day] of [['Late goal', 14], ['Today goal', 15], ['Soon goal', 17], ['Far goal', 25]]) await d.addGoal(t, `2026-06-${day}`);
  const over = await d.text('.reminder.over'), soon = await d.text('.reminder:not(.over)');
  check('overdue banner lists only the overdue goal', !!over && /Late goal/.test(over) && !/Today|Soon|Far/.test(over), over);
  check('upcoming banner lists today and in 2 days, not overdue or far ones', !!soon && /Today goal/.test(soon) && /Soon goal/.test(soon) && !/Late|Far/.test(soon), soon);
  await d.js(`$('.main')?.scrollTo(0,0)`); await d.shot('3-banners');
  await d.nav('goals'); await d.deleteGoal('Late goal'); await d.nav('overview');
  check('no overdue banner when nothing is overdue', await d.text('.reminder.over') === null);
  d.win.destroy();
}

async function habitEditor() {
  console.log('\n4 & 5. Habit form');
  const d = await device('Habits');
  const state = () => d.js(`return { type: $('#h-sched .on')?.dataset.type ?? null, visible: !$('#h-days').classList.contains('hidden'), days: $$('.hday.on').map(b=>+b.dataset.d) }`);
  const err = () => d.js(`return $('#h-err').classList.contains('show')`);
  await d.nav('habits'); await d.click('[data-action=new-habit]');
  await d.type('#h-title', 'Custom habit'); await d.click('[data-type=custom]');
  await d.js(`$$('.hday.on').forEach(b=>b.click())`); await d.click('#h-save');
  check('no days: error is shown', await err());
  await d.click('.hday[data-d="0"]');
  check('picking a day clears the error', !(await err()));
  await d.click('.hday[data-d="3"]'); await d.shot('4-habit-form');
  const align = await d.js(`return $$('.hday, .seg-btn').every(b=>getComputedStyle(b).textAlign==='center')`);
  check('8. day letters are centred', align);
  await d.click('#h-save'); await wait(400);
  await d.click('[data-action=edit-habit]');
  let s = await state();
  check('editing Sun + Wed preselects Custom with those days', s.type === 'custom' && s.visible && s.days.join() === '0,3', s);
  await d.js(`$$('.hday.on').forEach(b=>b.click())`); await d.click('#h-save');
  check('editing down to no days is refused', await err() && (await d.rows('habits'))[0].schedule.days.length === 2);
  await d.click('[data-type=weekdays]');
  check('choosing another Repeat option clears the error', !(await err()));
  await d.click('#h-save'); await wait(400); await d.click('[data-action=edit-habit]');
  s = await state(); check('editing Weekdays preselects Weekdays', s.type === 'weekdays' && !s.visible, s);
  await d.click('[data-type=daily]'); await d.click('#h-save'); await wait(400); await d.click('[data-action=edit-habit]');
  s = await state(); check('editing Every day preselects Every day', s.type === 'daily' && !s.visible, s);
  await d.nav('habits');
  const gap = await d.js(`return $('.habit-grid').getBoundingClientRect().top - $('.habit-today').getBoundingClientRect().bottom`);
  check('8. gap between Today and the habit cards', gap >= 12, gap); await d.shot('8-habits-page');
  d.win.destroy();
}

async function reflections() {
  console.log('\n6. Empty reflection');
  const d = await device('Reflect');
  await d.click('[data-action=open-month][data-m="5"]'); await d.click('.sheet [data-action=open-reflection]');
  const disabled = () => d.js(`return $('#r-save').disabled`);
  check('Save is disabled while everything is blank', await disabled());
  await d.type('#r-a2', '   '); check('spaces count as blank', await disabled());
  await d.type('#r-a2', 'Something'); check('Save is enabled once there is text', !(await disabled()));
  await d.click('#r-save'); await wait(300);
  check('a filled-in reflection is saved', (await d.rows('reflections')).length === 1);
  await d.click('.sheet [data-action=open-reflection]'); await d.type('#r-a2', '');
  check('an existing reflection can still be cleared', !(await disabled()));
  await d.click('#r-save'); await wait(200);
  check('...and the message says so', /cleared/.test(await d.text('#toasts')), await d.text('#toasts'));
  d.win.destroy();
}

async function proofWording() {
  console.log('\n2. Wording for goals with and without proof');
  const d = await device('Wording');
  await d.nav('goals'); await d.addGoal('Without'); await d.addGoal('Attached'); await d.addGoal('Open one');
  await d.complete('Without', false);
  check('toast does not say proven', !/proven/i.test(await d.text('#toasts')), await d.text('#toasts'));
  const meta = (t) => d.js(`return $$('.goal-row').find(r=>$('.g-title',r).textContent.startsWith('${t}')).querySelector('.g-meta').innerText`);
  check('no proof: "Completed <date>"', /^\s*Completed .*2026\s*$/.test(await meta('Without')), await meta('Without'));
  // With no proof anywhere, nothing on any screen should claim otherwise.
  const bad = /\bprove[nd]?\b|awaiting proof|need proof|0 proofs/i;
  const lines = async () => (await d.js(`return document.body.innerText`)).split('\n').filter((l) => bad.test(l));
  for (const v of ['overview', 'goals', 'planner', 'insights', 'archive', 'settings']) { await d.nav(v); await wait(200); const l = await lines(); check(`${v}: no "proven" without proof`, !l.length, l); }
  await d.nav('overview'); await d.click('[data-action=open-month][data-m="5"]'); await wait(300);
  let l = await lines(); check('month panel: no "proven" without proof', !l.length, l);
  await d.click('.sheet [data-action=close-sheet]'); await wait(400);
  await d.nav('archive'); await d.click('[data-action=open-yearbook]'); await wait(300);
  l = await lines(); check('yearbook: no "proven" without proof', !l.length, l);
  const top = await d.js(`return $$('.yb-card').find(c=>c.innerText.includes('Top category')).innerText`);
  check('8. yearbook: completed but uncategorized', /Uncategorized/.test(top) && !/No (proven|completed)/.test(top), top); await d.shot('8-yearbook');
  await d.nav('goals'); await d.clickGoal('Without');
  check('goal window pill says Completed', (await d.text('.detail-title .pill')).trim() === 'Completed', await d.text('.detail-title .pill'));
  await d.click('[data-action=detail-undo]');
  check('undo dialog: no mention of proof', !/proof/i.test(await d.text('.modal')), await d.text('.modal'));
  await d.click('.modal [data-r="0"]'); await wait(350);
  await d.clickGoal('Without', '[data-action=delete]');
  check('delete dialog: no mention of proof', !/proof/i.test(await d.text('.modal')), await d.text('.modal'));
  await d.click('.modal [data-r="0"]'); await wait(350);

  await d.complete('Attached', true);
  check('with proof: "Proven <date> · 1 proof"', /Proven .*2026[\s\S]*1 proof/.test(await meta('Attached')), await meta('Attached'));
  await d.clickGoal('Attached', '[data-action=toggle]');
  check('undo dialog mentions the proof when there is some', /proof/i.test(await d.text('.modal')), await d.text('.modal'));
  await d.click('.modal [data-r="0"]'); await wait(350); await d.shot('2-goals');
  await d.nav('settings'); files.saved = []; await d.click('[data-action=export-csv]'); await wait(300); await d.click('[data-action=export-pdf]'); await wait(300);
  const [csv, pdf] = files.saved.map((f) => f.content);
  check('CSV: Completed without proof, Proven with', /^Without,.*,Completed,/m.test(csv) && /^Attached,.*,Proven,/m.test(csv), csv);
  check('PDF: heading says completed', /Goals completed \(2\)/.test(pdf) && !/proven/i.test(pdf), (pdf.match(/<h2>.*?<\/h2>/) || [])[0]);
  d.win.destroy();
}

async function proofCheck() {
  console.log('\nProof check');
  const d = await device('Check');
  await d.nav('goals');
  const goal = async (t) => (await d.rows('goals')).find((g) => g.title === t);
  const proofs = async (t) => { const g = await goal(t); return (await d.rows('proofs')).filter((p) => p.goalId === g.id); };
  const attach = (type = 'image/png', big) => d.js(`const c=document.createElement('canvas');c.width=${big ? 3000 : 40};c.height=${big ? 1500 : 40};c.getContext('2d').fillRect(0,0,20,20); const b=await new Promise(r=>c.toBlob(r,'image/png')); const dt=new DataTransfer(); dt.items.add(new File([{'application/pdf':'%PDF-1.4','video/mp4':'\\0\\0\\0\\x18ftypmp42'}['${type}']||b],'p',{type:'${type}'})); $('#drop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true}));`);
  const open = async (t) => { await d.addGoal(t); await d.clickGoal(t, '[data-action=toggle]'); await d.until(`$('#proof-submit')`); };
  const reply = (js) => d.js(`window.__verify.reply = ${js}; window.__verify.sent.length = 0;`);
  const sent = () => d.js('return window.__verify.sent');
  const closed = () => d.until(`!$('#modal-host.open')`);
  const meta = (t) => d.js(`return $$('.goal-row').find(r=>$('.g-title',r).textContent.startsWith('${t}')).querySelector('.g-meta').innerText.replace(/\\s+/g,' ')`);

  await open('No image'); await d.click('#proof-submit'); await closed();
  check('no image: completes with no question and nothing sent', (await goal('No image')).done && !(await sent()).length);

  await open('Declined'); await attach(); await d.click('#proof-submit');
  check('first image: asks before sending anything', await d.js(`return !$('#v-consent').hidden`) && !(await sent()).length && !(await goal('Declined')).done); await d.shot('ai-1-consent');
  await d.click('#v-no'); await closed(); let g = await goal('Declined');
  check('declined: proof saved, not verified, nothing sent', g.done && g.proofCount === 1 && g.checks[0].status === 'declined' && !(await sent()).length, g);
  check('...and shown as Not verified', /1 proof · Not verified/.test(await meta('Declined')), await meta('Declined'));
  await open('Declined two'); await attach(); await d.click('#proof-submit'); await closed();
  check('declined: not asked again', (await goal('Declined two')).done && !(await sent()).length);
  await d.nav('settings'); await d.click('#ai-toggle'); await d.nav('goals');

  await open('Match'); await attach('image/png', true); await d.type('#proof-note', 'ran it'); await d.click('#proof-submit'); await closed(); g = await goal('Match');
  check('related: completed and verified, with details stored', g.done && g.checks[0].status === 'verified' && g.checks[0].confidence === 0.9 && g.checks[0].model === 'fake' && g.checks[0].proofId === (await proofs('Match'))[0].id, g);
  check('...and shown as Verified', /1 proof · Verified/.test(await meta('Match')), await meta('Match'));
  const [req] = await sent(); const size = await d.js(`const i=new Image(); i.src='data:image/jpeg;base64,'+window.__verify.sent[0].image.data; await i.decode(); return [i.width,i.height]`);
  check('image is shrunk; goal details and sign-in are sent', size.join() === '1024,512' && req.title === 'Match' && req.note === 'ran it' && req.auth === 'Bearer test-token', [size, req.title, req.auth]);

  await reply(`async (n) => n === 1 ? { verdict:'unrelated', confidence:.95, reason:'This is a picture of a cat.' } : { verdict:'related', confidence:.9, reason:'ok', model:'fake' }`);
  await open('Wrong image'); await attach(); await d.click('#proof-submit'); await d.until(`$('#v-notes div')`);
  check('unrelated: not completed, reason shown', !(await goal('Wrong image')).done && /picture of a cat/.test(await d.text('#v-notes'))); await d.shot('ai-2-unrelated');
  check('unrelated: offers completing without proof', /Complete without proof/.test(await d.text('#proof-submit')), await d.text('#proof-submit'));
  await attach(); await d.click('#proof-submit'); await closed();
  check('a second, matching image completes it; the wrong one is not kept', (await goal('Wrong image')).proofCount === 1 && (await proofs('Wrong image')).length === 1 && (await sent()).length === 2, await goal('Wrong image'));

  await reply(`async () => ({ verdict:'unrelated', confidence:.95, reason:'No.' })`);
  await open('Gave up'); await attach(); await d.click('#proof-submit'); await d.until(`$('#v-notes div')`); await d.click('#proof-submit'); await closed(); g = await goal('Gave up');
  check('complete without it: no proof counted, saved or shown', g.done && g.proofCount === 0 && !(await proofs('Gave up')).length && /^\s*Completed [^·]*$/.test(await meta('Gave up')), [g, await meta('Gave up')]);

  await reply(`async () => ({ verdict:'unsure', confidence:.3, reason:'Too dark to tell.' })`);
  await open('Unsure'); await attach(); await d.click('#proof-submit'); await closed();
  check('unsure: completed, Not verified', (await goal('Unsure')).done && /Not verified/.test(await meta('Unsure')), await meta('Unsure'));

  await reply(`async () => { throw new Error('offline'); }`);
  await open('Offline'); await attach(); await d.click('#proof-submit'); await closed(); g = await goal('Offline');
  check('offline: completed with proof, Not verified', g.done && g.proofCount === 1 && g.checks[0].status === 'unavailable', g);
  await reply(`async () => ({ error:'limit', message:'You’ve used today’s 10 proof checks.' })`);
  await open('Limit'); await attach(); await d.click('#proof-submit'); await closed(); g = await goal('Limit');
  check('daily limit: completed with proof, and says why', g.done && g.proofCount === 1 && /10 proof checks/.test(g.checks[0].reason), g);

  await reply(`() => new Promise(() => {})`);
  await open('Skip'); await attach(); await d.click('#proof-submit'); await wait(300);
  check('while checking, the user can skip', /Skip check/.test(await d.text('#proof-cancel')), await d.text('#proof-cancel'));
  await d.click('#proof-cancel'); await closed(); check('skipped: completed, Not verified', (await goal('Skip')).done && /Not verified/.test(await meta('Skip')));
  await open('Escaped'); await attach(); await d.click('#proof-submit'); await wait(200);
  await d.key('Escape'); await d.click('#discard-yes'); await wait(600);
  check('closing the window mid-check does not complete the goal', !(await goal('Escaped')).done);

  await reply(`() => new Promise(r => { window.__finish = () => r({ verdict:'related', confidence:.9, reason:'ok' }); })`);
  await open('Asked mid-check'); await attach(); await d.click('#proof-submit'); await d.until('window.__finish'); await d.key('Escape'); await d.js('window.__finish()'); await wait(500);
  check('a check finishing behind "Discard changes?" does not complete the goal', !(await goal('Asked mid-check')).done && await d.js(`return !!$('#discard-yes')`));
  await d.click('#discard-yes'); await wait(500); check('...nor after discarding', !(await goal('Asked mid-check')).done);

  await reply(`async () => ({ verdict:'related', confidence:.9, reason:'ok' })`);
  for (const type of ['application/pdf', 'video/mp4']) { await open(type); await attach(type); await d.click('#proof-submit'); await closed(); g = await goal(type); check(`${type}: attached, not sent, Not verified`, g.proofCount === 1 && g.checks[0].status === 'skipped' && !(await sent()).length, g); }

  await d.clickGoal('Offline'); await d.click('[data-action=detail-recheck]'); await d.until(`!$('[data-action=detail-recheck]')`, 15000); await wait(300); g = await goal('Offline');
  check('Check proof later: verified, still one proof', g.checks.length === 1 && g.checks[0].status === 'verified' && g.proofCount === 1 && (await proofs('Offline')).length === 1, g);
  check('...and the button goes away', await d.js(`return !$('[data-action=detail-recheck]')`)); await d.shot('ai-3-verified');
  await d.click('.modal [data-action=close-modal]'); await wait(350);
  await reply(`async () => ({ verdict:'unrelated', confidence:.9, reason:'This is a cat.' })`);
  await d.clickGoal('Limit'); await d.click('[data-action=detail-recheck]'); await d.until(`!$('[data-action=detail-recheck]')`, 15000); await wait(300); g = await goal('Limit');
  check('Check proof later, unrelated: no longer counts as proof, goal stays complete', g.done && g.proofCount === 0 && !g.checks.length && !(await proofs('Limit')).length && /This is a cat/.test(await d.text('#toasts')), g);
  await d.click('.modal [data-action=close-modal]'); await wait(350);

  const backup = await d.backup(); await d.nav('goals'); await d.deleteGoal('Match'); await d.restore(backup); g = await goal('Match');
  check('backup and restore keep the result', g && g.checks[0].status === 'verified', g);
  await d.nav('settings'); check('restore keeps this device’s choice', await d.js(`return $('#ai-toggle').checked`)); await d.syncOn(); await wait(400);
  check('the result syncs', (cloudDocs('goals').find((x) => x.title === 'Match') || {}).checks?.[0].status === 'verified');
  await d.nav('goals'); await d.clickGoal('Match', '[data-action=toggle]'); await d.click('.modal [data-r="1"]'); await wait(500); g = await goal('Match');
  check('undo clears the result', !g.done && !g.checks.length && !(await proofs('Match')).length, g);
  d.win.destroy();
}

async function longText() {
  console.log('\n7 & 8. Long names and layout');
  const d = await device('Long');
  const url = 'https://example.com/' + 'averyveryverylongpathwithoutanyspaces'.repeat(3); // 131 of max 140 characters
  // Every visible element inside `box` must stay within its left/right edges.
  const spill = (box) => d.js(`const b=$('${box}'), r=b.getBoundingClientRect(); return $$('*',b).filter(e=>{const x=e.getBoundingClientRect(); if(!x.width||e.closest('svg')||e.tagName==='OPTION')return false; for(let p=e.parentElement;p&&p!==b;p=p.parentElement) if(getComputedStyle(p).overflowX!=='visible'&&!p.matches('.sheet-body,.detail-body,.modal'))return false; return x.right>r.right+1||x.left<r.left-1;}).map(e=>e.className||e.tagName).slice(0,5)`);
  await d.nav('goals'); await d.click('[data-action=quick-add]');
  const pads = await d.js(`return $$('.chip.cat').map(c=>parseFloat(getComputedStyle(c).paddingLeft))`);
  check('8. category chips have side padding', pads.every((p) => p >= 8), pads); await wait(700); await d.shot('8-new-goal');
  await d.type('#qa-title', url); await d.click('#qa-add'); await wait(300);
  let s = await spill('.toast'); check('toast', !s.length, s); await d.shot('7-toast');
  await d.click('[data-action=open-month][data-m="5"]'); await wait(500);
  s = await spill('.sheet'); check('month panel', !s.length, s);
  check('month panel: Complete button is in view', await d.js(`const b=$('.sheet .goal-row .g-actions .btn').getBoundingClientRect(), r=$('.sheet').getBoundingClientRect(); return b.right<=r.right && b.width>40`)); await d.shot('7-month-panel');
  await d.click('.sheet [data-action=close-sheet]'); await wait(400);
  await d.clickGoal('https'); s = await spill('.modal'); check('goal window', !s.length, s); await d.shot('7-goal-window');
  await d.click('.modal [data-action=close-modal]'); await wait(350);
  await d.clickGoal('https', '[data-action=toggle]'); s = await spill('.modal'); check('complete dialog', !s.length, s); await d.shot('7-complete-dialog');
  await d.click('#proof-cancel'); await wait(350);
  await d.clickGoal('https', '[data-action=delete]'); s = await spill('.modal'); check('delete dialog', !s.length, s); await d.shot('7-delete-dialog');
  await d.click('.modal [data-r="0"]'); await wait(350);
  await d.addGoal('Second goal'); await d.clickGoal('Second goal');
  s = await spill('.modal'); check('goal window with a long name in the prerequisite list', !s.length, s);
  await d.click('.modal [data-action=close-modal]'); await wait(350);
  await d.complete('https', false);
  for (const v of ['overview', 'planner', 'insights', 'archive']) { await d.nav(v); const o = await d.js(`return $$('.card,.mcard,.goal-row,.tl-goal').filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)`); check(`${v} page`, !o.length, o); }
  await d.shot('7-archive');
  await d.click('[data-action=open-yearbook]'); s = await spill('.modal'); check('yearbook', !s.length, s);
  d.win.destroy();
}

async function unsavedInput() {
  console.log('\nUnsaved input: Discard changes?');
  const d = await device('Unsaved');
  const open = () => d.js(`return $('#modal-host').classList.contains('open')`);
  const asking = () => d.js(`return !!$('#discard-host')`);
  const low = await d.js('return innerHeight') - 25; // just above the bottom edge, whatever the screen size
  const outside = () => d.mouse(300, low), escape = () => d.key('Escape');
  const cancel = () => d.click('#modal-host .btn-ghost');
  const ways = { 'outside click': outside, Escape: escape, Cancel: cancel };
  await d.nav('goals'); await d.addGoal('A goal');
  await d.nav('habits'); await d.click('[data-action=new-habit]'); await d.type('#h-title', 'A habit'); await d.click('#h-save'); await wait(400);

  const note = `const e=$('#proof-note'); return e && e.value`;
  const forms = {
    'Monthly reflection': { view: 'overview', open: async () => { if (!(await d.js(`return $('#sheet-host').classList.contains('open')`))) await d.click('[data-action=open-month][data-m="5"]'); await d.click('.sheet [data-action=open-reflection]'); }, change: () => d.type('#r-a1', 'My words'), read: `return $('#r-a1')?.value`, want: 'My words' },
    'Complete goal (note)': { view: 'goals', open: () => d.clickGoal('A goal', '[data-action=toggle]'), change: () => d.type('#proof-note', 'My note'), read: note, want: 'My note' },
    'Complete goal (file)': { view: 'goals', open: () => d.clickGoal('A goal', '[data-action=toggle]'), change: async () => { await d.js(`const c=document.createElement('canvas');c.width=c.height=20;const b=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([b],'p.png',{type:'image/png'}));$('#drop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true}));`); await d.until(`$('.pending .thumb')`); }, read: `return $$('.pending .thumb').length`, want: 1 },
    'New goal (name)': { view: 'goals', open: () => d.click('[data-action=quick-add]'), change: () => d.type('#qa-title', 'Half typed'), read: `return $('#qa-title')?.value`, want: 'Half typed' },
    'New goal (deadline only)': { view: 'goals', open: () => d.click('[data-action=quick-add]'), change: () => d.type('#qa-deadline', '2026-06-20'), read: `return $('#qa-deadline')?.value`, want: '2026-06-20' },
    'New habit': { view: 'habits', open: () => d.click('[data-action=new-habit]'), change: () => d.type('#h-title', 'Half typed'), read: `return $('#h-title')?.value`, want: 'Half typed' },
    'Edit habit (days only)': { view: 'habits', open: () => d.click('[data-action=edit-habit]'), change: async () => { await d.click('[data-type=custom]'); await d.click('.hday[data-d="0"]'); }, read: `return $$('.hday.on').length`, want: 1 }
  };
  for (const [name, f] of Object.entries(forms)) {
    await d.nav(f.view); const bad = [];
    for (const [way, dismiss] of Object.entries(ways)) {
      await f.open(); await d.until(`$('#modal-host.open')`); await wait(300);
      await dismiss(); if (await asking() || await open()) bad.push(`${way}: did not close straight away when unchanged`);
      if (await asking()) await d.click('#discard-yes');
      await wait(300); await f.open(); await d.until(`$('#modal-host.open')`); await wait(300);
      await f.change(); await dismiss();
      if (!(await asking())) { bad.push(`${way}: closed without asking`); await d.js(`$('#modal-host.open .btn-ghost')?.click()`); await wait(400); continue; }
      if (await d.js('return document.activeElement.id') !== 'discard-no') bad.push(`${way}: Keep editing is not the default`);
      if (name === 'Monthly reflection' && way === 'Escape') await d.shot('1-discard');
      await d.key('Enter');
      const kept = await d.js(f.read); if (await asking() || !(await open()) || kept !== f.want) bad.push(`${way}: Keep editing lost something (${kept})`);
      await dismiss(); await d.click('#discard-yes'); await wait(400);
      if (await open()) bad.push(`${way}: Discard did not close it`);
    }
    check(name, !bad.length, bad);
  }
  check('nothing was saved by any of that', (await d.titles()).join() === 'A goal' && !(await d.rows('goals'))[0].done && !(await d.rows('reflections')).length && (await d.titles('habits')).join() === 'A habit');

  await d.nav('goals'); await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'Half typed');
  await d.key('Escape'); await d.key('Escape'); check('Escape on the question means Keep editing', !(await asking()) && await open());
  await d.key('Escape'); await outside(); check('...so does clicking outside it', !(await asking()) && await open());
  await d.key(',', 2); check('Ctrl+, also asks first', await asking()); await d.click('#discard-yes'); await wait(300);
  check('...then opens Settings', await d.js(`return !!$('#sync-toggle')`) && !(await open()));
  await d.nav('goals'); await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'Saved goal'); await d.click('#qa-add'); await wait(400);
  check('saving does not ask', !(await asking()) && !(await open()) && has(await d.titles(), 'Saved goal'));
  d.win.destroy();
}

async function deadlineRules() {
  console.log('\nDeadlines stay within the goal\'s month (today is 15 June)');
  const d = await device('Rules');
  const status = () => d.js(`return $$('#qa-status, #qa-deadline-err').filter(e=>e.offsetParent).map(e=>e.innerText.trim()).join(' ').trim()`);
  const err = () => d.js(`const e=$('#g-deadline-err'); return e && e.classList.contains('show') ? e.innerText.trim() : ''`);
  const goal = async (t) => (await d.rows('goals')).find((g) => g.title === t);
  const day = (y, m, dd) => new Date(y, m, dd, 23, 59, 59, 999).getTime();
  const row = (t) => d.js(`return $$('.goal-row').find(r=>$('.g-title',r).textContent.startsWith('${t}')).innerText.replace(/\\s+/g,' ')`);
  await d.nav('goals');

  await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'July goal'); await d.click('#qa-months [data-m="6"]');
  check('the picker is limited to the month', (await d.js(`const e=$('#qa-deadline'); return e.min+' '+e.max`)) === '2026-07-01 2026-07-31');
  await d.type('#qa-deadline', '2026-06-14'); check('too early: says why', /must be in July 2026/i.test(await status()), await status()); await d.shot('2-new-goal');
  await d.click('#qa-add'); await wait(400); check('too early: not saved', !(await goal('July goal')));
  if (await d.js(`return !$('#qa-title')`)) { await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'July goal'); }
  await d.click('#qa-months [data-m="5"]'); check('changing to the matching month clears the message', !(await status()), await status());
  await d.click('#qa-months [data-m="6"]'); check('changing the month away rechecks', /must be in July 2026/i.test(await status()), await status());
  await d.click('#qa-ny'); check('changing the year rechecks', /must be in July 2027/i.test(await status()), await status()); await d.click('#qa-py');
  await d.type('#qa-deadline', '2026-09-15'); await d.click('#qa-add'); await wait(400); check('too late: not saved', !(await goal('July goal')));
  await d.type('#qa-deadline', '2026-07-31'); await d.click('#qa-add'); await wait(500);
  check('last day of the month is accepted', (await goal('July goal') || {}).deadline === day(2026, 6, 31), await goal('July goal'));
  await d.addGoal('June goal', '2026-06-01'); check('a past day in the current month is accepted', (await goal('June goal') || {}).deadline === day(2026, 5, 1));

  await d.clickGoal('June goal'); await d.type('#g-deadline', '2026-09-15'); await wait(300);
  check('goal window: refused, and says so', /Not saved.*June 2026/.test(await err()) && (await goal('June goal')).deadline === day(2026, 5, 1), [await err(), await goal('June goal')]); await d.shot('2-goal-window');
  await d.type('#g-deadline', '2026-06-20'); await wait(300); check('goal window: a valid date saves and clears the message', !(await err()) && (await goal('June goal')).deadline === day(2026, 5, 20));
  await d.type('#g-deadline', ''); await wait(300); check('goal window: it can be cleared', (await goal('June goal')).deadline === null);
  await d.click('.modal [data-action=close-modal]'); await wait(400);

  // Goals saved by 2.6.4 and earlier
  const old = [goalRec('o1', 'Locked early', { month: 6, deadline: day(2026, 5, 14) }), goalRec('o2', 'Open late', { deadline: day(2026, 8, 15) }), goalRec('o3', 'Open early', { deadline: day(2026, 4, 2) })];
  for (const g of old) await d.put('goals', g);
  await d.reload(); await d.nav('goals');
  const l = await row('Locked early'); check('existing: a locked goal is flagged, not overdue', /outside July/.test(l) && /Unlocks/.test(l) && !/Overdue/i.test(l), l);
  const o = await row('Open late'); check('existing: a deadline after the month is flagged', /outside June/.test(o) && !/Due in/.test(o), o);
  const e = await row('Open early'); check('existing: a deadline before the month is flagged', /outside June/.test(e) && !/Overdue/i.test(e), e); await d.shot('2-flagged');
  check('existing: nothing was changed', JSON.stringify((await d.rows('goals')).filter((g) => /^o\d/.test(g.id)).map((g) => [g.id, g.deadline, g.updatedAt])) === JSON.stringify(old.map((g) => [g.id, g.deadline, g.updatedAt])));
  await d.nav('overview'); const page = await d.js(`return $$('.reminder').map(r=>r.innerText).join('|')`);
  check('overview: pointed out, not called overdue or coming up', /outside their goal/.test(page) && !/passed|coming up/.test(page), page); await d.shot('2-overview');
  const backup = await d.backup(); await d.restore(backup); check('backup and restore keep them as they are', (await goal('Open late')).deadline === day(2026, 8, 15));
  await d.nav('goals'); await d.clickGoal('Locked early'); check('goal window says how to fix it', /must be in July 2026/.test(await err()), await err());
  await d.type('#g-deadline', '2026-07-10'); await wait(300); await d.click('.modal [data-action=close-modal]'); await wait(400);
  check('fixing it removes the flag', !/outside/.test(await row('Locked early')) && !(await err()), await row('Locked early'));
  d.win.destroy();
}

async function brokenFiles() {
  console.log('\nBroken files are not accepted as proof');
  const d = await device('Files');
  const dir = path.join(OUT, 'files'); fs.mkdirSync(dir);
  const from = (js) => d.js(js).then((b64) => Buffer.from(b64, 'base64'));
  const b64 = `const enc=async(b)=>{const a=new Uint8Array(await b.arrayBuffer());let t='';a.forEach(x=>t+=String.fromCharCode(x));return btoa(t)};`;
  const canvas = `const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle='#48f';x.fillRect(0,0,64,64);`;
  const png = await from(`${b64}${canvas}return enc(await new Promise(r=>c.toBlob(r,'image/png')))`);
  const jpg = await from(`${b64}${canvas}return enc(await new Promise(r=>c.toBlob(r,'image/jpeg')))`);
  const webm = await from(`${b64}${canvas}const rec=new MediaRecorder(c.captureStream(30),{mimeType:'video/webm'}),parts=[];rec.ondataavailable=e=>parts.push(e.data);const end=new Promise(r=>rec.onstop=r);rec.start();for(let i=0;i<12;i++){x.fillRect(i,0,9,9);x.fillStyle='#'+i.toString(16).repeat(3);await new Promise(r=>setTimeout(r,40));}rec.stop();await end;return enc(new Blob(parts))`);
  const pdf = (await d.win.webContents.printToPDF({}));
  const text = Buffer.from('just some text, not a picture at all');
  const bad = { 'empty.png': Buffer.alloc(0), 'text.png': text, 'text.jpg': text, 'cut.png': png.subarray(0, 20), 'empty.pdf': Buffer.alloc(0), 'text.pdf': text, 'empty.mp4': Buffer.alloc(0), 'text.mp4': text, 'picture.mp4': png };
  const good = { 'real.png': png, 'real.jpg': jpg, 'jpeg-named.png': jpg, 'real.pdf': pdf, 'real.webm': webm, 'drawing.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>') };
  for (const [n, b] of Object.entries({ ...bad, ...good })) fs.writeFileSync(path.join(dir, n), b);
  const mime = { png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', svg: 'image/svg+xml' };
  const transfer = (names) => `const dt=new DataTransfer();for(const [n,t,b] of ${JSON.stringify(names.map((n) => [n, mime[n.split('.')[1]], ({ ...bad, ...good })[n].toString('base64')]))})dt.items.add(new File([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],n,{type:t}));`;
  const ways = {
    browse: async (names) => { const { root } = await d.cdp('DOM.getDocument'); const { nodeId } = await d.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-in' }); await d.cdp('DOM.setFileInputFiles', { nodeId, files: names.map((n) => path.join(dir, n)) }); },
    paste: (names) => d.js(`${transfer(names)}document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));`),
    drop: (names) => d.js(`${transfer(names)}$('#drop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true}));`)
  };
  const attached = () => d.js(`return $$('.pending .thumb').map(t=>t.title)`);
  const settle = async () => { await wait(150); await d.until(`!$('#proof-submit').disabled`); };
  const empty = () => d.js(`for(let i=0;i<20&&$('.pending .rm');i++)$('.pending .rm').click(); $('#toasts').innerHTML='';`);
  await d.nav('goals'); await d.addGoal('Goal'); await d.clickGoal('Goal', '[data-action=toggle]'); await d.until(`$('#proof-submit')`);
  for (const [way, attach] of Object.entries(ways)) {
    const let_in = [], silent = [];
    for (const n of Object.keys(bad)) { await empty(); await attach([n]); await settle(); if ((await attached()).length) let_in.push(n); if (!(await d.text('#toasts')).includes(n)) silent.push(n); if (way === 'browse' && n === 'text.png') await d.shot('3-rejected'); }
    check(`${way}: every broken file is refused`, !let_in.length, let_in);
    check(`${way}: and each one is named in a message`, !silent.length, silent);
    await empty(); await attach(Object.keys(good)); await settle();
    check(`${way}: good images, PDF and video are accepted`, (await attached()).join() === Object.keys(good).join(), [await attached(), await d.text('#toasts')]);
  }
  await empty(); await ways.drop(['real.png', 'empty.png', 'text.pdf']); await settle();
  check('a mixed batch keeps only the good file', (await attached()).join() === 'real.png', await attached());
  await d.shot('3-mixed'); await empty(); await ways.drop(['empty.png']); await settle();
  check('only a broken file: button says "Complete without proof"', /Complete without proof/.test(await d.text('#proof-submit')), await d.text('#proof-submit'));
  await d.click('#proof-submit'); await wait(500);
  const g = (await d.rows('goals'))[0]; check('...and proof stays optional: completed, with none counted', g.done && g.proofCount === 0 && !(await d.rows('proofs')).length, g);
  await d.addGoal('Two'); await d.clickGoal('Two', '[data-action=toggle]'); await ways.drop(['real.png', 'real.pdf', 'real.webm']); await settle(); await d.click('#proof-submit'); await wait(600);
  check('good files are saved', (await d.rows('proofs')).length === 3 && (await d.rows('goals')).find((x) => x.title === 'Two').proofCount === 3);
  d.win.destroy();
}

async function shortcuts() {
  console.log('\nKeyboard shortcuts');
  const d = await device('Keys');
  const keys = () => d.js(`return JSON.parse(localStorage.getItem('twelve.prefs')).shortcuts || {newGoal:'n',voice:'v',settings:','}`);
  const label = (k) => d.js(`return $('[data-action=rebind][data-key=${k}]').innerText.trim()`);
  const rebind = async (k, key) => { await d.click(`[data-action=rebind][data-key=${k}]`); await d.key(key); };
  const side = () => d.js(`const b=$('.sb-new'); return [b.querySelector('kbd')?.textContent ?? null, b.title, $('[data-action=voice-add]').title].join('|')`);
  const voiceText = () => d.js(`return $$('.set-head p').find(p=>/Add goals by speaking/.test(p.textContent)).textContent`);
  await d.nav('settings');
  await rebind('newGoal', 'v'); const ask = await d.text('#modal-host .modal');
  check('a used key: says who uses it, offers Replace and Cancel', /V is used by Add by voice/.test(ask) && /Replace/.test(ask) && /Cancel/.test(ask), ask); await d.shot('4-conflict');
  await d.js(`$('.modal [data-r="0"]')?.click()`); await wait(400);
  check('Cancel changes nothing', (await keys()).newGoal === 'n' && (await keys()).voice === 'v', await keys());
  if ((await keys()).newGoal !== 'v') { await rebind('newGoal', 'v'); await d.js(`$('.modal [data-r="1"]')?.click()`); await wait(400); }
  check('Replace moves the key', (await keys()).newGoal === 'v' && (await keys()).voice === '', await keys());
  check('the other one says "Not set"', (await label('voice')) === 'Not set', await label('voice')); await d.shot('4-not-set');
  check('5. sidebar shows the new key, and none for voice', (await side()) === 'V|New goal (V)|Add by voice', await side());
  check('5. Voice input text has no key while unset', !/Press/.test(await voiceText()), await voiceText());
  await rebind('voice', 'b'); check('5. Voice input text follows the shortcut', /Press B anywhere/.test(await voiceText()), await voiceText());
  await rebind('newGoal', 'g'); check('a free key needs no question', (await keys()).newGoal === 'g' && await d.js(`return !$('#modal-host.open')`));
  await d.click('[data-action=rebind][data-key=newGoal]'); await d.click('[data-action=rebind][data-key=voice]'); await d.key('q');
  check('starting on a second row drops the first', (await keys()).newGoal === 'g' && (await keys()).voice === 'q', await keys());
  await rebind('settings', 'g'); check('Ctrl+G does not clash with G', (await keys()).newGoal === 'g' && (await keys()).settings === 'g', await keys());
  await d.click('[data-action=account-menu]'); check('5. account menu shows the Settings key', /Ctrl G/.test(await d.text('.menu')), await d.text('.menu')); await d.click('[data-action=account-menu]');
  await d.nav('goals'); await d.key('n'); check('the old key does nothing', await d.js(`return !$('#qa-title')`));
  await d.key('g'); check('the new key opens New goal', await d.js(`return !!$('#qa-title')`)); await d.key('Escape');
  await d.reload(); check('5. still right after a restart', (await side()) === 'G|New goal (G)|Add by voice (Q)', await side());
  await d.nav('settings'); await d.click('[data-action=reset-shortcuts]'); check('reset restores the defaults everywhere', (await side()) === 'N|New goal (N)|Add by voice (V)', await side());
  d.win.destroy();
}

async function longPrerequisite() {
  console.log('\nLong prerequisite names and links');
  const d = await device('Prereq');
  await d.nav('goals'); const long = 'W'.repeat(140);
  await d.addGoal(long); await d.addGoal('Main goal'); await d.clickGoal('Main goal');
  await d.js(`const s=$('#dep-add'); s.value=[...s.options].find(o=>o.text.startsWith('WW')).value; s.dispatchEvent(new Event('change',{bubbles:true}));`); await wait(400);
  await d.type('#link-input', 'https://example.com/' + 'a'.repeat(200)); await d.js(`$('#link-form').requestSubmit()`); await wait(400);
  const m = await d.js(`const b=$('.detail-body'), box=b.getBoundingClientRect(); const inside=(s)=>{const r=$(s).getBoundingClientRect(); return r.width>10&&r.left>=box.left&&r.right<=box.right;}; return { scroll: b.scrollWidth-b.clientWidth, dep: inside('[data-dep-rm]'), link: inside('[data-link-rm]') }`);
  check('no sideways scrolling', m.scroll <= 0, m); check('the remove buttons are in view', m.dep && m.link, m); await d.shot('6-prerequisite');
  await d.click('[data-dep-rm]'); await wait(300); check('the remove button works', !(await d.rows('goals')).find((g) => g.title === 'Main goal').deps.length);
  d.win.destroy();
}

async function deadlineTyping() {
  console.log('\nTyping a deadline in the goal window, one key at a time (today is 15 June)');
  const d = await device('Typing');
  const goal = async (t) => (await d.rows('goals')).find((g) => g.title === t);
  const day = (y, m, dd) => new Date(y, m, dd, 23, 59, 59, 999).getTime();
  const shown = () => d.js(`const e=$('#g-deadline-err'); return e && e.classList.contains('show') ? e.innerText.trim() : ''`);
  const close = async () => { await d.click('.modal [data-action=close-modal]'); await wait(450); };
  const N = (t) => [...t];
  let n = 0;
  const fresh = async (deadline = '2026-06-30') => { const t = `Goal ${++n}`; await d.addGoal(t, deadline); await d.clickGoal(t); return t; };
  await d.nav('goals');

  let t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('15'));
  check('nothing is saved while typing', (await goal(t)).deadline === day(2026, 5, 30), new Date((await goal(t)).deadline).toString());
  await d.keys(N('032027')); await d.keys(['Tab', 'Tab']);
  const inv = await goal(t), msg = await shown();
  check('invalid final date: the saved deadline stays', inv.deadline === day(2026, 5, 30), new Date(inv.deadline).toString());
  check('...and it says so', /Not saved.*June 2026/.test(msg), msg); await d.shot('typing-invalid');
  await close(); check('...and still after closing', (await goal(t)).deadline === day(2026, 5, 30), new Date((await goal(t)).deadline).toString());

  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('20062026')); await d.keys(['Tab', 'Tab']);
  check('valid date, then leaving the field: saved', (await goal(t)).deadline === day(2026, 5, 20)); await close();
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('21062026')); await d.key('Enter');
  check('valid date, then Enter: saved', (await goal(t)).deadline === day(2026, 5, 21)); await close();
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('22062026')); await d.key('Escape'); await wait(300);
  check('valid date, then Escape straight away: saved', (await goal(t)).deadline === day(2026, 5, 22) && await d.js(`return !$('#modal-host.open')`), await goal(t));
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('23062026')); await d.mouse(300, await d.js('return innerHeight') - 25);
  check('valid date, then clicking outside: saved', (await goal(t)).deadline === day(2026, 5, 23));
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(N('15032027')); await d.key('Escape'); await wait(300);
  check('invalid date, then Escape straight away: not saved, and says so', (await goal(t)).deadline === day(2026, 5, 30) && /not saved/i.test(await d.text('#toasts')), [new Date((await goal(t)).deadline).toString(), await d.text('#toasts')]);
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(['Delete', 'Tab', 'Delete', 'Tab', 'Delete']); await d.keys(['Tab', 'Tab']);
  check('clearing every part: deadline removed', (await goal(t)).deadline === null, await goal(t)); await close();
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(['Delete', 'Tab', 'Delete', 'Tab', 'Delete']); await d.key('Escape'); await wait(300);
  check('clearing, then Escape straight away: deadline removed', (await goal(t)).deadline === null, await goal(t));
  t = await fresh(); await d.clickDay('#g-deadline'); await d.keys(['Delete']); await d.keys(['Tab', 'Tab', 'Tab', 'Tab']);
  check('a date with a part missing: not saved, not cleared, and says so', (await goal(t)).deadline === day(2026, 5, 30) && /Not saved/.test(await shown()), [await goal(t), await shown()]); await close();
  t = await fresh(''); await d.clickDay('#g-deadline'); await d.keys(N('24062026')); await d.key('Escape'); await wait(300);
  check('first deadline typed on a goal without one: saved', (await goal(t)).deadline === day(2026, 5, 24), await goal(t));
  t = await fresh(); await d.type('#g-deadline', '2026-06-25'); await wait(300); // a change with no keys pressed is what the calendar sends
  check('picked from the calendar: saved at once', (await goal(t)).deadline === day(2026, 5, 25)); await close();

  // Something arriving from another device must not cut the typing short.
  t = await fresh(); await close(); await d.syncOn(); await d.nav('goals'); await d.clickGoal(t); await d.clickDay('#g-deadline'); await d.keys(N('15'));
  const id = (await goal(t)).id, remote = cloud.docs.get(`users/test-uid/goals/${id}`);
  applySet(`users/test-uid/goals/${id}`, { ...remote, category: 'fitness', updatedAt: now() + 5000 }, false); await wait(500);
  check('a sync mid-typing saves nothing and keeps the field', (await goal(t)).deadline === day(2026, 5, 30) && await d.js(`return document.activeElement.id`) === 'g-deadline', [await goal(t), await d.js(`return document.activeElement.id`)]);
  await d.keys(N('062026')); await d.keys(['Tab', 'Tab']); await wait(300); const both = await goal(t);
  check('...then the typed date and the synced change are both kept', both.deadline === day(2026, 5, 15) && both.category === 'fitness', both); await close();

  // The prerequisite list is the other field that saved on every key.
  t = await fresh(); await d.js(`$('#dep-add').focus()`); await d.keys(['ArrowDown', 'ArrowDown']);
  check('prerequisite list: arrow keys only browse', !((await goal(t)).deps || []).length, (await goal(t)).deps);
  const want = await d.js(`return $('#dep-add')?.value`); await d.keys(['Tab']); await wait(300);
  check('...and the one you stop on is added', ((await goal(t)).deps || []).join() === want, [(await goal(t)).deps, want]);
  d.win.destroy();
}

async function smallFixes() {
  console.log('\nCSV, category names, Review buttons, file sizes, New goal layout');
  const d = await device('Small');
  await d.js(`localStorage.setItem('twelve.prefs', JSON.stringify({...JSON.parse(localStorage.getItem('twelve.prefs')), customCats: [{ id: 'c_x', name: '=cat()', c: '#fff' }]}))`);
  const names = ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1+1', '\n=1+1', '\r@x', ' =1', 'Read 3 books - fast', 'a=b, "quoted"'];
  for (const [i, t] of names.entries()) await d.put('goals', goalRec('c' + i, t, { createdAt: T + i, category: i ? '' : 'c_x' }));
  await d.reload(); await d.nav('settings'); files.saved = []; await d.click('[data-action=export-csv]'); await wait(300);
  const rows = []; { let cell = '', row = [], q = false; const c = files.saved[0].content; for (let i = 0; i < c.length; i++) { const ch = c[i]; if (q) { if (ch === '"') { if (c[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; } else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\r' && c[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; } else cell += ch; } row.push(cell); rows.push(row); }
  const got = rows.slice(1).map((x) => x[0]);
  check('CSV: every risky name is exported as text', got.slice(0, 8).every((x, i) => x === "'" + names[i]), got);
  check('CSV: normal names are unchanged', got[8] === names[8] && got[9] === names[9], got.slice(8));
  check('CSV: a risky category name too', rows[1][1] === "'=cat()", rows[1]); check('CSV: every row has 10 columns', rows.every((x) => x.length === 10), rows.map((x) => x.length));

  const count = () => d.text('#cat-count');
  check('category: the limit is shown', /0.*24/.test(await count() || ''), await count());
  await d.type('#cat-name', 'Health'); check('category: counts while typing', /6.*24/.test(await count() || ''), await count());
  await d.type('#cat-name', 'x'.repeat(24)); check('category: says when it is full', /24.*limit/i.test(await count() || ''), await count()); await d.js(`$('#cat-form').scrollIntoView({block:'center'})`); await d.shot('small-category');

  for (const n of names.keys()) await d.js(`const db=await new Promise(r=>{const q=indexedDB.open('twelve',2);q.onsuccess=()=>r(q.result);}); await new Promise(r=>{const t=db.transaction('goals','readwrite');t.objectStore('goals').delete('c${n}');t.oncomplete=r;}); db.close();`);
  const day = (m, dd) => new Date(2026, m, dd, 23, 59, 59, 999).getTime();
  for (const g of [goalRec('r1', 'Late one', { deadline: day(5, 10) }), goalRec('r2', 'Soon one', { deadline: day(5, 17) }), goalRec('r3', 'Wrong month', { month: 6, deadline: day(5, 10) }), goalRec('r4', 'Plain')]) await d.put('goals', g);
  await d.reload();
  for (const [sel, want] of [['.reminder.over', 'Late one'], ['.reminder:not(.over):not(.fix)', 'Soon one'], ['.reminder.fix', 'Wrong month']]) {
    await d.nav('overview'); await d.click(`${sel} .btn`); await wait(200);
    const list = await d.js(`return $$('.goal-row .g-title').map(e=>e.textContent)`); check(`Review on "${want}" shows that goal only`, list.join() === want, list);
    if (want === 'Late one') { check('...with the Overdue filter on', (await d.text('[data-status=overdue].on') || '') === 'Overdue'); await d.shot('small-review'); }
  }
  await d.click('[data-status=all]');

  const attach = (bytes) => d.js(`const c=document.createElement('canvas');c.width=c.height=20; const b=await new Promise(r=>c.toBlob(r,'image/png')); const pad=new Uint8Array(Math.max(0,${bytes}-b.size)); const dt=new DataTransfer(); dt.items.add(new File([b,pad],'p.png',{type:'image/png'})); $('#drop').dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true}));`);
  for (const [bytes, want] of [[500, /· 500 bytes/], [2048, /· 2 KB/], [1048575, /· 1023 KB/], [1572864, /· 1\.5 MB/]]) {
    const t = `Size ${bytes}`; await d.addGoal(t); await d.clickGoal(t, '[data-action=toggle]'); await attach(bytes); await wait(150); await d.click('#proof-submit'); await wait(500);
    await d.js(`$$('.goal-row').find(r=>$('.g-title',r).textContent==='${t}').querySelector('.thumb').click()`); await wait(300);
    const bar = await d.text('.lb-bar span'); check(`proof viewer: ${bytes} bytes`, want.test(bar), bar); if (bytes === 2048) await d.shot('small-size'); await d.click('[data-action=close-lb].icon-btn'); await wait(350);
  }

  const places = () => d.js(`return ['#qa-months [data-m="8"]','#qa-add','#qa-deadline'].map(q=>{const r=$(q).getBoundingClientRect();return [r.left,r.top].map(Math.round)}).join('|')`);
  await d.click('[data-action=quick-add]'); await d.type('#qa-title', 'Layout'); await wait(400);
  for (const w of [1280, 700, 420]) {
    d.win.setMinimumSize(300, 300); d.win.setContentSize(w, 760); await wait(350);
    await d.type('#qa-deadline', '2026-06-20'); const before = await places();
    await d.type('#qa-deadline', '2027-03-15'); const err = await d.js(`const e=$('#qa-deadline-err'); return e ? { text: e.innerText, cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1 } : null`);
    check(`New goal at ${w}px: the error moves nothing`, before === await places(), [before, await places()]); check(`...and is fully readable`, !!err && /must be in June 2026/i.test(err.text) && !err.cut, err); await d.shot(`small-new-goal-${w}`);
  }
  d.win.setContentSize(1280, 760);
  await d.type('#qa-deadline', ''); await d.click('#qa-months [data-m="5"]'); await d.clickDay('#qa-deadline'); await d.keys([...'20062026']); await d.click('#qa-add'); await wait(400);
  check('New goal: a typed date is saved', (await d.rows('goals')).find((g) => g.title === 'Layout')?.deadline === day(5, 20), (await d.rows('goals')).find((g) => g.title === 'Layout'));
  d.win.destroy();
}

/* ---- reading progress, streaks and celebrations off the screen ---- */
const progress = (d) => ({
  bar: () => d.js(`const b=$('.month-prog .mbar'); return b ? { on: $$('i.on',b).length, all: $$('i',b).length, text: $('.month-prog .mbar-n').textContent, say: b.getAttribute('aria-valuetext'), complete: b.classList.contains('complete') } : null`),
  streak: () => d.js(`return $('.month-prog .streak')?.innerText.replace(/\\s+/g,' ').trim() ?? null`),
  badges: () => d.js(`return $$('.ml-badge').map(b=>+b.closest('.month-link').dataset.m)`),
  party: () => d.js(`return $('#modal-host.open .celebration')?.innerText.replace(/\\s+/g,' ').trim() ?? null`),
  toast: () => d.js(`return $$('.toast').map(t=>t.innerText.trim()).pop() ?? null`),
  clear: () => d.js(`$('#toasts').innerHTML=''`)
});
const monthGoal = (id, y, m, done = true) => goalRec(id, `Goal ${id}`, { year: y, month: m, done, ...(done ? { completedAt: new Date(y, m, 20).getTime(), proofCount: 0 } : {}) });

async function monthRewards() {
  console.log('\nMonth bar, messages, celebration and badge (June)');
  const d = await device('Rewards'), q = progress(d); await d.prefs({ celebrate: true, reduceMotion: false });
  check('0 goals: a prompt and no bar', await q.bar() === null && /No goals for June yet/.test(await d.text('.focus')) && !(await q.badges()).length, await d.text('.focus')); await d.shot('streak-0-empty');
  await d.click('[data-action=open-month][data-m="5"]'); check('0 goals, month panel: a prompt and no bar', await d.js(`return !$('.sheet .mbar')`) && /Add a goal above/.test(await d.text('.sheet .empty')));
  await d.click('.sheet [data-action=close-sheet]'); await wait(400);

  for (const t of ['One', 'Two', 'Three']) await d.addGoal(t);
  let b = await q.bar(); check('3 goals: 3 empty segments, "0 of 3"', b.on === 0 && b.all === 3 && b.text === '0 of 3', b);
  await q.clear(); await d.clickGoal('One', '[data-action=toggle]'); await d.click('#proof-submit'); await d.until(`$('.month-prog i.fresh')`, 3000);
  check('completing one animates its segment only', await d.js(`return $$('.month-prog i').map(i=>i.classList.contains('fresh')).join()==='true,false,false' && getComputedStyle($('i.fresh'),'::after').animationName==='segFill'`));
  check('...with confetti', await d.js(`return !!$('.confetti')`)); await d.shot('streak-1-first'); b = await q.bar();
  const m1 = await q.toast(); check('first goal: "1 of 3" and a fitting message', b.on === 1 && b.text === '1 of 3' && b.say === '1 of 3 goals completed' && /\b(2 to go|2 more|1 of 3|2 goals left)\b/.test(m1), [b, m1]);
  check('...no celebration, and the app is not blocked', await q.party() === null && await d.js(`return !$('#modal-host.open') && getComputedStyle($('#toasts')).pointerEvents==='none'`));
  await d.until(`!$('.toast')`, 7000); check('...and the message goes away by itself', true);
  await d.complete('Two', true); const m2 = await q.toast(); check('one left: says so', /one|1 to go/i.test(m2) && (await q.bar()).text === '2 of 3', m2); await d.shot('streak-2-one-left');
  check('current month in progress: no badge', !(await q.badges()).length);

  await q.clear(); await d.complete('Three', false); let party = await q.party();
  check('last goal: the big celebration', /June complete! You finished a full month of work\. 3 goals completed 1 month streak Continue/i.test(party), party);
  check('...instead of a message', await q.toast() === null, await q.toast()); await wait(500); await d.shot('streak-3-celebration');
  check('...announced as a named dialog, with Continue focused', await d.js(`const m=$('.celebration'); return m.getAttribute('role')==='dialog' && $('#'+m.getAttribute('aria-labelledby')).textContent==='June complete!' && document.activeElement.textContent==='Continue'`));
  await d.keys(['Tab']); check('...Tab does not reach the page behind', await d.js(`return !$('#root').contains(document.activeElement)`));
  await d.js(`$('.cel-go').focus()`); await d.key('Enter'); check('Enter on Continue closes it and returns to the goal', await q.party() === null && await d.js(`return document.activeElement.classList.contains('gcheck') && !$('#root').inert`));
  b = await q.bar(); check('bar full, badge in the sidebar, streak 1', b.complete && b.text === '3 of 3' && (await q.badges()).join() === '5' && /^1 month streak Best: 1 month$/.test(await q.streak()), [b, await q.badges(), await q.streak()]); await d.js(`$('.focus').scrollIntoView()`); await d.shot('streak-4-complete');
  await d.click('[data-action=open-month][data-m="5"]'); await wait(400); check('badge in the month panel', /Month complete/.test(await d.text('.sheet-title'))); check('bar in the month panel', await d.js(`return $$('.sheet .mbar i.on').length===3`)); await d.shot('streak-5-panel'); await d.click('.sheet [data-action=close-sheet]'); await wait(400);
  await d.nav('archive'); check('badge in Archive', /Month complete/.test(await d.text('.tl-month'))); await d.shot('streak-6-archive'); await d.nav('overview');

  await d.undo('Three'); b = await q.bar(); check('undo: segment, badge and streak go', b.text === '2 of 3' && !b.complete && !(await q.badges()).length && /No month streak yet/.test(await q.streak()), [b, await q.streak()]);
  await q.clear(); await d.complete('Three', false); check('redo: complete again without a second celebration', await q.party() === null && /June is complete again/.test(await q.toast()) && (await q.badges()).join() === '5', [await q.party(), await q.toast()]);
  await d.reload(); await d.undo('Three'); await d.complete('Three', false); check('...nor after a restart', await q.party() === null);

  await q.clear(); await d.addGoal('Four'); check('adding to a complete month explains it calmly', await q.toast() === 'New goal added. Finish it to complete June again.', await q.toast());
  b = await q.bar(); check('...and it is incomplete again', b.text === '3 of 4' && !(await q.badges()).length, b);
  await q.clear(); await d.deleteGoal('Four'); b = await q.bar(); check('deleting the open goal: complete, badge back, no celebration', b.text === '3 of 3' && b.complete && (await q.badges()).join() === '5' && await q.party() === null && await d.js(`return !$('.confetti')`), b);
  await d.click('[data-action=open-month][data-m="5"]'); await q.clear(); await d.type('#goal-input', 'From the panel'); await d.js(`$('#add-goal').requestSubmit()`); await wait(400); check('adding from the month panel explains it too', /complete June again/.test(await q.toast()), await q.toast()); await d.click('.sheet [data-action=close-sheet]'); await wait(400);
  for (const t of ['From the panel', 'One', 'Two', 'Three']) await d.deleteGoal(t);
  check('deleting every goal: empty, not complete', await q.bar() === null && !(await q.badges()).length && /No goals for June yet/.test(await d.text('.focus')) && await q.party() === null);
  d.win.destroy();

  // Deleting makes a month complete that was never celebrated: quiet then, celebrated when really finished.
  const e = await device('Deletes'), w = progress(e); await e.prefs({ celebrate: true });
  await e.addGoal('Done'); await e.addGoal('Dropped'); await e.complete('Done', false); await e.deleteGoal('Dropped');
  check('completed by deleting: badge but no celebration', (await w.badges()).join() === '5' && await w.party() === null);
  check('reduce motion: a message but no confetti', await e.js(`return !$('.confetti')`));
  await e.reload(); await e.addGoal('Extra'); await e.complete('Extra', false); check('...finishing it for real later is celebrated', /June complete!/.test(await w.party()), await w.party());
  check('reduce motion: celebration without animation', await e.js(`return parseFloat(getComputedStyle($('.cel-icon')).animationDuration)<0.01 && !$('.confetti')`));
  e.win.destroy();

  const f = await device('Single'), x = progress(f); await f.prefs({ celebrate: true });
  await f.addGoal('Only one'); await x.clear(); await f.complete('Only one', false); party = await x.party();
  check('1 goal: straight to the celebration, singular', /June complete!.* 1 goal completed 1 month streak/i.test(party) && await x.toast() === null, [party, await x.toast()]); await f.key('Escape'); check('Escape closes it', await x.party() === null);
  f.win.destroy();

  const o = await device('Off'), z = progress(o); await o.prefs({ celebrate: false, reduceMotion: false });
  await o.addGoal('A'); await o.addGoal('B'); await o.complete('A', false); check('celebrations off: bar and a simple confirmation, no confetti', (await z.bar()).text === '1 of 2' && /“A” is complete/.test(await z.toast()) && await o.js(`return !$('.confetti')`), await z.toast());
  await o.complete('B', false); check('celebrations off: no big celebration, but the badge and streak', await z.party() === null && (await z.badges()).join() === '5' && /1 month streak/.test(await z.streak()));
  o.win.destroy();
}

async function cheerMessages() {
  console.log('\nMotivational messages');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
  const CHEERS = eval('(' + src.match(/const CHEERS = (\{[\s\S]*?\n  \});/)[1] + ')');
  const cases = { first: [[1, 3], [1, 4], [1, 12]], middle: [[2, 4], [3, 5], [7, 20]], last: [[1, 2], [2, 3], [9, 10]] };
  for (const [stage, list] of Object.entries(cases)) {
    check(`${stage}: at least 8 different messages`, new Set(CHEERS[stage].map((f) => f({ done: 5, total: 9, left: 4, month: 'June' }))).size >= 8, CHEERS[stage].length);
    const bad = []; for (const [done, total] of list) for (const f of CHEERS[stage]) { const p = { done, total, left: total - done, month: 'June' }, m = f(p); const nums = (m.match(/\d+/g) || []).map(Number); if (/\b1 (goals|more goals)\b|undefined|NaN/.test(m) || nums.some((n) => ![done, total, p.left].includes(n)) || /\b(?!1 )\d+ goal\b/.test(m)) bad.push(m); }
    check(`${stage}: numbers and plurals are right`, !bad.length, bad);
  }
  const d = await device('Cheers'), q = progress(d); await d.prefs({ celebrate: true });
  for (const t of ['A', 'B', 'C', 'D']) await d.addGoal(t);
  const seen = []; for (let i = 0; i < 12; i++) { await q.clear(); await d.complete('A', false); seen.push(await q.toast()); await d.undo('A'); if (i === 5) await d.reload(); }
  check('never the same message twice in a row, even across a restart', seen.every((m, i) => m && m !== seen[i - 1]) && new Set(seen).size > 2, seen);
  d.win.destroy();
}

async function streaks() {
  console.log('\nMonth streaks');
  const run = async (name, goals, date) => { const d = await device(name, date); await d.nav('overview'); for (const g of goals) await d.put('goals', g); await d.js(`localStorage.removeItem('twelve.celebrated')`); await d.reload(); return [d, progress(d)]; };
  let [d, q] = await run('S1', [monthGoal('a', 2026, 2), monthGoal('b', 2026, 3), monthGoal('c', 2026, 4), monthGoal('d', 2026, 5, false)]);
  check('three past months: 3, not broken by the open current month', /^3 month streak Best: 3 months$/.test(await q.streak()), await q.streak()); check('old months keep their badge', (await q.badges()).join() === '2,3,4', await q.badges());
  check('...and nothing is celebrated for them', await q.party() === null); await d.prefs({ celebrate: true }); await d.complete('Goal d', false);
  check('completing the current month adds to it', /1 goal completed 4 month streak Your best streak yet/i.test(await q.party()), await q.party()); await d.shot('streak-7-four'); d.win.destroy();

  [d, q] = await run('S2', [monthGoal('a', 2026, 0), monthGoal('b', 2026, 1), monthGoal('c', 2026, 2), monthGoal('c2', 2026, 3, false), monthGoal('c3', 2026, 3), monthGoal('d', 2026, 4)]);
  check('a missed month breaks it, best is kept', /^1 month streak Best: 3 months$/.test(await q.streak()), await q.streak()); d.win.destroy();
  [d, q] = await run('S3', [monthGoal('a', 2026, 1), monthGoal('b', 2026, 4), monthGoal('f', 2026, 8, false)]);
  check('empty months neither add nor break; future goals do not count', /^2 month streak Best: 2 months$/.test(await q.streak()), await q.streak()); d.win.destroy();
  [d, q] = await run('S4', [monthGoal('a', 2026, 3), monthGoal('b', 2026, 4, false)]);
  check('missed last month: none now, best still shown', /^No month streak yet Best: 1 month$/.test(await q.streak()) && /No goals for June yet/.test(await d.text('.focus')), await q.streak()); d.win.destroy();

  [d, q] = await run('Year', [monthGoal('a', 2026, 9), monthGoal('b', 2026, 10)], new Date(2026, 11, 30, 12)); await d.prefs({ celebrate: true });
  await d.addGoal('December goal'); await d.complete('December goal', false); check('December: 3', /December complete!.*3 month streak/i.test(await q.party()), await q.party()); d.win.destroy();
  d = await device('Year', new Date(2027, 0, 2, 12)); q = progress(d); await d.nav('overview');
  check('January: the streak carries over', /^3 month streak Best: 3 months$/.test(await q.streak()), await q.streak()); check('...and nothing is celebrated again', await q.party() === null);
  await d.addGoal('January goal'); await d.addGoal('January two'); check('...January in progress does not break it', /^3 month streak/.test(await q.streak()));
  await d.complete('January goal', false); await d.complete('January two', false); check('...and January adds to it', /January complete!.*4 month streak/i.test(await q.party()), await q.party()); d.win.destroy();
}

async function celebrationSync() {
  console.log('\nCelebrations with backup, restore and sync');
  cloudReset();
  const a = await device('CA'), qa = progress(a); await a.prefs({ celebrate: true }); await a.syncOn();
  const b = await device('CB'), qb = progress(b); await b.prefs({ celebrate: true }); await b.syncOn(); await b.nav('overview');
  await a.nav('overview'); await a.addGoal('One'); await a.addGoal('Two'); const before = await a.backup(); await a.nav('overview'); await wait(400);
  await a.complete('One', false); await wait(500); await qb.clear(); await a.complete('Two', false); await wait(900);
  check('device A celebrates', /June complete!/.test(await qa.party())); await a.click('.cel-go'); await wait(300);
  check('device B: bar, badge and streak arrive', (await qb.bar())?.complete && (await qb.badges()).join() === '5' && /1 month streak/.test(await qb.streak()), await qb.bar());
  check('...without a celebration, message or confetti', await qb.party() === null && await qb.toast() === null && await b.js(`return !$('.confetti')`), [await qb.party(), await qb.toast()]);
  check('the celebrated month is in the cloud', cloudDocs('celebrations').map((x) => x.id).join() === '2026-06', cloudDocs('celebrations'));
  await b.undo('Two'); await wait(500); check('undo on B reaches A', (await qa.bar()).text === '1 of 2' && !(await qa.badges()).length, await qa.bar()); await b.complete('Two', false); check('redo on B: not celebrated a second time', await qb.party() === null && /complete again/.test(await qb.toast()), [await qb.party(), await qb.toast()]);
  await wait(500); const full = await a.backup(); check('the backup lists celebrated months', JSON.stringify(JSON.parse(full).celebrated) === '["2026-06"]', JSON.parse(full).celebrated);

  await a.restore(before); await wait(800); await a.nav('overview'); check('restoring an earlier backup with sync on: progress follows the goals', (await qa.bar()).text === '0 of 2' && !(await qa.badges()).length, await qa.bar());
  await wait(500); check('...on device B too', (await qb.bar()).text === '0 of 2', await qb.bar());
  await a.complete('One', false); await a.complete('Two', false); check('...and it is not celebrated a second time', await qa.party() === null && /complete again/.test(await qa.toast()), await qa.party());
  [a, b].forEach((x) => x.win.destroy());

  const c = await device('CC'), qc = progress(c); await c.prefs({ celebrate: true }); await c.restore(full); await c.nav('overview');
  check('new backup on a new device: complete, badge, no celebration', (await qc.bar()).complete && (await qc.badges()).join() === '5' && await qc.party() === null); await c.undo('Two'); await c.complete('Two', false); check('...and it knows June was celebrated', await qc.party() === null); c.win.destroy();
  const old = JSON.parse(full); delete old.celebrated; old.version = '2.6.5';
  const e = await device('CE'), qe = progress(e); await e.prefs({ celebrate: true }); await e.restore(JSON.stringify(old)); await e.nav('overview');
  check('old backup without the list still restores, quietly', (await qe.bar()).complete && await qe.party() === null, await qe.bar()); await e.undo('Two'); await e.complete('Two', false); check('...and its complete month is not celebrated later', await qe.party() === null); e.win.destroy();

  // First start after the update, with June already complete and no record of celebrations.
  const f = await device('CF'), qf = progress(f); await f.prefs({ celebrate: true }); await f.put('goals', monthGoal('x', 2026, 5)); await f.put('goals', monthGoal('y', 2026, 4)); await f.js(`localStorage.removeItem('twelve.celebrated')`); await f.reload();
  check('after updating: badges and streak at once, no celebration', (await qf.badges()).join() === '4,5' && /^2 month streak/.test(await qf.streak()) && await qf.party() === null, [await qf.badges(), await qf.streak()]);
  await f.undo('Goal x'); await f.complete('Goal x', false); check('...not on undo and redo either', await qf.party() === null); f.win.destroy();

  // The celebration list failing must not hold up the goals.
  cloudReset(); const g = await device('CG'); await g.js(`const get=TwelveDB.getAll; TwelveDB.getAll=function(p){ return p[2]==='celebrations' ? Promise.reject(new Error('no')) : get.call(this,p); }`); await g.addGoal('Still syncs'); await g.syncOn(); await wait(400);
  check('goals still sync if the celebration list cannot', cloudDocs('goals').map((x) => x.title).join() === 'Still syncs'); g.win.destroy();
}

async function rewardLooks() {
  console.log('\nStreak feature in every theme and at small sizes');
  const d = await device('Looks'); await d.prefs({ celebrate: true, reduceMotion: true });
  for (const g of [monthGoal('a', 2026, 3), monthGoal('b', 2026, 4), monthGoal('c', 2026, 5), monthGoal('e', 2026, 5, false)]) await d.put('goals', g);
  await d.reload(); d.win.setMinimumSize(300, 300);
  const lum = `const L=(v)=>{const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.fillStyle=getComputedStyle(document.body).backgroundColor;x.fillRect(0,0,1,1);x.fillStyle=v;x.fillRect(0,0,1,1);const d=[...x.getImageData(0,0,1,1).data].slice(0,3).map(n=>{n/=255;return n<=.03928?n/12.92:((n+.055)/1.055)**2.4});return .2126*d[0]+.7152*d[1]+.0722*d[2]};const C=(a,b)=>{a=L(a);b=L(b);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};`;
  for (const theme of ['midnight', 'graphite', 'ocean', 'forest', 'plum', 'ember', 'paper', 'mist']) {
    await d.prefs({ theme }); const m = await d.js(`${lum} const bg=getComputedStyle(document.documentElement).getPropertyValue('--bg'); const off=getComputedStyle($('.mbar i:not(.on)')).backgroundColor, fill=()=>C(getComputedStyle($('.mbar i.on'),'::after').backgroundColor, off), filled=fill(); $('.mbar').classList.add('complete'); const complete=fill(); return { filled, complete, text: C(getComputedStyle($('.mbar-n')).color,bg), streak: C(getComputedStyle($('.streak strong')).color,bg) }`);
    check(`${theme}: readable`, m.filled >= 3 && m.complete >= 3 && m.text >= 4.5 && m.streak >= 4.5, m); if (theme === 'paper') { await d.js(`$('.focus').scrollIntoView()`); await d.shot('streak-8-paper'); }
  }
  for (const [w, h] of [[1280, 760], [700, 600], [420, 520]]) {
    d.win.setContentSize(w, h); await wait(300); await d.js(`$('.focus').scrollIntoView()`);
    const over = await d.js(`const p=$('.month-prog'); return p.scrollWidth>p.clientWidth+1 || $('.content').scrollWidth>$('.content').clientWidth+1`); check(`${w}x${h}: the bar fits`, !over);
    await d.js(`localStorage.setItem('twelve.celebrated','{"test@example.com":{}}')`); await d.complete('Goal e', false); await wait(300);
    const fit = await d.js(`const m=$('.celebration'), r=m.getBoundingClientRect(), g=$('.cel-go').getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth&&r.top>=0&&g.bottom<=innerHeight&&m.scrollWidth<=m.clientWidth`); check(`${w}x${h}: the celebration fits`, fit); await d.shot(`streak-9-${w}`); await d.click('.cel-go'); await wait(300); await d.undo('Goal e');
  }
  d.win.setContentSize(1280, 760); for (let i = 0; i < 40; i++) await d.put('goals', monthGoal('n' + i, 2026, 5, i % 2 === 0)); await d.reload();
  check('42 goals: 42 segments that fit', await d.js(`const b=$('.month-prog .mbar'); return b.children.length===42 && b.scrollWidth<=b.clientWidth && b.children[0].getBoundingClientRect().width>2`)); d.win.destroy();
}

app.whenReady().then(async () => {
  for (const suite of [restoreWithSync, restoreEdgeCases, stalledFrames, deadlineBanner, habitEditor, reflections, proofWording, longText, proofCheck, unsavedInput, deadlineRules, brokenFiles, shortcuts, longPrerequisite, deadlineTyping, smallFixes, monthRewards, cheerMessages, streaks, celebrationSync, rewardLooks].filter((f) => !process.argv.includes('--only') || process.argv.includes(f.name))) {
    try { await suite(); } catch (ex) { check(`${suite.name} ran to the end`, false, ex.stack); BrowserWindow.getAllWindows().forEach((w) => w.destroy()); }
  }
  check('no errors in the page console', !pageErrors.length, pageErrors.slice(0, 5));
  console.log(`\n${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
