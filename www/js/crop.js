/* Photo clean-up for slips and invoices: finds the paper by itself, lets the person move the four corners,
   straightens the perspective, removes shadows and sharpens the text. Pure typed-array code (testable in Node),
   with a small full-screen editor on top. window.Crop.open(file) -> Promise<File|null>
   (the cleaned photo, the original when the person keeps it, or null when cancelled). */
(function (root) {
  'use strict';
  const C = {};
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ------------------------------------------------------------ finding the paper */
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let s = 0; const o = y * w;
      for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) { tmp[o + x] = s / n; s += src[o + clamp(x + r + 1, 0, w - 1)] - src[o + clamp(x - r, 0, w - 1)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { out[y * w + x] = s / n; s += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x]; }
    }
    return out;
  }
  function otsu(g) {
    const hist = new Float64Array(256); for (let i = 0; i < g.length; i++) hist[clamp(Math.round(g[i]), 0, 255)]++;
    let total = g.length, sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let wB = 0, sB = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break; sB += t * hist[t]; const d = sB / wB - (sum - sB) / wF, v = wB * wF * d * d; if (v > best) { best = v; th = t; } }
    return th;
  }
  /* the biggest blob of one colour, with its four extreme corners */
  function biggestBlob(mask, w, h) {
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h); let best = null;
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || seen[s]) continue;
      let sp = 0, area = 0, touch = [0, 0, 0, 0]; stack[sp++] = s; seen[s] = 1;
      const c = { tl: [0, 0, 1e9], tr: [0, 0, -1e9], br: [0, 0, -1e9], bl: [0, 0, 1e9] };
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p - x) / w; area++;
        if (x === 0) touch[0] = 1; if (x === w - 1) touch[1] = 1; if (y === 0) touch[2] = 1; if (y === h - 1) touch[3] = 1;
        const a = x + y, b = x - y;
        if (a < c.tl[2]) c.tl = [x, y, a]; if (a > c.br[2]) c.br = [x, y, a]; if (b > c.tr[2]) c.tr = [x, y, b]; if (b < c.bl[2]) c.bl = [x, y, b];
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
      }
      if (!best || area > best.area) best = { area, touch: touch[0] + touch[1] + touch[2] + touch[3], quad: [c.tl, c.tr, c.br, c.bl] };
    }
    return best;
  }
  const polyArea = (q) => { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; a += p[0] * n[1] - n[0] * p[1]; } return Math.abs(a) / 2; };
  /* gray: Float32Array/Uint8 of a small picture. Returns { quad: [[x,y]x4 as 0..1 fractions, TL TR BR BL], confidence } or null */
  function detect(gray, w, h) {
    let g = Float32Array.from(gray); g = boxBlur(g, w, h, 2); g = boxBlur(g, w, h, 2);
    const t = otsu(g); let best = null;
    for (const dark of [false, true]) {
      const mask = new Uint8Array(w * h); for (let i = 0; i < mask.length; i++) mask[i] = (g[i] > t) !== dark ? 1 : 0;
      const b = biggestBlob(mask, w, h); if (!b) continue;
      const frac = b.area / (w * h); if (frac < 0.12 || frac > 0.97 || b.touch >= 3) continue; /* the table around the paper touches every side */
      const qa = polyArea(b.quad); if (!qa) continue; const solid = Math.min(1, b.area / qa);
      const score = solid * (0.5 + frac); if (!best || score > best.score) best = { score, solid, quad: b.quad };
    }
    if (!best || best.solid < 0.8) return null;
    /* the blur eats a little of the edge: grow the quad a hair around its centre */
    const cx = best.quad.reduce((a, p) => a + p[0], 0) / 4, cy = best.quad.reduce((a, p) => a + p[1], 0) / 4;
    return { confidence: best.solid, quad: best.quad.map((p) => [clamp((p[0] + (p[0] - cx) * 0.015 + (p[0] < cx ? -1 : 1) * 0.5) / w, 0, 1), clamp((p[1] + (p[1] - cy) * 0.015 + (p[1] < cy ? -1 : 1) * 0.5) / h, 0, 1)]) };
  }
  C.detect = detect;

  /* ------------------------------------------------------------ straightening */
  /* map the unit square onto the quad (TL, TR, BR, BL): Heckbert's projective mapping */
  function squareToQuad(q) {
    const [x0, y0] = q[0], [x1, y1] = q[1], [x2, y2] = q[2], [x3, y3] = q[3];
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    let g = 0, hh = 0;
    if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) { const den = dx1 * dy2 - dx2 * dy1 || 1e-9; g = (sx * dy2 - sy * dx2) / den; hh = (dx1 * sy - dy1 * sx) / den; }
    return { a: x1 - x0 + g * x1, b: x3 - x0 + hh * x3, c: x0, d: y1 - y0 + g * y1, e: y3 - y0 + hh * y3, f: y0, g, h: hh };
  }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  function outSize(q, maxSide) {
    let w = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
    const k = Math.min(1, maxSide / Math.max(w, h, 1)); return { w: Math.max(8, Math.round(w * k)), h: Math.max(8, Math.round(h * k)) };
  }
  /* src: RGBA of sw x sh; q: corners in source pixels; returns RGBA of ow x oh */
  function warp(src, sw, sh, q, ow, oh) {
    const m = squareToQuad(q), out = new Uint8ClampedArray(ow * oh * 4);
    for (let j = 0; j < oh; j++) {
      const v = (j + 0.5) / oh;
      for (let i = 0; i < ow; i++) {
        const u = (i + 0.5) / ow, den = m.g * u + m.h * v + 1;
        const x = clamp((m.a * u + m.b * v + m.c) / den - 0.5, 0, sw - 1), y = clamp((m.d * u + m.e * v + m.f) / den - 0.5, 0, sh - 1);
        const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = x - x0, fy = y - y0;
        const o = (j * ow + i) * 4, a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
        for (let k = 0; k < 3; k++) out[o + k] = (src[a + k] * (1 - fx) + src[b + k] * fx) * (1 - fy) + (src[c + k] * (1 - fx) + src[d + k] * fx) * fy;
        out[o + 3] = 255;
      }
    }
    return out;
  }
  C.warp = warp; C.outSize = outSize;

  /* ------------------------------------------------------------ shadows and text */
  /* the paper's own brightness across the page (text and shadows measured, then the text removed), so that dividing by it
     makes the paper white everywhere */
  function paperLight(lum, w, h) {
    const s = Math.max(2, Math.round(Math.max(w, h) / 90)), gw = Math.ceil(w / s), gh = Math.ceil(h / s);
    let cell = new Float32Array(gw * gh);
    for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
      let sum = 0, n = 0; const hist = [];
      for (let y = cy * s; y < Math.min(h, cy * s + s); y++) for (let x = cx * s; x < Math.min(w, cx * s + s); x++) { hist.push(lum[y * w + x]); n++; }
      hist.sort((a, b) => a - b); cell[cy * gw + cx] = hist[Math.floor(n * 0.85)] || 0; /* a bright percentile: ink is darker, paper is not */
    }
    const dil = new Float32Array(gw * gh), R = 2;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { let m = 0; for (let yy = Math.max(0, y - R); yy <= Math.min(gh - 1, y + R); yy++) for (let xx = Math.max(0, x - R); xx <= Math.min(gw - 1, x + R); xx++) m = Math.max(m, cell[yy * gw + xx]); dil[y * gw + x] = m; }
    cell = boxBlur(dil, gw, gh, 2);
    return { cell, gw, gh, s, at(x, y) {
      const fx = clamp(x / s - 0.5, 0, gw - 1), fy = clamp(y / s - 0.5, 0, gh - 1), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
      return (cell[y0 * gw + x0] * (1 - ax) + cell[y0 * gw + x1] * ax) * (1 - ay) + (cell[y1 * gw + x0] * (1 - ax) + cell[y1 * gw + x1] * ax) * ay;
    } };
  }
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  /* mode: 'color' (shadows out, paper white, colours kept), 'bw' (black text on white), 'original' */
  function enhance(rgba, w, h, mode) {
    if (mode === 'original') return rgba;
    const lum = new Float32Array(w * h); for (let i = 0; i < w * h; i++) lum[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    const bg = paperLight(lum, w, h), out = new Uint8ClampedArray(rgba.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, k = 255 / Math.max(60, bg.at(x, y)), o = i * 4;
      if (mode === 'bw') { const v = 255 * smooth(105, 195, lum[i] * k); out[o] = out[o + 1] = out[o + 2] = v; }
      else for (let c = 0; c < 3; c++) out[o + c] = clamp(((rgba[o + c] * k) - 18) * (255 / (238 - 18)), 0, 255);
      out[o + 3] = 255;
    }
    return out;
  }
  C.enhance = enhance;

  /* ------------------------------------------------------------ the editor (browser only) */
  const STYLE = '#crop{position:fixed;inset:0;z-index:90;background:#0b1220;color:#fff;display:flex;flex-direction:column;font-family:inherit}#crop *{box-sizing:border-box}' +
    '#crop .ch{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;font-weight:700}#crop .ch button{background:none;border:0;color:#fff;font-size:15px;padding:6px 10px}' +
    '#crop .cs{flex:1;position:relative;overflow:hidden;touch-action:none;min-height:0}#crop canvas{position:absolute;left:0;top:0}#crop svg{position:absolute;inset:0;width:100%;height:100%;touch-action:none}' +
    '#crop .cb{padding:10px 12px calc(12px + env(safe-area-inset-bottom));display:flex;flex-wrap:wrap;gap:8px;justify-content:center;background:#111a2e}#crop .cb button{flex:1 1 auto;min-width:90px;border:0;border-radius:10px;padding:11px 12px;font-weight:600;font-size:14px;background:#26324d;color:#fff}' +
    '#crop .cb button.go{background:#059669}#crop .cb button.on{background:#0ea5e9}#crop .cb .cm{flex:1 0 100%;text-align:center;font-size:13px;color:#9fb0cc;min-height:18px}';
  function el(tag, attrs, html) { const e = document.createElement(tag); Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k])); if (html != null) e.innerHTML = html; return e; }
  async function loadSource(file, maxSide) {
    let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = null; }
    if (!bmp) bmp = await new Promise((ok, no) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error('decode')); }; im.src = u; });
    const bw = bmp.width || bmp.naturalWidth, bh = bmp.height || bmp.naturalHeight, k = Math.min(1, maxSide / Math.max(bw, bh));
    const c = document.createElement('canvas'); c.width = Math.round(bw * k); c.height = Math.round(bh * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); if (bmp.close) bmp.close(); return c;
  }
  function autoQuad(src) {
    const k = 240 / Math.max(src.width, src.height), w = Math.max(16, Math.round(src.width * k)), h = Math.max(16, Math.round(src.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(src, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h); for (let i = 0; i < w * h; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    return detect(gray, w, h);
  }
  const FULL = () => [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]];

  function open(file) {
    return new Promise(async (done) => {
      C.lastError = '';
      const isImg = /^image\//.test(file.type || '') || (!file.type && /\.(jpe?g|png|webp|bmp|gif|hei[cf])$/i.test(file.name || '')); /* some phones give a camera photo no type */
      if (!root.document || !isImg) return done(file);
      let src; try { src = await loadSource(file, 2000); } catch (e) { C.lastError = 'decode'; return done(file); } /* e.g. a HEIC photo on a browser that cannot open it */
      if (!document.getElementById('crop-style')) { const s = el('style', { id: 'crop-style' }, STYLE); document.head.appendChild(s); }
      const ov = el('div', { id: 'crop', role: 'dialog', 'aria-label': 'Crop the photo' });
      ov.innerHTML = '<div class="ch"><span id="crop-title">Crop the photo</span><button data-c="cancel" type="button">Cancel</button></div><div class="cs"></div><div class="cb"></div>';
      document.body.appendChild(ov);
      const stage = ov.querySelector('.cs'), bar = ov.querySelector('.cb'), title = ov.querySelector('#crop-title');
      const view = el('canvas'); stage.appendChild(view);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); stage.appendChild(svg);
      let quad = FULL(), msg = '', mode = 'color', step = 1, result = null, rect = { x: 0, y: 0, w: 1, h: 1 };
      const finish = (v) => { window.removeEventListener('resize', layout); ov.remove(); done(v); };
      function layout() {
        const W = stage.clientWidth, H = stage.clientHeight; if (!W || !H) return;
        const img = step === 1 ? src : result, k = Math.min((W - 24) / img.width, (H - 24) / img.height);
        const w = Math.round(img.width * k), h = Math.round(img.height * k); rect = { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };
        view.width = w; view.height = h; view.style.left = rect.x + 'px'; view.style.top = rect.y + 'px'; view.getContext('2d').drawImage(img, 0, 0, w, h);
        drawHandles();
      }
      /* the corners are drawn once and only moved afterwards: rebuilding them on every move cut the finger's grip, so the drag stopped */
      const NS = 'http://www.w3.org/2000/svg'; let poly = null, dots = [];
      const mk = (tag, at) => { const e = document.createElementNS(NS, tag); Object.keys(at).forEach((k) => e.setAttribute(k, at[k])); return e; };
      function drawHandles() {
        svg.innerHTML = ''; poly = null; dots = []; if (step !== 1) return;
        poly = mk('polygon', { fill: 'rgba(14,165,233,.18)', stroke: '#38bdf8', 'stroke-width': 2 }); svg.appendChild(poly);
        for (let i = 0; i < 4; i++) { const d = mk('circle', { r: 12, fill: '#fff', stroke: '#0ea5e9', 'stroke-width': 4 }); svg.appendChild(d); dots.push(d); }
        moveHandles();
      }
      function moveHandles() {
        if (!poly) return; const P = quad.map((p) => [rect.x + p[0] * rect.w, rect.y + p[1] * rect.h]);
        poly.setAttribute('points', P.map((p) => p.join(',')).join(' ')); P.forEach((p, i) => { dots[i].setAttribute('cx', p[0]); dots[i].setAttribute('cy', p[1]); });
      }
      /* touch anywhere near a corner and drag: the nearest corner follows the finger, in one go */
      let grab = -1;
      const pt = (e) => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      svg.addEventListener('pointerdown', (e) => {
        if (step !== 1) return; const [x, y] = pt(e); let best = -1, bd = 1e9;
        quad.forEach((q, i) => { const d = Math.hypot(rect.x + q[0] * rect.w - x, rect.y + q[1] * rect.h - y); if (d < bd) { bd = d; best = i; } });
        if (bd > 70) return; grab = best; e.preventDefault(); try { svg.setPointerCapture(e.pointerId); } catch (er) { /* fine */ }
        dots[grab].setAttribute('r', 16); onMove(e);
      });
      function onMove(e) { if (grab < 0) return; const [x, y] = pt(e); quad[grab] = [clamp((x - rect.x) / rect.w, 0, 1), clamp((y - rect.y) / rect.h, 0, 1)]; moveHandles(); }
      svg.addEventListener('pointermove', (e) => { if (grab >= 0) { e.preventDefault(); onMove(e); } });
      const drop = () => { if (grab >= 0 && dots[grab]) dots[grab].setAttribute('r', 12); grab = -1; };
      svg.addEventListener('pointerup', drop); svg.addEventListener('pointercancel', drop);
      function auto() { const r = autoQuad(src); if (r) { quad = r.quad; msg = 'Found the edges. Move the corners if needed.'; } else { quad = FULL(); msg = 'Could not find the edges by itself. Drag the four corners onto the slip.'; } }
      function bar1() {
        title.textContent = 'Crop the photo';
        bar.innerHTML = '<div class="cm">' + msg + '</div><button data-c="auto" type="button">Find edges</button><button data-c="full" type="button">Whole photo</button><button data-c="rot" type="button">Rotate ⟳</button><button data-c="orig" type="button">Keep original</button><button data-c="crop" class="go" type="button">Crop ✓</button>';
        layout();
      }
      /* the straightened picture is made small first (quick to show and to switch between looks); full size only when it is used */
      let sd = null, rawCache = null;
      const pause = () => new Promise((r) => setTimeout(r, 30));
      function render(maxSide) {
        const px = quad.map((p) => [p[0] * src.width, p[1] * src.height]), o = outSize(px, maxSide), key = JSON.stringify([quad, maxSide, src.width]);
        if (!rawCache || rawCache.key !== key) { if (!sd) sd = src.getContext('2d').getImageData(0, 0, src.width, src.height).data; rawCache = { key, o, raw: warp(sd, src.width, src.height, px, o.w, o.h) }; }
        const fin = enhance(rawCache.raw, o.w, o.h, mode);
        const c = document.createElement('canvas'); c.width = o.w; c.height = o.h; c.getContext('2d').putImageData(new ImageData(fin, o.w, o.h), 0, 0); return c;
      }
      const busy = (t) => { const m = bar.querySelector('.cm'); if (m) m.textContent = t; bar.querySelectorAll('button').forEach((b) => { b.disabled = true; }); };
      async function preview() { busy('Working…'); await pause(); result = render(1000); bar2(); }
      function bar2() {
        title.textContent = 'Check the result';
        bar.innerHTML = '<div class="cm">Shadows removed and text sharpened.</div>' + [['color', 'Clear colour'], ['bw', 'Black & white'], ['original', 'As photographed']].map((m) => '<button data-c="mode" data-m="' + m[0] + '" type="button" class="' + (mode === m[0] ? 'on' : '') + '">' + m[1] + '</button>').join('') +
          '<button data-c="back" type="button">← Adjust</button><button data-c="use" class="go" type="button">Use this ✓</button>';
        layout();
      }
      ov.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-c]'); if (!b) return; const c = b.dataset.c;
        if (c === 'cancel') return finish(null);
        if (c === 'orig') return finish(file);
        if (c === 'auto') { auto(); return bar1(); }
        if (c === 'full') { quad = FULL(); msg = ''; return bar1(); }
        if (c === 'rot') { const r = document.createElement('canvas'); r.width = src.height; r.height = src.width; const g = r.getContext('2d'); g.translate(r.width, 0); g.rotate(Math.PI / 2); g.drawImage(src, 0, 0); src = r; sd = null; rawCache = null; auto(); return bar1(); }
        if (c === 'crop') { step = 2; return preview(); }
        if (c === 'mode') { mode = b.dataset.m; return preview(); }
        if (c === 'back') { step = 1; return bar1(); }
        if (c === 'use') return (async () => { busy('Saving…'); await pause(); render(1600).toBlob((blob) => { const f = blob ? new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '-scan.jpg', { type: 'image/jpeg' }) : file; if (blob) f.cropInfo = { from: file.size, to: blob.size }; finish(f); }, 'image/jpeg', 0.85); })();
      });
      window.addEventListener('resize', layout);
      auto(); bar1(); requestAnimationFrame(layout);
    });
  }
  C.open = open;
  root.Crop = C; if (typeof module !== 'undefined' && module.exports) module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis);
