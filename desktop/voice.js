// Voice input: runs voice.ps1 (Windows speech recognition) and passes what it hears to the page.
const { app, ipcMain } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

const voiceScript = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'voice.ps1')
  : path.join(__dirname, 'voice.ps1'));
let voiceProc = null;

ipcMain.handle('voice:listen', (event) => new Promise((resolve) => {
  if (voiceProc) { voiceProc.stoppedBy = 'replaced'; try { voiceProc.kill(); } catch { /* already gone */ } }
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const proc = spawn(psExe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', voiceScript()], { windowsHide: true });
  voiceProc = proc;
  let buf = '', final = null, stderr = '';
  const send = (ch, data) => { if (!event.sender.isDestroyed()) event.sender.send(ch, data); };

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'status') send('voice:status', { state: msg.state, engine: msg.engine, hint: msg.hint || '' });
        else if (msg.type === 'partial') send('voice:partial', { text: msg.text });
        else if (msg.type === 'result') final = msg;
      } catch { /* ignore non-JSON output */ }
    }
  });
  proc.stderr.on('data', (d) => { stderr += d; });
  proc.on('error', (e) => { if (voiceProc === proc) voiceProc = null; resolve({ ok: false, error: e.message }); });
  proc.on('close', () => {
    clearTimeout(timer);
    if (voiceProc === proc) voiceProc = null;
    if (proc.stoppedBy === 'user' || proc.stoppedBy === 'replaced') return resolve({ ok: false, cancelled: true });
    if (proc.stoppedBy === 'timeout') return resolve({ ok: true, text: '' });
    resolve(final || { ok: false, error: stderr.trim() || 'Voice input stopped unexpectedly.' });
  });
  const timer = setTimeout(() => { if (proc.exitCode === null) { proc.stoppedBy = 'timeout'; proc.kill(); } }, 30000);
}));

ipcMain.handle('voice:cancel', () => {
  if (voiceProc) { voiceProc.stoppedBy = 'user'; try { voiceProc.kill(); } catch { /* already gone */ } }
});

function stopVoice() {
  if (voiceProc) { try { voiceProc.kill(); } catch { /* ignore */ } }
}

module.exports = { stopVoice };
