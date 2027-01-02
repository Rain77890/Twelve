// Motivational quotes: free, keyless APIs, fetched here rather than in the page to avoid CORS.
const { ipcMain } = require('electron');
const https = require('https');

const LOCAL_QUOTES = require('./quotes.json');

function getJSON(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'TwelveApp/1.2', 'Accept': 'application/json' } }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { d += c; if (d.length > 65536) req.destroy(new Error('too large')); });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
  });
}

ipcMain.handle('quote:random', async () => {
  try {
    const a = await getJSON('https://zenquotes.io/api/random', 5000);
    if (Array.isArray(a) && a[0] && a[0].q && a[0].a && a[0].a !== 'zenquotes.io') {
      return { text: String(a[0].q).trim(), author: String(a[0].a).trim(), source: 'zenquotes' };
    }
  } catch { /* try next */ }
  try {
    const q = await getJSON('https://api.quotable.io/random?maxLength=140&tags=inspirational|wisdom|motivational|success', 5000);
    if (q && q.content) return { text: String(q.content).trim(), author: String(q.author || 'Unknown').trim(), source: 'quotable' };
  } catch { /* fall back */ }
  return { ...LOCAL_QUOTES[Math.floor(Math.random() * LOCAL_QUOTES.length)], source: 'local' };
});
