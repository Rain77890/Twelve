// Auto-update: electron-updater, from this repository's GitHub Releases.
const { app, ipcMain, Notification } = require('electron');

let getWindow = () => null;
let autoUpdater = null;
function sendUpdate(state, info) { try { if (getWindow() && !getWindow().isDestroyed()) getWindow().webContents.send('update:status', { state, info }); } catch { /* */ } }
function initUpdater(windowGetter) {
  if (windowGetter) getWindow = windowGetter;
  if (!app.isPackaged || autoUpdater) return;
  try { autoUpdater = require('electron-updater').autoUpdater; } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate('checking'));
  autoUpdater.on('update-available', (i) => sendUpdate('available', { version: i && i.version }));
  autoUpdater.on('update-not-available', (i) => sendUpdate('none', { version: i && i.version }));
  autoUpdater.on('download-progress', (p) => sendUpdate('downloading', { percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (i) => {
    sendUpdate('ready', { version: i && i.version });
    try { if (Notification.isSupported()) new Notification({ title: 'Twelve update ready', body: `Version ${i && i.version} installs when you quit — or restart now from Settings.` }).show(); } catch { /* */ }
  });
  autoUpdater.on('error', (e) => sendUpdate('error', { message: String((e && e.message) || e) }));
  setTimeout(() => { autoUpdater.checkForUpdates().catch(() => { /* offline is fine */ }); }, 4000);
}
ipcMain.handle('update:check', async () => {
  if (!app.isPackaged) return { ok: false, dev: true };
  initUpdater();
  try { const r = await autoUpdater.checkForUpdates(); return { ok: true, version: r && r.updateInfo && r.updateInfo.version }; }
  catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});
ipcMain.handle('update:install', () => { try { if (autoUpdater) autoUpdater.quitAndInstall(); } catch { /* */ } });

module.exports = { initUpdater };
