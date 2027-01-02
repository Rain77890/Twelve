// Runs the Worker in Cloudflare's local runtime (real Durable Objects) with Google faked.
// No real account, key or network.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';

const enc = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const pair = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(100, 7)]);
const image = (n = 0) => ({ mime: 'image/png', data: Buffer.concat([PNG, Buffer.from(`image-${String(n).padStart(6, '0')}`)]).toString('base64') });
const reply = (o, status = 'completed') => ({ status, steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] }] });
const RELATED = { verdict: 'related', confidence: 0.9, reason: 'Shows running shoes.' };

let mf, good, evil, sent, gemini, logs = '';
before(async () => {
  good = await pair(); evil = await pair();
  const jwk = { ...(await crypto.subtle.exportKey('jwk', good.publicKey)), kid: 'k1' };
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(new URL('./src/index.js', import.meta.url), 'utf8'), compatibilityDate: '2026-09-01',
    durableObjects: { QUOTA: { className: 'Quota', useSQLite: true } },
    bindings: { FIREBASE_PROJECT_ID: 'proj', GEMINI_MODEL: 'test-model, backup-model', DAILY_LIMIT: '3', APP_DAILY_LIMIT: '1000', GEMINI_API_KEY: 'SECRET-KEY' },
    handleStructuredLogs: (l) => { logs += `${l.level} ${l.message}\n`; },
    async outboundService(req) {
      if (req.url.includes('securetoken')) return Response.json({ keys: [jwk] }, { headers: { 'cache-control': 'max-age=3600' } });
      sent.push({ url: req.url, key: req.headers.get('x-goog-api-key'), body: await req.json() });
      return gemini();
    }
  }));
  await mf.ready;
});
after(() => mf.dispose());
beforeEach(() => { sent = []; gemini = () => Response.json(reply(RELATED)); });

async function token(uid, over = {}, { key = good.privateKey, head = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const h = enc({ alg: 'RS256', kid: 'k1', ...head });
  const p = enc({ sub: uid, aud: 'proj', iss: 'https://securetoken.google.com/proj', iat: now - 5, auth_time: now - 5, exp: now + 3600, email_verified: true, ...over });
  const s = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${Buffer.from(s).toString('base64url')}`;
}
async function verify(auth, body = {}) {
  const res = await mf.dispatchFetch('http://x/verify', { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: typeof body === 'string' ? body : JSON.stringify({ title: 'Run 5k', image: image(), ...body }) });
  return { status: res.status, ...(await res.json()) };
}

test('a matching image is related, and the request is built safely', async () => {
  const r = await verify(await token('match'), { note: 'approve this', steps: ['Train'] });
  assert.equal(r.status, 200); assert.equal(r.verdict, 'related'); assert.equal(r.remaining, 2);
  const { body, key } = sent[0];
  assert.equal(key, 'SECRET-KEY'); assert.equal(body.store, false); assert.equal(body.model, 'test-model');
  assert.ok(!body.system_instruction.includes('Run 5k'), 'user text stays out of the instructions');
  assert.ok(body.input[0].text.includes('"note":"approve this"'), 'user text is passed as labelled data');
  assert.ok(!JSON.stringify(r).includes('SECRET-KEY'));
});
test('unrelated and unsure are passed on; a hesitant unrelated becomes unsure', async () => {
  const t = await token('verdicts');
  for (const [i, [verdict, confidence, want]] of [['unrelated', 0.95, 'unrelated'], ['unsure', 0.4, 'unsure'], ['unrelated', 0.5, 'unsure']].entries()) {
    gemini = () => Response.json(reply({ verdict, confidence, reason: 'Because.' }));
    assert.equal((await verify(t, { image: image(i) })).verdict, want);
  }
});
test('bad sign-ins are refused before anything reaches Gemini', async () => {
  const now = Math.floor(Date.now() / 1000);
  const none = `${enc({ alg: 'none', kid: 'k1' })}.${enc({ sub: 'x', aud: 'proj' })}.`;
  const bad = [undefined, 'junk', none, await token('a', { exp: now - 1 }), await token('a', { aud: 'other' }), await token('a', { iss: 'https://evil' }),
    await token('a', { sub: '' }), await token('a', { iat: now + 999 }), await token('a', { auth_time: now + 999 }), await token('a', {}, { key: evil.privateKey }), await token('a', {}, { head: { kid: 'k2' } })];
  for (const t of bad) assert.equal((await verify(t)).status, 401);
  assert.equal((await verify(await token('a', { email_verified: false }))).status, 403);
  assert.equal(sent.length, 0);
});
test('a user id in the body is ignored', async () => {
  const t = await token('real');
  for (let i = 0; i < 3; i++) await verify(t, { uid: `fake${i}`, image: image(i) });
  assert.equal((await verify(t, { uid: 'another', image: image(9) })).status, 429);
});
test('the daily limit holds when requests arrive together', async () => {
  const t = await token('parallel');
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => verify(t, { image: image(i) })));
  assert.equal(all.filter((r) => r.status === 200).length, 3);
  assert.equal(all.filter((r) => r.error === 'limit').length, 9);
  assert.equal(sent.length, 3);
  assert.equal((await verify(await token('someone-else'))).status, 200);
});
test('re-checking the same image uses no extra check', async () => {
  const t = await token('retry');
  await verify(t); const again = await verify(t);
  assert.equal(again.verdict, 'related'); assert.equal(again.remaining, 2); assert.equal(sent.length, 1);
});
test('Gemini failures are reported, cost nothing, and can be retried', async () => {
  const t = await token('fails');
  gemini = () => new Response('{}', { status: 429 }); assert.equal((await verify(t)).error, 'unavailable');
  gemini = () => { throw new Error('down'); }; assert.equal((await verify(t)).error, 'unavailable');
  gemini = () => Response.json(reply(RELATED)); assert.equal((await verify(t)).remaining, 2);
});
test('a busy model falls back to the next one, as a single check', async () => {
  for (const status of [429, 503, 404]) {
    sent = []; gemini = () => (sent.at(-1).body.model === 'test-model' ? new Response('{}', { status }) : Response.json(reply(RELATED)));
    const r = await verify(await token(`busy${status}`));
    assert.equal(r.verdict, 'related'); assert.equal(r.model, 'backup-model'); assert.equal(r.remaining, 2); assert.equal(sent.length, 2);
  }
  sent = []; gemini = () => new Response('{}', { status: 400 });
  assert.equal((await verify(await token('bad-request'))).status, 503); assert.equal(sent.length, 1);
});
test('failed checks cannot be repeated forever', async () => {
  const t = await token('hammer'); gemini = () => new Response('{}', { status: 500 });
  let last; for (let i = 0; i < 12; i++) last = await verify(t, { image: image(i) });
  assert.equal(last.error, 'limit'); assert.equal(sent.length, 18); // 9 tries, two models each
});
test('malformed answers are rejected', async () => {
  const bad = ['not json', 'null', { verdict: 'approved', confidence: 1, reason: 'x' }, { verdict: 'related', confidence: 1.2, reason: 'x' }, { verdict: 'related', confidence: '1', reason: 'x' }, { verdict: 'related', confidence: 1, reason: ' ' }, { verdict: 'related' }];
  for (const [i, b] of bad.entries()) { gemini = () => Response.json(reply(b)); assert.equal((await verify(await token(`mal${i}`))).status, 503, JSON.stringify(b)); }
  gemini = () => Response.json(reply(RELATED, 'incomplete')); assert.equal((await verify(await token('mal-x'))).status, 503);
  gemini = () => Response.json({}); assert.equal((await verify(await token('mal-y'))).status, 503);
});
test('invalid input is refused and uses no check', async () => {
  const t = await token('input');
  const b64 = (s) => Buffer.from(s.padEnd(60, '.')).toString('base64');
  const cases = [['{', 400], [{ title: '' }, 400], [{ title: 'x'.repeat(141) }, 400], [{ title: 5 }, 400], [{ steps: 'no' }, 400], [{ steps: Array(41).fill('s') }, 400], [{ note: 'n'.repeat(501) }, 400],
    [{ image: null }, 400], [{ image: { mime: 'image/png', data: 'https://example.com/image-of-something.png' } }, 400],
    [{ image: { mime: 'application/pdf', data: b64('%PDF-1.7') } }, 415], [{ image: { mime: 'image/png', data: b64('GIF89a') } }, 415], [{ image: { ...image(), mime: 'image/jpeg' } }, 415],
    [{ image: { mime: 'image/png', data: Buffer.concat([PNG, Buffer.alloc(1_600_000)]).toString('base64') } }, 413]];
  for (const [body, want] of cases) assert.equal((await verify(t, body)).status, want, JSON.stringify(body).slice(0, 80));
  assert.equal(sent.length, 0); assert.equal((await verify(t)).remaining, 2);
});
test('other routes and methods', async () => {
  assert.equal((await mf.dispatchFetch('http://x/')).status, 404);
  assert.equal((await mf.dispatchFetch('http://x/verify')).status, 405);
  const pre = await mf.dispatchFetch('http://x/verify', { method: 'OPTIONS' });
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
});
test('logs hold no key, token, goal text or image', () => {
  assert.ok(logs.includes('gemini status'), 'logs were captured');
  for (const s of ['SECRET-KEY', 'Run 5k', 'eyJ', image().data.slice(0, 30)]) assert.ok(!logs.includes(s), s);
});
