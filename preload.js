// Minimal, explicit bridge between the page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('twelve', {
  voice: {
    listen: () => ipcRenderer.invoke('voice:listen'),
    cancel: () => ipcRenderer.invoke('voice:cancel'),
    onStatus: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on('voice:status', handler);
      return () => ipcRenderer.removeListener('voice:status', handler);
    },
    onPartial: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on('voice:partial', handler);
      return () => ipcRenderer.removeListener('voice:partial', handler);
    }
  },
  quotes: {
    random: () => ipcRenderer.invoke('quote:random')
  },
  openSpeechSettings: () => ipcRenderer.invoke('open:speech-settings'),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  notify: (opts) => ipcRenderer.invoke('notify', opts),
  fileSave: (opts) => ipcRenderer.invoke('file:save', opts),
  fileOpen: (opts) => ipcRenderer.invoke('file:open', opts),
  exportPDF: (opts) => ipcRenderer.invoke('export:pdf', opts),
  updates: {
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (cb) => { const h = (_e, data) => cb(data); ipcRenderer.on('update:status', h); return () => ipcRenderer.removeListener('update:status', h); }
  },
  setTitleBar: (opts) => ipcRenderer.invoke('titlebar:set', opts)
});
