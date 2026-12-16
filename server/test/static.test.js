/* The server hands out the web app and its videos, in pieces when the player asks (iPhones need this). node server/test/static.test.js */
'use strict';
const assert = require('node:assert'); const { spawn } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const PORT = 20000 + Math.floor(Math.random() * 20000), WWW = path.join(__dirname, '..', '..', 'www'), D = fs.mkdtempSync(path.join(os.tmpdir(), 'lfstatic-'));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: D, SERVE_APP: '1', WWW_DIR: WWW }), stdio: 'ignore' });
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ' -> ' + e.message); } };
const get = (p, h) => fetch('http://127.0.0.1:' + PORT + p, { headers: h });
(async () => {
  for (let i = 0; i < 50; i++) { try { if ((await get('/api/health')).ok) break; } catch (e) { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
  const vid = fs.readdirSync(path.join(WWW, 'videos')).find((f) => f.endsWith('.mp4')), size = fs.statSync(path.join(WWW, 'videos', vid)).size;
  await t('a video is served with the right type and says it can be read in pieces', async () => { const r = await get('/videos/' + vid); assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get('content-type'), 'video/mp4'); assert.strictEqual(r.headers.get('accept-ranges'), 'bytes'); assert.strictEqual((await r.arrayBuffer()).byteLength, size); });
  await t('a range request gets exactly that piece (206)', async () => { const r = await get('/videos/' + vid, { Range: 'bytes=100-199' }); assert.strictEqual(r.status, 206); assert.strictEqual(r.headers.get('content-range'), 'bytes 100-199/' + size); assert.strictEqual((await r.arrayBuffer()).byteLength, 100); });
  await t('open-ended and last-bytes ranges work', async () => { let r = await get('/videos/' + vid, { Range: 'bytes=' + (size - 10) + '-' }); assert.strictEqual((await r.arrayBuffer()).byteLength, 10); r = await get('/videos/' + vid, { Range: 'bytes=-5' }); assert.strictEqual((await r.arrayBuffer()).byteLength, 5); });
  await t('a range past the end is refused (416)', async () => { const r = await get('/videos/' + vid, { Range: 'bytes=' + (size + 5) + '-' + (size + 9) }); assert.strictEqual(r.status, 416); });
  await t('the app files are still served, and nothing outside the app folder', async () => { assert.strictEqual((await get('/js/app.js')).status, 200); assert.strictEqual((await get('/nope.txt')).status, 404); const r = await get('/..%2f..%2fpackage.json'); assert.ok([403, 404].includes(r.status), 'status ' + r.status); });
  srv.kill(); fs.rmSync(D, { recursive: true, force: true });
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
