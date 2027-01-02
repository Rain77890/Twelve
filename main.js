// Starts Twelve and owns its window. The other Windows-side features are in desktop/.
const { app, BrowserWindow, shell, ipcMain, Notification } = require('electron');
const path = require('path');
const { stopVoice } = require('./desktop/voice');
const { initUpdater } = require('./desktop/updates');
require('./desktop/files');
require('./desktop/quotes');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const TITLEBAR_HEIGHT = 48;
let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: '#0b0c10',
    title: 'Twelve',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#c8c8cc', height: TITLEBAR_HEIGHT },
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true, // built-in PDF viewer for PDF proofs
      spellcheck: true
    }
  });

  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Never let the app navigate away; open real links in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

ipcMain.handle('open:speech-settings', () => shell.openExternal('ms-settings:privacy-speech'));
ipcMain.handle('open:external', (event, url) => { if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); });

ipcMain.handle('notify', (event, opts = {}) => {
  try {
    if (!Notification.isSupported()) return;
    new Notification({ title: String(opts.title || 'Twelve'), body: String(opts.body || '') }).show();
  } catch { /* ignore */ }
});

ipcMain.handle('titlebar:set', (event, opts = {}) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w) return;
  try {
    w.setTitleBarOverlay({ color: '#00000000', symbolColor: opts.symbolColor || '#c8c8cc', height: TITLEBAR_HEIGHT });
    if (opts.background) w.setBackgroundColor(opts.background);
  } catch { /* overlay not supported */ }
});

/* ---------------- App lifecycle ---------------- */
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => { createWindow(); initUpdater(() => win); });
app.on('window-all-closed', () => {
  stopVoice();
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
