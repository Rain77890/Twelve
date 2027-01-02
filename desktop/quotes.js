// Motivational quotes: free, keyless APIs, fetched here rather than in the page to avoid CORS.
const { ipcMain } = require('electron');
const https = require('https');

const LOCAL_QUOTES = [
  { text: 'The secret of getting ahead is getting started.', author: 'Mark Twain' },
  { text: 'It always seems impossible until it’s done.', author: 'Nelson Mandela' },
  { text: 'Well begun is half done.', author: 'Aristotle' },
  { text: 'A year from now you may wish you had started today.', author: 'Karen Lamb' },
  { text: 'Discipline is choosing between what you want now and what you want most.', author: 'Abraham Lincoln' },
  { text: 'Do something today that your future self will thank you for.', author: 'Sean Patrick Flanery' },
  { text: 'Great things are done by a series of small things brought together.', author: 'Vincent van Gogh' },
  { text: 'The future depends on what you do today.', author: 'Mahatma Gandhi' },
  { text: 'Success is the sum of small efforts repeated day in and day out.', author: 'Robert Collier' },
  { text: 'You don’t have to be great to start, but you have to start to be great.', author: 'Zig Ziglar' },
  { text: 'Little by little, one travels far.', author: 'J.R.R. Tolkien' },
  { text: 'The best way to predict the future is to create it.', author: 'Peter Drucker' },
  { text: 'What you get by achieving your goals is not as important as what you become.', author: 'Zig Ziglar' },
  { text: 'Dreams don’t work unless you do.', author: 'John C. Maxwell' },
  { text: 'Fall seven times, stand up eight.', author: 'Japanese Proverb' },
  { text: 'Start where you are. Use what you have. Do what you can.', author: 'Arthur Ashe' },
  { text: 'A goal without a plan is just a wish.', author: 'Antoine de Saint-Exupéry' },
  { text: 'Progress, not perfection.', author: 'Unknown' },
  { text: 'Act as if what you do makes a difference. It does.', author: 'William James' },
  { text: 'The only way to do great work is to love what you do.', author: 'Steve Jobs' }
];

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
