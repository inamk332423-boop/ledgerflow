/* Attachments: any file can be attached, and is kept as a PDF whenever it can be converted on the phone.
   - PDF: kept as it is.      - Photo or image: becomes a one-page PDF.
   - Text, CSV, JSON, HTML...: becomes a readable PDF (drawn as pictures, so Arabic and other scripts keep their shape).
   - Anything else (Word, Excel, ZIP...): kept as the original file, because it cannot be converted without a server. */
(function () {
  'use strict';
  const MAX_BYTES = 1500 * 1024;       /* the device stores attachments in its own storage: keep each one small */
  const PAGE_W = 1240, PAGE_H = 1754;  /* an A4 page at 150 dpi, in pixels */
  const MAX_PAGES = 12;

  const ext = (n) => (String(n).match(/\.([A-Za-z0-9]+)$/) || [, ''])[1].toLowerCase();
  const baseName = (n) => String(n || 'attachment').replace(/\.[^.]*$/, '') || 'attachment';
  const isImage = (f) => /^image\//.test(f.type) || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif'].includes(ext(f.name));
  const isPdf = (f) => f.type === 'application/pdf' || ext(f.name) === 'pdf';
  const isText = (f) => /^text\//.test(f.type) || ['txt', 'csv', 'tsv', 'log', 'json', 'md', 'xml', 'html', 'htm'].includes(ext(f.name));

  function toDataUrl(blob) {
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('Could not read the file.')); r.readAsDataURL(blob); });
  }
  function canvasJpeg(canvas, q) {
    return new Promise((ok, no) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((buf) => ok(new Uint8Array(buf))) : no(new Error('Could not make the PDF.'))), 'image/jpeg', q));
  }
  function loadImage(file) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('This phone cannot open that image.')); };
      img.src = url;
    });
  }

  /* A PDF whose pages are full-page JPEG pictures: [{ bytes, w, h }]. Page size is each picture's size in points. */
  function pdfFromJpegs(pages) {
    const parts = [], offs = []; let len = 0;
    const enc = (s) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const push = (x) => { const u = typeof x === 'string' ? enc(x) : x; parts.push(u); len += u.length; };
    const start = (n) => { offs[n] = len; };
    push('%PDF-1.4\n');
    start(1); push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    start(2); push('2 0 obj\n<< /Type /Pages /Kids [' + pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>\nendobj\n');
    pages.forEach((p, i) => {
      const pg = 3 + i * 3, ct = pg + 1, im = pg + 2;
      const sc = Math.min(595 / p.w, 842 / p.h), w = +(p.w * sc).toFixed(2), h = +(p.h * sc).toFixed(2);
      const content = 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im Do Q';
      start(pg); push(pg + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im ' + im + ' 0 R >> >> /Contents ' + ct + ' 0 R >>\nendobj\n');
      start(ct); push(ct + ' 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
      start(im); push(im + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.bytes.length + ' >>\nstream\n');
      push(p.bytes); push('\nendstream\nendobj\n');
    });
    const n = 2 + pages.length * 3, xref = len;
    push('xref\n0 ' + (n + 1) + '\n0000000000 65535 f \n');
    for (let i = 1; i <= n; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + (n + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function imageToPdf(file) {
    const img = await loadImage(file);
    const sc = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return pdfFromJpegs([{ bytes: await canvasJpeg(c, 0.78), w: c.width, h: c.height }]);
  }

  function plainText(src, file) {
    let t = src;
    if (/^(html?)$/.test(ext(file.name)) || file.type === 'text/html') {
      const d = new DOMParser().parseFromString(src, 'text/html'); d.querySelectorAll('script,style').forEach((x) => x.remove());
      t = d.body ? d.body.innerText || d.body.textContent || '' : src;
    }
    return t.replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  }
  async function textToPdf(file) {
    const text = plainText(await file.text(), file);
    const M = 90, FS = 28, LH = 40, maxW = PAGE_W - 2 * M, font = FS + 'px sans-serif';
    const measure = document.createElement('canvas').getContext('2d'); measure.font = font;
    const lines = [];
    text.split('\n').forEach((para) => {
      if (!para) return lines.push('');
      let cur = '';
      for (const word of para.split(/(?<=\s)/)) {
        if (measure.measureText(cur + word).width <= maxW) { cur += word; continue; }
        if (cur) lines.push(cur);
        cur = word;
        while (measure.measureText(cur).width > maxW) { /* a very long word: split it by letters */
          let k = cur.length; while (k > 1 && measure.measureText(cur.slice(0, k)).width > maxW) k--;
          lines.push(cur.slice(0, k)); cur = cur.slice(k);
        }
      }
      lines.push(cur);
    });
    const perPage = Math.floor((PAGE_H - 2 * M) / LH), pages = [];
    for (let i = 0; i < Math.max(1, lines.length) && pages.length < MAX_PAGES; i += perPage) {
      const c = document.createElement('canvas'); c.width = PAGE_W; c.height = PAGE_H;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, PAGE_W, PAGE_H); g.fillStyle = '#111'; g.font = font; g.textBaseline = 'top';
      lines.slice(i, i + perPage).forEach((ln, k) => {
        const rtl = /[֐-ࣿ]/.test(ln); g.direction = rtl ? 'rtl' : 'ltr'; g.textAlign = rtl ? 'right' : 'left';
        g.fillText(ln, rtl ? PAGE_W - M : M, M + k * LH);
      });
      pages.push({ bytes: await canvasJpeg(c, 0.85), w: PAGE_W, h: PAGE_H });
    }
    const cut = lines.length > MAX_PAGES * perPage;
    return { blob: pdfFromJpegs(pages), note: cut ? 'Only the first ' + MAX_PAGES + ' pages were converted.' : '' };
  }

  /* Returns { data: data-URL, name, type, converted, note }. Throws an Error with a message the person can read. */
  async function toPdf(file) {
    if (!file) throw new Error('No file chosen.');
    let blob = file, name = file.name || 'attachment', converted = false, note = '';
    if (isPdf(file)) { /* keep */ }
    else if (isImage(file)) { blob = await imageToPdf(file); name = baseName(name) + '.pdf'; converted = true; }
    else if (isText(file)) { const r = await textToPdf(file); blob = r.blob; note = r.note; name = baseName(name) + '.pdf'; converted = true; }
    else note = 'This kind of file cannot be turned into a PDF on the phone, so the original is attached.';
    if (blob.size > MAX_BYTES) throw new Error('That file is too large (' + Math.round(blob.size / 1024) + ' KB, the limit is ' + Math.round(MAX_BYTES / 1024) + ' KB).');
    const data = await toDataUrl(blob);
    return { data, name, type: blob.type || file.type || 'application/octet-stream', converted, note };
  }


  /* A table as a PDF (A4 pages drawn on a canvas, so Arabic and Urdu print correctly).
     head: [text], rows: [[text]], o: { title, sub, rtl, num: [column numbers to right-align], totalRow: true when the last row is a total, footer } */
  async function tablePdf(head, rows, o) {
    o = o || {}; const W = 1754, H = 1240, M = 60, FS = 24, RH = 48, TOP = 170, rtl = !!o.rtl, num = new Set(o.num || []);
    const font = FS + 'px sans-serif', bold = '700 ' + FS + 'px sans-serif';
    const m = document.createElement('canvas').getContext('2d');
    const w = (t, f) => { m.font = f || font; return m.measureText(String(t)).width; };
    const n = head.length, want = head.map((h, i) => Math.min(380, Math.max(w(h, bold), ...rows.slice(0, 300).map((r) => w(r[i] == null ? '' : r[i]))) + 26));
    const avail = W - 2 * M, sum = want.reduce((a, b) => a + b, 0), k = sum > avail ? avail / sum : 1;
    const cw = want.map((x) => Math.floor(x * (sum > avail ? k : avail / sum)));
    const order = head.map((_, i) => i); if (rtl) order.reverse();
    const fit = (t, max, f) => { t = String(t == null ? '' : t); if (w(t, f) <= max) return t; while (t.length > 1 && w(t + '…', f) > max) t = t.slice(0, -1); return t + '…'; };
    const perPage = Math.floor((H - TOP - M - 20) / RH), pages = [];
    const total = o.totalRow && rows.length ? rows[rows.length - 1] : null, body = total ? rows.slice(0, -1) : rows;
    const nPages = Math.max(1, Math.ceil((body.length + (total ? 1 : 0)) / perPage)); if (nPages > 80) throw new Error('Too many rows for one PDF.');
    for (let pg = 0; pg < nPages; pg++) {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle'; g.direction = rtl ? 'rtl' : 'ltr';
      g.fillStyle = '#059669'; g.font = '700 40px sans-serif'; g.textAlign = rtl ? 'right' : 'left'; g.fillText(o.title || '', rtl ? W - M : M, 62);
      g.fillStyle = '#64748b'; g.font = '22px sans-serif'; g.fillText(o.sub || '', rtl ? W - M : M, 106);
      let y = TOP; const row = (cells, f, bg, fg) => {
        if (bg) { g.fillStyle = bg; g.fillRect(M, y, avail, RH); }
        let x = M; g.fillStyle = fg || '#0f172a'; g.font = f;
        order.forEach((ci) => { const al = num.has(ci) ? (rtl ? 'left' : 'right') : (rtl ? 'right' : 'left');
          g.textAlign = al; const tx = al === 'left' ? x + 10 : x + cw[ci] - 10; g.fillText(fit(cells[ci], cw[ci] - 20, f), tx, y + RH / 2); x += cw[ci]; });
        y += RH;
      };
      row(head, bold, '#059669', '#ffffff');
      const slice = body.slice(pg * perPage, (pg + 1) * perPage);
      slice.forEach((r, i) => row(r, font, i % 2 ? '#f1f5f9' : '', '#0f172a'));
      if (total && pg === nPages - 1) { g.fillStyle = '#0f172a'; g.fillRect(M, y, avail, 2); row(total, bold, '#e2e8f0', '#0f172a'); }
      g.fillStyle = '#94a3b8'; g.font = '20px sans-serif'; g.textAlign = 'center'; g.fillText((o.footer || '') + (o.footer ? ' · ' : '') + (pg + 1) + ' / ' + nPages, W / 2, H - 34);
      pages.push({ bytes: await canvasJpeg(c, 0.88), w: W, h: H });
    }
    return pdfFromJpegs(pages);
  }

  window.Attach = { tablePdf, toPdf, pdfFromJpegs, isImage, isPdf, isText, MAX_BYTES };
})();
