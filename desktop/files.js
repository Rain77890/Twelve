// Saving and opening files (backup, restore, CSV) and the PDF report.
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

ipcMain.handle('file:save', async (event, opts = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const name = opts.name || 'twelve-export.txt';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), name),
    filters: Array.isArray(opts.filters) && opts.filters.length ? opts.filters : [{ name: 'All files', extensions: ['*'] }]
  });
  if (canceled || !filePath) return { ok: false };
  try {
    if (opts.base64) fs.writeFileSync(filePath, Buffer.from(String(opts.content || ''), 'base64'));
    else fs.writeFileSync(filePath, String(opts.content || ''), 'utf8');
    return { ok: true, path: filePath };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

ipcMain.handle('file:open', async (event, opts = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: opts.filters || [] });
  if (canceled || !filePaths || !filePaths[0]) return { ok: false };
  try { return { ok: true, content: fs.readFileSync(filePaths[0], 'utf8'), path: filePaths[0] }; }
  catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

ipcMain.handle('export:pdf', async (event, opts = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), opts.name || 'twelve-report.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (canceled || !filePath) return { ok: false };
  let w = null;
  try {
    w = new BrowserWindow({ show: false, width: 820, height: 1160, webPreferences: { sandbox: true } });
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(opts.html || '<h1>Twelve</h1>')));
    const pdf = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } });
    fs.writeFileSync(filePath, pdf);
    return { ok: true, path: filePath };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  finally { if (w) w.destroy(); }
});
