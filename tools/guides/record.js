#!/usr/bin/env node
/* Records the short how-to videos shown in the app's Help library (www/videos/*.mp4).
   Usage: start the server with a test data folder and the SMS "file" driver, then
     PORT=8797 DATA_DIR=/tmp/lf SERVE_APP=1 SMS_DRIVER=file SMS_FILE=/tmp/lf/sms.log node server/server.js
     node tools/guides/record.js http://localhost:8797 /tmp/lf/sms.log [import|crop|contact|login ...]
   Needs the `playwright` package with Chromium, and ffmpeg. Captions are written into the page itself. */
'use strict';
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const BASE = process.argv[2] || 'http://localhost:8797', SMS = process.argv[3], WANT = process.argv.slice(4);
const ROOT = path.join(__dirname, '..', '..'), FX = path.join(ROOT, 'test', 'fixtures'), OUT = path.join(ROOT, 'www', 'videos'), TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lfguide-'));
const MOBILE = '0509990000', PIN = '482916';
const code = (to) => JSON.parse(fs.readFileSync(SMS, 'utf8').trim().split('\n').filter((l) => l.includes(to)).pop()).body.match(/\d{6}/)[0];
const INIT = `(() => { const mk = () => { const d = document.createElement('div'); d.id = '__dot'; d.style.cssText = 'position:fixed;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(239,68,68,.55);border:2px solid #fff;z-index:2147483646;pointer-events:none;left:-50px;top:-50px;transition:transform .12s'; document.documentElement.appendChild(d); return d; };
  let d; addEventListener('mousemove', (e) => { d = d || document.getElementById('__dot') || mk(); d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true);
  addEventListener('mousedown', () => { d = d || document.getElementById('__dot') || mk(); d.style.transform = 'scale(1.6)'; }, true); addEventListener('mouseup', () => { if (d) d.style.transform = 'scale(1)'; }, true); })();`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function cap(p, text) { await p.evaluate((t) => { let e = document.getElementById('__cap'); if (!e) { e = document.createElement('div'); e.id = '__cap'; e.style.cssText = 'position:fixed;left:8px;right:8px;top:8px;z-index:2147483647;background:rgba(15,23,42,.94);color:#fff;font:600 15px/1.4 system-ui,sans-serif;padding:10px 12px;border-radius:12px;text-align:center;pointer-events:none;box-shadow:0 4px 18px rgba(0,0,0,.3)'; document.body.appendChild(e); } e.textContent = t; e.style.display = t ? 'block' : 'none'; }, text); }
async function tap(p, sel, pause = 700) { const el = p.locator(sel).first(); await el.scrollIntoViewIfNeeded(); const b = await el.boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 }); await wait(250); await p.mouse.down(); await wait(90); await p.mouse.up(); await wait(pause); }
async function type(p, sel, text) { await tap(p, sel, 150); await p.keyboard.type(text, { delay: 90 }); await wait(400); }

async function company(browser) { /* a company with a little data, signed up through the real screens (not recorded) */
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), p = await ctx.newPage(); const w = (m) => p.waitForTimeout(m);
  await p.goto(BASE); await w(1200); await p.click('[data-act="acc-signup"]'); await w(300);
  await p.fill('input[name=company]', 'Al Noor Trading'); await p.fill('input[name=name]', 'Sara Ali'); await p.fill('input[name=mobile]', MOBILE); await p.fill('input[name=email]', 'sara@example.com');
  await p.click('[data-act="otp-send"]'); await w(1000); await p.fill('input[name=otp]', code('966' + MOBILE.slice(1))); await p.fill('input[name=pin]', PIN); await p.fill('input[name=pin2]', PIN);
  await p.click('form[data-submit="acc-signup"] button.btn.wide'); await w(2500);
  await p.evaluate(() => { const c = S.saveContact({ name: 'Riyadh Mart', phone: '0501234567', type: 'client' }); S.addRecord('receivables', { contactId: c.id, total: 4300, date: S.today(), due: S.today() }); }); await w(1500);
  const state = await ctx.storageState(); await ctx.close(); return state;
}
async function recorder(browser, state, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: state, recordVideo: { dir: path.join(TMP, name), size: { width: 390, height: 844 } } });
  await ctx.addInitScript(INIT); const p = await ctx.newPage(); await p.goto(BASE); await wait(1800); return { ctx, p };
}
async function finish(ctx, p, name) {
  const v = p.video(); await ctx.close(); const src = await v.path(); const out = path.join(OUT, name + '.mp4'); fs.mkdirSync(OUT, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.2', '-i', src, '-vf', 'scale=780:1688:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '27', '-preset', 'slow', '-movflags', '+faststart', '-an', out]);
  console.log(name + '.mp4', Math.round(fs.statSync(out).size / 1024) + ' KB');
}

const VIDEOS = {
  async import(b, st) {
    const { ctx, p } = await recorder(b, st, 'import');
    await cap(p, 'Import your Excel files: no column matching'); await wait(2200);
    await tap(p, '.tabs a[data-tab="more"]'); await cap(p, 'Open More → Sync Center'); await tap(p, 'a[href="#sync"]', 1200);
    await cap(p, 'Choose your files exactly as they are: Excel, CSV or a ZIP'); await tap(p, '#imp-file', 300);
    await p.setInputFiles('#imp-file', [path.join(FX, 'with-scans.zip'), path.join(FX, 'expenses.xlsx')]); await wait(2500);
    await cap(p, 'LedgerFlow finds the columns by itself and shows what it found'); await p.evaluate(() => window.scrollTo(0, 260)); await wait(4200);
    await cap(p, 'Tap Import'); await tap(p, '[data-act="import-go"]', 2500);
    await cap(p, 'Done. The scans are attached to their invoices'); await tap(p, '.tabs a[data-tab="receivables"]', 3500);
    await finish(ctx, p, 'import');
  },
  async crop(b, st) {
    const { ctx, p } = await recorder(b, st, 'crop');
    await cap(p, 'Photos are cropped and cleaned for you'); await wait(2000);
    await tap(p, '.tabs a[data-tab="expenses"]'); await tap(p, '[data-act="new-expense"]', 900);
    await cap(p, 'Take a photo of the slip, or choose one from the library');
    const fc = p.waitForEvent('filechooser'); await tap(p, 'label[for="exp-lib"]', 300); (await fc).setFiles(path.join(FX, 'slip-photo.jpg')); await wait(3500);
    await cap(p, 'It finds the slip by itself'); await wait(3000);
    const dot = await p.evaluate(() => { const c = document.querySelectorAll('#crop svg circle')[2]; const r = document.querySelector('#crop svg').getBoundingClientRect(); return [r.left + +c.getAttribute('cx'), r.top + +c.getAttribute('cy')]; });
    await cap(p, 'Not exact? Touch near a corner and drag it'); await p.mouse.move(dot[0] + 14, dot[1] + 10, { steps: 12 }); await wait(300); await p.mouse.down(); await p.mouse.move(dot[0] - 25, dot[1] - 30, { steps: 25 }); await p.mouse.move(dot[0] + 4, dot[1] + 4, { steps: 20 }); await p.mouse.up(); await wait(1800);
    await cap(p, 'Tap Crop'); await tap(p, '[data-c="crop"]', 1500); await cap(p, 'Shadows are gone and the text is sharp'); await wait(3500);
    await cap(p, 'Choose Black & white if you like'); await tap(p, '[data-c="mode"][data-m="bw"]', 2800);
    await cap(p, 'Tap Use this'); await tap(p, '[data-c="use"]', 3500); await cap(p, 'The photo is attached. The amount is read for you too'); await wait(3500);
    await finish(ctx, p, 'crop');
  },
  async contact(b, st) {
    const { ctx, p } = await recorder(b, st, 'contact');
    await cap(p, 'Forgot the mobile number? Add it later'); await wait(2000);
    await tap(p, '.tabs a[data-tab="receivables"]'); await tap(p, '[data-act="new-record"]', 900);
    await cap(p, 'A new client without a mobile number'); await p.selectOption('#rec-contact', '__new__'); await wait(600); await type(p, 'input[name=newName]', 'Gulf Packaging'); await type(p, 'input[name=total]', '1250');
    await tap(p, '#modal-body form button:not([type])', 1500);
    await cap(p, 'Open the record'); await tap(p, '.row[data-act="open-record"]:has-text("Gulf Packaging")', 1500);
    await cap(p, 'It says: No mobile number yet. Tap Add mobile number'); await wait(1500); await tap(p, '[data-act="edit-contact"]', 900);
    await cap(p, 'Type the number and Save'); await type(p, 'input[name=phone]', '0551234567'); await tap(p, '#modal-body form button:not([type])', 1500);
    await cap(p, 'The number is saved. The WhatsApp reminder works now'); await wait(3500);
    await finish(ctx, p, 'contact');
  },
  async login(b) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, recordVideo: { dir: path.join(TMP, 'login'), size: { width: 390, height: 844 } } }); await ctx.addInitScript(INIT);
    const p = await ctx.newPage(); await p.goto(BASE); await wait(1800);
    await cap(p, 'Log in with your mobile number and PIN'); await type(p, 'input[name=mobile]', MOBILE); await type(p, 'input[name=pin]', PIN);
    await cap(p, 'Keep the tick to stay logged in. Untick it for a one-time login'); await wait(3200);
    await tap(p, 'form[data-submit="acc-login"] button.btn.wide', 3000);
    const cdp = await ctx.newCDPSession(p); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: false, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await cap(p, 'Open More → My account'); await tap(p, '.tabs a[data-tab="more"]'); await tap(p, 'a[href="#settings"]', 1200);
    await cap(p, 'Turn on the face / fingerprint lock'); await p.evaluate(() => document.querySelector('[data-act="bio-on"]').scrollIntoView({ block: 'center' })); await wait(800); await tap(p, '[data-act="bio-on"]', 2500);
    await cap(p, 'Next time the app opens with your face or fingerprint'); await wait(2500); await p.reload(); await wait(1200); await cap(p, 'Your face unlocks the app. The PIN pad is always the backup'); await wait(3500);
    await finish(ctx, p, 'login');
  }
};

(async () => {
  const b = await chromium.launch(); const st = await company(b);
  for (const k of Object.keys(VIDEOS)) { if (WANT.length && !WANT.includes(k)) continue; await VIDEOS[k](b, st); }
  await b.close(); fs.rmSync(TMP, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
