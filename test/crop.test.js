/* Photo clean-up: finds a tilted slip on a dark table, straightens it, removes the shadow. node test/crop.test.js */
'use strict';
const assert = require('node:assert'); const C = require('../www/js/crop.js');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ' -> ' + e.message); } };
/* a 240x180 "photo": a dark table, a slightly turned paper with a shadow across it and some black text lines */
const W = 240, H = 180, P = [[40, 30], [200, 45], [190, 150], [32, 135]]; /* TL TR BR BL of the paper */
const inside = (x, y) => { let s = 0; for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); s += c > 0 ? 1 : -1; } return Math.abs(s) === 4; };
const gray = new Float32Array(W * H), rgba = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let v = 45; if (inside(x, y)) { v = 225 - (x - 32) * 0.6; /* shadow: darker to the right */ if ((y % 14 < 3) && x > 60 && x < 170) v = 40; /* text lines */ }
  gray[y * W + x] = v; const o = (y * W + x) * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = v; rgba[o + 3] = 255;
}
t('finds the four corners of the paper by itself', () => {
  const r = C.detect(gray, W, H); assert.ok(r, 'found'); assert.ok(r.confidence > 0.9);
  r.quad.forEach((q, i) => { const dx = Math.abs(q[0] * W - P[i][0]), dy = Math.abs(q[1] * H - P[i][1]); assert.ok(dx < 6 && dy < 6, 'corner ' + i + ' off by ' + dx.toFixed(1) + ',' + dy.toFixed(1)); });
});
t('a light slip on a light table, or no slip at all, is not invented', () => {
  const flat = new Float32Array(W * H).fill(120); assert.strictEqual(C.detect(flat, W, H), null);
});
t('a dark paper on a light table is found too', () => {
  const inv = gray.map((v) => 255 - v); const r = C.detect(inv, W, H); assert.ok(r); assert.ok(Math.abs(r.quad[0][0] * W - 40) < 6);
});
t('the paper is straightened to a rectangle of the right size', () => {
  const o = C.outSize(P, 1800); assert.ok(Math.abs(o.w - 160) < 8 && Math.abs(o.h - 105) < 8, o.w + 'x' + o.h);
  const out = C.warp(rgba, W, H, P, o.w, o.h); const at = (x, y) => out[(y * o.w + x) * 4]; assert.ok(at(4, 4) > 150, 'top-left is paper, not table'); assert.ok(at(o.w - 5, o.h - 5) > 100, 'bottom-right too');
});
t('shadow removed: paper white all over, text stays dark', () => {
  const o = C.outSize(P, 1800), raw = C.warp(rgba, W, H, P, o.w, o.h);
  for (const mode of ['bw', 'color']) {
    const e = C.enhance(raw, o.w, o.h, mode); let left = 0, right = 0, nl = 0, nr = 0, ink = 0, inkn = 0;
    for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) { const v = e[(y * o.w + x) * 4]; const onLine = (y % 14 < 3) && x > 0.14 * o.w && x < 0.84 * o.w; if (!onLine && y > 18) { if (x < o.w * 0.2) { left += v; nl++; } else if (x > o.w * 0.88) { right += v; nr++; } } }
    assert.ok(left / nl > 225 && right / nr > 225, mode + ': paper brightness left ' + (left / nl).toFixed(0) + ' right ' + (right / nr).toFixed(0));
    const raw0 = raw[((o.h >> 1) * o.w + (o.w >> 1)) * 4]; void raw0;
  }
  const e = C.enhance(raw, o.w, o.h, 'bw'); let dark = 0; for (let i = 0; i < o.w * o.h; i++) if (e[i * 4] < 90) dark++; assert.ok(dark > 100, 'text kept: ' + dark);
});
t('"as photographed" changes nothing', () => { const a = new Uint8ClampedArray([1, 2, 3, 255]); assert.strictEqual(C.enhance(a, 1, 1, 'original'), a); });
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
