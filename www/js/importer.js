/* Automatic import and export of the sheets companies already keep (Excel, CSV, or a ZIP with the invoices next to them).
   Nobody maps columns: the headers are recognised in English, Arabic and Urdu (and the content of the columns is looked at when a header is
   strange), the kind of sheet is recognised, contacts are created, and invoice files are matched to their records by number or file name.
   The layout of every imported sheet is remembered, so an export comes out with the same columns in the same order. */
(function (root) {
  'use strict';
  const I = {};

  /* ---------------------------------------------------------------- text, numbers, dates */
  const DIGITS = { '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9, '۰': 0, '۱': 1, '۲': 2, '۳': 3, '۴': 4, '۵': 5, '۶': 6, '۷': 7, '۸': 8, '۹': 9 };
  const latinDigits = (s) => String(s).replace(/[٠-٩۰-۹]/g, (c) => DIGITS[c]);
  /* one spelling for Arabic and Urdu letters, no accents, lower case, only letters and digits separated by single spaces */
  function norm(s) {
    s = latinDigits(String(s == null ? '' : s)).normalize('NFKD').replace(/[̀-ͯؐ-ًؚ-ٰٟۖ-ۭـ]/g, '').toLowerCase();
    s = s.replace(/[أإآٱ]/g, 'ا').replace(/ى|ی|ے|ې/g, 'ي').replace(/ة|ہ|ھ|ۃ/g, 'ه').replace(/ک/g, 'ك').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ڈ/g, 'د').replace(/ٹ/g, 'ت').replace(/ڑ/g, 'ر').replace(/گ/g, 'ك').replace(/پ/g, 'ب').replace(/چ/g, 'ج').replace(/ں/g, 'ن').replace(/ژ/g, 'ز');
    return s.replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();
  }
  I.norm = norm;

  function parseNumber(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = latinDigits(String(v)).trim(); if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/-\s*$/.test(s)) { neg = true; s = s.replace(/-\s*$/, ''); }
    if (/\bcr\b|\bdr\b/i.test(s)) { s = s.replace(/\b(cr|dr)\b/ig, ''); }
    s = s.replace(/[٫]/g, '.').replace(/[٬،]/g, ',').replace(/[^\d.,\-+]/g, '');
    if (!/\d/.test(s)) return null;
    if (s[0] === '-') { neg = !neg; s = s.slice(1); } else if (s[0] === '+') s = s.slice(1);
    const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) { /* the later one is the decimal mark */
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
    } else if (lastComma >= 0) { /* 1,234 or 1,234,567 are thousands; 12,5 is a decimal */
      s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    const n = parseFloat(s); if (!isFinite(n)) return null;
    return neg ? -n : n;
  }
  I.parseNumber = parseNumber;

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const iso = (y, m, d) => { if (y < 100) y += 2000; if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() !== m - 1 ? null : y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); };
  const serialToIso = (n) => { const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000); return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0'); };
  /* many ways of writing a date; day first when it is not clear (the usual order in the Gulf and South Asia) */
  let ORDER = 'dmy'; /* day or month first; worked out for each sheet from its own dates */
  function parseDate(v, serial) {
    if (v == null) return null;
    let s = latinDigits(String(v)).trim(); if (!s) return null;
    s = s.replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(am|pm|z)?$/i, '').trim();
    let m;
    if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/.exec(s))) { let a = +m[1], b = +m[2]; if ((b > 12 && a <= 12) || (ORDER === 'mdy' && a <= 12 && b <= 12)) { const t = a; a = b; b = t; } return iso(+m[3], b, a); }
    if ((m = /^(\d{1,2})[\s\-\/.]+([a-z]{3,9})[\s\-\/.,]+(\d{2,4})$/i.exec(s)) && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
    if ((m = /^([a-z]{3,9})[\s\-\/.]+(\d{1,2})[\s,\-\/.]+(\d{2,4})$/i.exec(s)) && MONTHS[m[1].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
    if (serial !== false && /^\d{5}(\.\d+)?$/.test(s) && +s > 32000 && +s < 62000) return serialToIso(+s); /* a date that came through as an Excel number */
    return null;
  }
  I.parseDate = parseDate;

  /* ---------------------------------------------------------------- which header means what */
  /* a leading ~ marks a weak word: it only counts when nothing stronger fits */
  const WORDS = {
    doc: 'invoice no|invoice number|invoice num|invoice #|invoice id|inv no|inv num|inv #|inv|bill no|bill number|bill #|bill num|document no|document number|document|doc no|doc #|doc|voucher no|voucher number|voucher|vch no|vch type no|vch|reference no|reference number|ref no|ref #|ref|entry no|transaction no|txn no|sales invoice|purchase invoice|number|num|~no|~#|~id|~code|رقم الفاتوره|رقم فاتوره|رقم المستند|رقم السند|رقم القيد|رقم المرجع|المرجع|فاتوره|مستند|سند|~رقم|انوائس نمبر|انوائس|بل نمبر|رسید نمبر|حواله نمبر|حواله|~نمبر',
    contactName: 'customer name|customer|client name|client|supplier name|supplier|vendor name|vendor|party name|party|partner|contact name|contact|account name|bill to|sold to|payee|payer|received from|paid to|particulars|name of customer|name of supplier|buyer|seller|company|~account|~name|~name of|اسم العميل|العميل|الزبون|اسم المورد|المورد|الطرف|اسم الطرف|الشريك|جهه الاتصال|اسم الحساب|~الحساب|~الاسم|گاهك|گاهك كا نام|كلائنت|سپلائر|سپلائر كا نام|پارتي|~نام',
    total: 'total amount|grand total|invoice amount|bill amount|invoice total|bill total|net amount|gross amount|total value|total incl|total|gross|amount|value|sales|purchases|debit|~sum|~price|اجمالي الفاتوره|اجمالي المبلغ|المبلغ الاجمالي|الاجمالي|اجمالي|المجموع|المبلغ|القيمه|قيمه الفاتوره|كل رقم|كل|ٹوٹل|~رقم|~رقم كل',
    paid: 'amount paid|paid amount|amount received|received amount|total paid|total received|collected|payments|paid|received|credit|المدفوع|المسدد|المقبوض|المستلم|المحصل|سداد|ادا شده|ادا كرده|وصول شده|ادائيكي',
    balance: 'amount due|balance due|open balance|outstanding balance|outstanding|balance|due amount|remaining|remainder|unpaid|pending amount|pending|to pay|to collect|amount remaining|المتبقي|المتبقى|الباقي|الرصيد|المستحق|رصيد|باقي|بقايا|بقيه|باقيه|بقايا رقم',
    date: 'invoice date|bill date|issue date|issued|transaction date|txn date|document date|doc date|posting date|voucher date|entry date|payment date|date of|date|created|التاريخ|تاريخ الفاتوره|تاريخ الاصدار|تاريخ|تاريخ المستند|تاريخ الدفع',
    due: 'due date|payment due|due on|maturity|pay by|expiry|due|terms|تاريخ الاستحقاق|الاستحقاق|تاريخ السداد|واجب الادا|واجب الادا تاريخ|اخري تاريخ',
    status: 'payment status|status|state|stage|الحاله|حاله|حالت',
    note: 'description|notes|note|memo|remarks|remark|narration|details|detail|comment|comments|particular|item|items|product|ملاحظات|ملاحظه|بيان|البيان|الوصف|وصف|تفاصيل|تفصيل|نوت|تفصيل',
    category: 'expense category|expense type|expense head|category|head|ledger|expense account|type of expense|cost center|الفئه|التصنيف|نوع المصروف|بند المصروف|بند|فئه|زمره|خرچ كي قسم',
    phone: 'phone number|phone|mobile number|mobile|telephone|tel|whatsapp|cell|contact no|contact number|الهاتف|رقم الهاتف|الجوال|رقم الجوال|الموبايل|جوال|هاتف|فون|موبائل|موبائل نمبر|فون نمبر',
    email: 'e mail|email address|email|mail|البريد الالكتروني|البريد|الايميل|ای ميل|اي ميل',
    type: 'contact type|customer type|party type|transaction type|document type|voucher type|type|kind|النوع|نوع|قسم',
    extId: 'external id|ext id|unique id|customer code|supplier code|vendor code|account code|code|uid|id|الكود|كود|رمز|رقم الحساب',
    method: 'payment method|payment mode|mode of payment|paid by|method|mode|طريقه الدفع|طريقه السداد|الطريقه|طريقه|طريقہ',
    bankRef: 'bank reference|bank ref|transaction reference|transaction ref|cheque no|check no|cheque number|trx|utr|reference id|مرجع البنك|رقم الحواله|رقم الشيك|بينك حواله',
    file: 'attachment file|attachment|attachments|invoice file|file name|file|scan|scanned|image|photo|link|url|pdf|المرفق|مرفق|ملف|رابط|صوره|فائل|منسلكه',
    receiptNo: 'receipt no|receipt number|receipt|رقم الايصال|الايصال|ايصال',
    by: 'entered by|created by|recorded by|user|employee|staff|salesperson|الموظف|اسم الموظف|المستخدم'
  };
  const SYN = {};
  Object.keys(WORDS).forEach((f) => {
    SYN[f] = WORDS[f].split('|').map((w) => { const weak = w[0] === '~'; const n = norm(weak ? w.slice(1) : w); return { n, weak, words: n.split(' ').length }; }).filter((x) => x.n);
  });
  I.SYN = SYN;

  /* how well does this header text fit this field? 0 = not at all */
  function fit(header, field) {
    const h = norm(header); if (!h) return 0;
    let best = 0;
    for (const s of SYN[field]) {
      let sc = 0;
      if (h === s.n) sc = 100 + s.words * 3;
      else if ((' ' + h + ' ').includes(' ' + s.n + ' ')) sc = 40 + s.words * 10 + (s.n.length > 3 ? 5 : 0);
      else if (s.n.length >= 4 && h.length >= 4 && !s.weak && s.n.includes(' ') === false && (h.startsWith(s.n) || s.n.startsWith(h)) && Math.min(h.length, s.n.length) >= 4) sc = 20; /* "invoice" vs "invoices" */
      if (sc && s.weak) sc = Math.floor(sc / 4);
      if (sc > best) best = sc;
    }
    return best;
  }
  const bestField = (header) => { let f = null, b = 0; Object.keys(SYN).forEach((k) => { const s = fit(header, k); if (s > b) { b = s; f = k; } }); return { field: f, score: b }; };
  I.bestField = bestField;

  /* ---------------------------------------------------------------- reading files */
  const te = (enc, fatal) => new TextDecoder(enc, { fatal: !!fatal });
  function decodeText(bytes) {
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return te('utf-16le').decode(bytes);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return te('utf-16be').decode(bytes);
    try { return te('utf-8', true).decode(bytes).replace(/^﻿/, ''); } catch (e) { /* not UTF-8: an Arabic Windows file or a Western one */ }
    try { const a = te('windows-1256').decode(bytes); if ((a.match(/[؀-ۿ]/g) || []).length >= 3) return a; } catch (e) { /* fall through */ }
    return te('windows-1252').decode(bytes);
  }
  function parseDelimited(text, d) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === d) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  function parseCsvText(text) {
    let sep = null; const m = /^sep=(.)\r?\n/i.exec(text); if (m) { sep = m[1]; text = text.slice(m[0].length); }
    if (!sep) {
      const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 8); let top = 0;
      [',', ';', '\t', '|'].forEach((c) => { const n = lines.map((l) => l.split(c).length - 1); const min = Math.min(...n); if (min > 0 && min * 10 + n.reduce((a, b) => a + b, 0) / n.length > top) { top = min * 10 + n.reduce((a, b) => a + b, 0) / n.length; sep = c; } });
      if (!sep) sep = ',';
    }
    return parseDelimited(text, sep).map((r) => r.map((x) => String(x).trim())).filter((r) => r.some((x) => x !== ''));
  }
  I.parseCsvText = parseCsvText;

  /* --- ZIP (read) --- */
  async function inflate(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This phone is too old to open Excel and ZIP files. Update the browser, or save the sheet as CSV.');
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  function readZip(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let e = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65600); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('That is not a ZIP or Excel (.xlsx) file.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = [];
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const flag = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = te('utf-8').decode(bytes.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      if (name.endsWith('/') || /^__MACOSX\//.test(name)) continue;
      out.push({ name, async data() { const lh = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true); const raw = bytes.subarray(lh, lh + csz); return method === 0 ? raw : inflate(raw); }, flag });
    }
    return out;
  }
  I.readZip = readZip;

  /* --- Excel (.xlsx) --- */
  const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(+c)).replace(/&#x([0-9a-f]+);/gi, (_, c) => String.fromCodePoint(parseInt(c, 16))).replace(/&amp;/g, '&');
  const attr = (tag, name) => { const m = new RegExp('\\b' + name + '="([^"]*)"').exec(tag); return m ? unxml(m[1]) : ''; };
  const colIndex = (ref) => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
  async function readXlsx(bytes) {
    const files = readZip(bytes), by = {}; files.forEach((f) => { by[f.name.replace(/^\//, '')] = f; });
    const text = async (n) => (by[n] ? te('utf-8').decode(await by[n].data()) : '');
    const wb = await text('xl/workbook.xml'); if (!wb) throw new Error('That Excel file could not be read.');
    const rels = {}; (await text('xl/_rels/workbook.xml.rels')).replace(/<Relationship\b[^>]*>/g, (t) => { rels[attr(t, 'Id')] = attr(t, 'Target'); return ''; });
    const shared = []; (await text('xl/sharedStrings.xml')).replace(/<si\b[^>]*>([\s\S]*?)<\/si>/g, (_, si) => { let t = ''; si.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, (__, x) => { t += x; return ''; }); shared.push(unxml(t)); return ''; });
    const styles = await text('xl/styles.xml'), custom = {}; styles.replace(/<numFmt\b[^>]*>/g, (t) => { custom[attr(t, 'numFmtId')] = attr(t, 'formatCode'); return ''; });
    const xfs = []; const cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles); if (cx) cx[1].replace(/<xf\b[^>]*>/g, (t) => { const id = +attr(t, 'numFmtId'); const code = custom[id]; xfs.push(DATE_IDS.has(id) || (code && /[ymd]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/[#0?]/.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')))); return ''; });
    const sheets = [];
    const tags = wb.match(/<sheet\b[^>]*>/g) || [];
    for (const t of tags) {
      if (/state="(hidden|veryHidden)"/.test(t)) continue;
      let target = rels[attr(t, 'r:id')] || ''; target = target.replace(/^\//, ''); if (!/^xl\//.test(target)) target = 'xl/' + target;
      const xml = await text(target); if (!xml) continue;
      const rows = [];
      xml.replace(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g, (rowTag, inner) => {
        const ri = +attr(rowTag, 'r') - 1, row = []; if (!inner) return '';
        inner.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (_, a, body) => {
          const ref = attr(a, 'r'), type = attr(a, 't'), s = attr(a, 's'); if (!ref || body == null) return '';
          let v = '';
          const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
          if (type === 's') v = vm ? shared[+vm[1]] || '' : '';
          else if (type === 'inlineStr') { const ts = []; body.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, (__, x) => { ts.push(x); return ''; }); v = unxml(ts.join('')); }
          else if (type === 'str' || type === 'e') v = vm ? unxml(vm[1]) : '';
          else if (type === 'b') v = vm && vm[1] === '1' ? 'TRUE' : 'FALSE';
          else if (vm) { v = vm[1]; if (s !== '' && xfs[+s] && /^-?\d+(\.\d+)?$/.test(v) && +v > 0) v = serialToIso(+v); }
          row[colIndex(ref)] = String(v).trim(); return '';
        });
        for (let i = 0; i < row.length; i++) if (row[i] == null) row[i] = '';
        rows[isFinite(ri) ? ri : rows.length] = row; return '';
      });
      const dense = []; for (let i = 0; i < rows.length; i++) if (rows[i] && rows[i].some((x) => x !== '')) dense.push(rows[i]);
      if (dense.length) sheets.push({ name: attr(t, 'name'), rows: dense });
    }
    return sheets;
  }
  I.readXlsx = readXlsx;

  const TABLE = /\.(xlsx|xlsm|csv|tsv|txt)$/i, ZIP = /\.zip$/i, OLDXLS = /\.xls$/i;
  const baseName = (n) => String(n).split(/[\\/]/).pop();
  const fileBytes = async (f) => (f.data ? f.data() : new Uint8Array(await f.arrayBuffer()));

  /* every file chosen (or inside a ZIP) becomes either a sheet or an attachment candidate */
  async function openFiles(files) {
    const sheets = [], attachments = [], notes = [];
    const take = async (name, getBytes, mime) => {
      const base = baseName(name);
      if (OLDXLS.test(base)) { notes.push('"' + base + '" is an old .xls file. Open it in Excel and use Save As > Excel Workbook (.xlsx), then import it again.'); return; }
      if (/\.(xlsx|xlsm)$/i.test(base)) { for (const sh of await readXlsx(await getBytes())) sheets.push({ file: base, sheet: sh.name, rows: sh.rows }); return; }
      if (/\.(csv|tsv|txt)$/i.test(base)) { const rows = parseCsvText(decodeText(await getBytes())); if (rows.length) sheets.push({ file: base, sheet: '', rows }); return; }
      if (ZIP.test(base)) { for (const z of readZip(await getBytes())) { await take(z.name, () => z.data()); } return; }
      if (/\.(pdf|png|jpe?g|webp|gif|heic|bmp|tiff?|docx?|txt|csv)$/i.test(base) || /^(image|application\/pdf)/.test(mime || '')) attachments.push({ name: base, path: name, get: async () => new File([await getBytes()], base, { type: mime || mimeOf(base) }) });
    };
    for (const f of files) await take(f.name, () => fileBytes(f), f.type);
    return { sheets, attachments, notes };
  }
  const mimeOf = (n) => ({ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', txt: 'text/plain', csv: 'text/csv' })[(/\.([a-z0-9]+)$/i.exec(n) || [])[1] && /\.([a-z0-9]+)$/i.exec(n)[1].toLowerCase()] || 'application/octet-stream';
  I.openFiles = openFiles;

  /* ---------------------------------------------------------------- understanding a sheet */
  const looksNumber = (v) => { const n = parseNumber(v); return n !== null && /^[\s\d.,٫٬،\-+()٠-٩۰-۹a-z$€£﷼]*$/i.test(String(v)) && /\d/.test(latinDigits(String(v))); };
  /* content guessing never takes a plain 5-digit number for a date (amounts like 45000); a column the header calls a date may hold Excel day numbers */
  const looksDate = (v) => parseDate(v, false) !== null, looksDateLoose = (v) => parseDate(v) !== null;
  const looksEmail = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v).trim());
  const looksPhone = (v) => { const d = latinDigits(String(v)).replace(/[\s\-().+]/g, ''); return /^\d{7,15}$/.test(d) && !/[.,]/.test(String(v)) && !looksDate(v); };
  const share = (vals, fn) => (vals.length ? vals.filter(fn).length / vals.length : 0);

  function findHeaderRow(rows) {
    let best = -1, bestScore = 1;
    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const fields = new Set(); let texty = 0;
      rows[r].forEach((c) => { if (!c) return; if (!looksNumber(c) && !looksDate(c)) texty++; const b = bestField(c); if (b.field && b.score >= 20) fields.add(b.field); });
      const score = fields.size + (texty >= 2 ? 0.5 : 0);
      if (fields.size >= 2 && score > bestScore) { best = r; bestScore = score; }
    }
    return best;
  }

  const SHEET_HINT = { receivables: /customer|client|sales|receivable|invoice|income|عميل|عملاء|مبيعات|مدينون|فواتير|کلائنٹ/i, payables: /supplier|vendor|purchase|payable|bill|مورد|موردين|مشتريات|دائنون|سپلائر/i, expenses: /expense|expenditure|spend|cost|مصروف|مصروفات|اخراجات|خرچ/i, contacts: /contact|directory|address book|جهات|دليل|رابط/i, payments: /payment|receipt|collection|مدفوعات|دفعات|سندات|ادائیگی/i };

  /* the columns of a sheet: which field each one holds (by header first, then by what is inside) */
  function readColumns(rows, headerRow) {
    const head = headerRow >= 0 ? rows[headerRow] : [], data = rows.slice(headerRow + 1), width = Math.max(head.length, ...data.slice(0, 50).map((r) => r.length));
    const cols = []; for (let i = 0; i < width; i++) cols.push({ index: i, header: head[i] || '', field: null, score: 0 });
    /* headers: the best fit wins each field */
    const cands = []; cols.forEach((c) => { if (c.header) Object.keys(SYN).forEach((f) => { const s = fit(c.header, f); if (s > 0) cands.push({ c, f, s }); }); });
    cands.sort((a, b) => b.s - a.s || a.c.index - b.c.index);
    const usedF = new Set();
    cands.forEach((x) => { if (x.c.field || usedF.has(x.f)) return; x.c.field = x.f; x.c.score = x.s; usedF.add(x.f); });
    const colVals = (c) => data.slice(0, 200).map((r) => r[c.index]).filter((v) => v != null && v !== '');
    /* a header that says "amount" over text, or "date" over numbers, is not believed */
    cols.forEach((c) => {
      if (!c.field) return; const v = colVals(c); if (!v.length) return;
      if (['total', 'paid', 'balance'].includes(c.field) && share(v, looksNumber) < 0.5) { usedF.delete(c.field); c.field = null; }
      else if (['date', 'due'].includes(c.field) && share(v, looksDateLoose) < 0.5) { usedF.delete(c.field); c.field = null; }
    });
    /* columns whose header was not understood: look at what is in them */
    const free = cols.filter((c) => !c.field && colVals(c).length >= Math.max(1, Math.min(3, data.length * 0.3)));
    free.forEach((c) => {
      const v = colVals(c);
      if (!usedF.has('email') && share(v, looksEmail) > 0.6) { c.field = 'email'; usedF.add('email'); return; }
      if (!usedF.has('date') && share(v, looksDate) > 0.7) { c.field = 'date'; usedF.add('date'); return; }
      if (!usedF.has('phone') && share(v, looksPhone) > 0.7) { c.field = 'phone'; usedF.add('phone'); return; }
    });
    free.filter((c) => !c.field).forEach((c) => {
      const v = colVals(c);
      if (!usedF.has('total') && share(v, looksNumber) > 0.7 && v.some((x) => /[.,]\d/.test(x) || parseNumber(x) >= 100)) { c.field = 'total'; usedF.add('total'); return; }
      if (!usedF.has('contactName') && share(v, (x) => !looksNumber(x) && !looksDate(x) && /[^\d\s]/.test(x)) > 0.7 && new Set(v.map(norm)).size > 1) { c.field = 'contactName'; usedF.add('contactName'); return; }
    });
    return cols;
  }

  /* what the sheet is about */
  function kindOf(cols, sheetName, rows, headerRow) {
    const has = (f) => cols.some((c) => c.field === f), hdr = cols.map((c) => c.header).join(' | '), hint = (k) => SHEET_HINT[k].test(sheetName + ' ' + hdr);
    const amount = has('total') || has('balance') || has('paid'), contact = has('contactName');
    const sc = { contacts: 0, receivables: 0, payables: 0, expenses: 0, payments: 0 };
    if (!amount && (contact || has('phone') || has('email'))) sc.contacts += 30;
    if (amount && contact) { sc.receivables += 5; sc.payables += 5; }
    if (amount && has('category') && !contact) sc.expenses += 6;
    if (amount && !contact && !has('doc')) sc.expenses += 2;
    if (amount && has('doc') && (has('method') || has('bankRef') || has('receiptNo')) && !has('due') && !has('balance')) sc.payments += 12;
    Object.keys(sc).forEach((k) => { if (hint(k) && (amount || k === 'contacts')) sc[k] += 4; });
    /* receivable or payable by the words used */
    const rw = /customer|client|sales|receivable|عميل|عملاء|مبيعات|کلائنٹ|گاہک/i.test(hdr), pw = /supplier|vendor|purchase|payable|bill|مورد|مشتريات|سپلائر/i.test(hdr);
    if (amount && rw) sc.receivables += 3; if (amount && pw) sc.payables += 3;
    const t = cols.find((c) => c.field === 'type');
    if (t) { const v = rows.slice(headerRow + 1, headerRow + 100).map((r) => norm(r[t.index])).join(' '); if (/vendor|bill|supplier|purchase|مورد|مشتريات/.test(v)) sc.payables += 2; if (/invoice|customer|sales|فاتوره|مبيعات|عميل/.test(v)) sc.receivables += 2; }
    let best = 'receivables', top = -1; ['receivables', 'payables', 'expenses', 'payments', 'contacts'].forEach((k) => { if (sc[k] > top) { top = sc[k]; best = k; } });
    return top <= 0 ? null : best;
  }

  /* ---------------------------------------------------------------- turning rows into records */
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const KIND_WORDS = (v) => { const n = norm(v); if (/vendor|bill|supplier|purchase|payable|مورد|مشتريات|دائن|سپلائر/.test(n)) return 'payables'; if (/invoice|customer|sales|receivable|فاتوره|مبيعات|عميل|مدين|کلائنٹ/.test(n)) return 'receivables'; return ''; };
  const isTotalRow = (r) => { const first = r.find((c) => c !== ''); return first && /^(grand total|total|sub ?total|totals|المجموع|الاجمالي|اجمالي|ٹوٹل|کل)\b/.test(norm(first)) && r.filter((c) => c !== '').length <= 5; };

  const FIELD_LABEL = { doc: 'Invoice / bill no.', contactName: 'Client or supplier', total: 'Total', paid: 'Paid', balance: 'Balance', date: 'Date', due: 'Due date', status: 'Status', note: 'Note', category: 'Category', phone: 'Phone', email: 'Email', type: 'Type', extId: 'External ID', method: 'Method', bankRef: 'Bank reference', file: 'Attachment file', receiptNo: 'Receipt no.', by: 'Entered by' };
  I.FIELD_LABEL = FIELD_LABEL;

  /* analyse one sheet: what it is, what each column means, and what importing it would do. Nothing is changed here. */
  function analyzeSheet(sh, S, staged) {
    const rows = sh.rows, hr = findHeaderRow(rows);
    const cols = readColumns(rows, hr);
    const entity = kindOf(cols, sh.sheet || '', rows, hr);
    /* 12/05/2026: 12 May or Dec 5? Any date in the sheet with a part above 12 settles it for the whole sheet */
    ORDER = 'dmy'; { let dm = 0, md = 0; rows.slice(hr + 1, hr + 400).forEach((r) => r.forEach((c) => { const m = /^\s*(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}\s*$/.exec(latinDigits(String(c == null ? '' : c))); if (m) { if (+m[1] > 12) dm++; else if (+m[2] > 12) md++; } })); if (md > dm) ORDER = 'mdy'; }
    const out = { file: sh.file, sheet: sh.sheet, entity, headerRow: hr, columns: cols.filter((c) => c.header || c.field), rows: [], counts: { NEW: 0, UPDATE: 0, SKIP: 0, ERROR: 0 }, layout: cols.map((c) => ({ header: c.header, field: c.field })), contactsNew: 0 };
    if (!entity) { out.problem = 'I could not tell what this sheet holds. It needs at least a name or number column and an amount.'; return out; }
    const f = {}; cols.forEach((c) => { if (c.field) f[c.field] = c.index; });
    const get = (r, k) => (f[k] === undefined ? '' : String(r[f[k]] == null ? '' : r[f[k]]).trim());
    const data = rows.slice(hr + 1), st = S.state, seenKeys = new Set(), newContacts = new Map(), occ = new Map();
    /* lookups made once, so that a file of thousands of rows is checked in a moment */
    const idxCache = {}, indexOf = (kind) => idxCache[kind] || (idxCache[kind] = (() => { const ext = new Map(), doc = new Map(); st[kind].forEach((x) => { if (x.extId) ext.set(x.extId, x); const d = norm(x.doc); if (d) { if (!doc.has(d)) doc.set(d, []); doc.get(d).push(x); } }); return { ext, doc }; })());
    const payExt = new Set(st.payments.map((p) => p.extId).filter(Boolean)), byName = new Map(), byPhone = new Map();
    st.contacts.forEach((c) => { const n = norm(c.name); if (!byName.has(n)) byName.set(n, c); const ph = c.phone ? latinDigits(c.phone).replace(/\D/g, '') : ''; if (ph.length >= 7 && !byPhone.has(ph.slice(-9))) byPhone.set(ph.slice(-9), c); });
    const expExt = new Map(), expRef = new Map(), expNo = new Map();
    st.expenses.forEach((e) => { if (e.extId) expExt.set(e.extId, e); if (e.ref) expRef.set(e.ref + '|' + e.amount + '|' + e.date, e); if (e.no) expNo.set(e.no, e); });
    const findContact = (name, phone) => byName.get(norm(name)) || (phone ? (() => { const d = latinDigits(phone).replace(/\D/g, ''); return d.length >= 7 ? byPhone.get(d.slice(-9)) || null : null; })() : null);
    data.forEach((r, n) => {
      if (!r.some((c) => c !== '') || isTotalRow(r)) return;
      if (hr >= 0 && r.every((c, i) => !c || norm(c) === norm(rows[hr][i]))) return; /* a repeated header line */
      const line = hr + n + 2, v = {}; Object.keys(f).forEach((k) => { v[k] = get(r, k); });
      const row = { line, values: v, action: 'NEW', error: '', entity, raw: r };
      const err = (m) => { row.action = 'ERROR'; row.error = m; out.rows.push(row); out.counts.ERROR++; };
      /* a type column can say that this row is a bill and the next an invoice */
      let kind = entity; if ((entity === 'receivables' || entity === 'payables') && v.type) kind = KIND_WORDS(v.type) || entity; row.entity = kind;
      if (entity === 'contacts') {
        if (!v.contactName) return err('No name.');
        v.phone = v.phone || ''; const c = findContact(v.contactName, v.phone);
        row.contact = c || null;
        if (c) { const changed = (v.phone && v.phone !== c.phone) || (v.email && v.email !== c.email); row.action = changed ? 'UPDATE' : 'SKIP'; } else { const k = 'c:' + norm(v.contactName); if (seenKeys.has(k)) { row.action = 'SKIP'; } seenKeys.add(k); }
        v.kindWord = KIND_WORDS(v.type || '') === 'payables' || /supp|vend|مورد|سپلائر/i.test(v.type || '') ? 'supplier' : 'client';
      } else if (entity === 'expenses') {
        let amt = parseNumber(v.total !== '' ? v.total : v.balance !== '' ? v.balance : v.paid); if (amt !== null && amt < 0) amt = -amt;
        if (!(amt > 0)) return err('No amount.');
        v.amount = Math.round(amt * 100) / 100; v.date = (v.date && parseDate(v.date)) || S.today(); v.category = v.category || 'Other'; v.ref = v.receiptNo || v.doc || '';
        { /* two identical lines (two taxi rides, same day, same price) are two expenses: the 2nd, 3rd... get their own stable key */
          const base = [v.date, v.amount, norm(v.category), norm(v.note), norm(v.ref)].join('|'), nth = occ.get(base) || 0; occ.set(base, nth + 1);
          v.extId = v.extId || 'x-' + hash(nth ? base + '|#' + nth : base); }
        const ex = expExt.get(v.extId) || (v.ref && expRef.get(v.ref + '|' + v.amount + '|' + v.date)) || (v.doc && expNo.get(v.doc)) || undefined;
        row.existing = ex || null; if (ex) row.action = 'SKIP'; seenKeys.add(v.extId);
      } else if (entity === 'payments') {
        const amt = parseNumber(v.total !== '' ? v.total : v.paid); if (!(amt > 0)) return err('No amount.');
        const doc = v.doc || v.receiptNo; if (!doc) return err('No invoice or bill number to attach this payment to.');
        let rec = findRecord(st, doc, v.contactName, kind, indexOf), pend = rec ? S.pendingOf(rec.kind, rec.rec) : 0;
        if (!rec && staged) { /* the invoice is in another sheet of this same import */
          const sr = staged.find((x) => x.action === 'NEW' && x.values.doc && norm(x.values.doc) === norm(doc));
          if (sr) { row.targetRow = sr; rec = { kind: sr.entity, rec: { doc: sr.values.doc } }; pend = sr.values.total - (sr.paidBefore || 0); }
        }
        if (!rec) return err('No receivable or payable "' + doc + '" found. Import the invoices first (or together, in one go).');
        v.amount = Math.round(amt * 100) / 100; v.date = (v.date && parseDate(v.date)) || S.today(); v.method = /bank|transfer|wire|cheque|check|بنك|تحويل|شيك|بینک/i.test(v.method || '') ? 'Bank' : /wallet|stc|apple|mada|محفظ|والٹ/i.test(v.method || '') ? 'Mobile wallet' : 'Cash';
        { const base = [rec.kind, rec.rec.doc, v.date, v.amount, v.method, norm(v.bankRef)].join('|'), nth = occ.get(base) || 0; occ.set(base, nth + 1); v.extId = v.extId || 'p-' + hash(nth ? base + '|#' + nth : base); }
        row.target = rec; if (payExt.has(v.extId)) row.action = 'SKIP'; else if (v.amount > pend + 0.005) return err('The amount is more than the pending balance of ' + rec.rec.doc + '.'); seenKeys.add(v.extId);
      } else { /* receivables, payables */
        const total = parseNumber(v.total), bal = parseNumber(v.balance), paid = parseNumber(v.paid);
        let tot = total !== null ? total : (bal !== null && paid !== null ? bal + paid : bal);
        if (tot === null) return err('No amount.');
        if (!(tot > 0)) return err('The amount is zero or negative (a credit note?). Skipped.');
        v.total = Math.round(tot * 100) / 100;
        row.paidBefore = paid !== null && paid > 0 ? Math.min(paid, v.total) : (bal !== null && total !== null && bal < total ? Math.round((total - bal) * 100) / 100 : 0);
        if (!v.contactName) return err('No client or supplier name.');
        v.date = (v.date && parseDate(v.date)) || S.today(); v.due = (v.due && parseDate(v.due)) || v.date;
        v.extId = v.extId || 'i-' + hash([kind, norm(v.doc), norm(v.contactName), v.date, v.total].join('|'));
        const c = findContact(v.contactName, v.phone); row.contact = c || null;
        if (!c && !newContacts.has(norm(v.contactName))) newContacts.set(norm(v.contactName), 1);
        const ix = indexOf(kind), ex = ix.ext.get(v.extId) || (v.doc ? (ix.doc.get(norm(v.doc)) || []).find((x) => !c || x.contactId === c.id) : undefined);
        row.existing = ex || null;
        if (ex) { const same = Math.abs(ex.total - v.total) < 0.005 && (!v.date || ex.date === v.date) && (!v.due || ex.due === v.due); row.action = same ? 'SKIP' : 'UPDATE'; }
        const k = kind + ':' + norm(v.doc || v.extId) + ':' + norm(v.contactName); if (seenKeys.has(k)) return err('The same document number is in the file twice.'); seenKeys.add(k);
        row.entity = kind;
      }
      out.rows.push(row); out.counts[row.action]++;
    });
    out.contactsNew = newContacts.size;
    return out;
  }
  function findRecord(st, doc, contact, prefer, indexOf) {
    const d = norm(doc), n = norm(contact || '');
    for (const kind of prefer === 'payables' ? ['payables', 'receivables'] : ['receivables', 'payables']) {
      const list = indexOf ? (indexOf(kind).doc.get(d) || []) : st[kind].filter((x) => norm(x.doc) === d);
      const r = list.find((x) => !n || norm((st.contacts.find((c) => c.id === x.contactId) || {}).name || '') === n) || list[0];
      if (r) return { kind, rec: r };
    }
    return null;
  }

  /* ---------------------------------------------------------------- invoice and slip files: which record do they belong to? */
  const phrase = (s) => ' ' + norm(s) + ' ';
  function matchFiles(S, attachments, plan) {
    const used = new Set(), links = []; if (!attachments.length) return { links, unmatched: [] };
    const files = attachments.map((a) => ({ a, p: phrase(a.name.replace(/\.[^.]+$/, '')), base: norm(a.name) }));
    const find = (tokens, named) => {
      /* 1. the file named in the sheet, 2. a number from the record inside the file name */
      if (named) { const nn = norm(baseName(named)); const hit = files.find((x) => !used.has(x.a) && (x.base === nn || x.base.endsWith(nn) || nn.endsWith(x.base))); if (hit) return hit; }
      for (const t of tokens) { const pt = phrase(t); if (pt.trim().length < 3 || !/\d/.test(pt)) continue; const hit = files.find((x) => !used.has(x.a) && x.p.includes(pt)); if (hit) return hit; }
      return null;
    };
    const want = (coll, obj, tokens, named, lacks) => { if (!lacks) return; const hit = find(tokens.filter(Boolean), named); if (hit) { used.add(hit.a); links.push({ coll, obj, file: hit.a }); } };
    /* rows of the sheets in this import first (new records do not exist yet), then everything already in the app */
    (plan || []).forEach((sh) => sh.rows.forEach((r) => {
      if (r.action === 'ERROR') return;
      const v = r.values, named = v.file;
      if (r.entity === 'receivables' || r.entity === 'payables') want(r.entity, r, [v.doc], named, !(r.existing && r.existing.attachment));
      else if (r.entity === 'expenses') want('expenses', r, [v.ref, v.doc, v.receiptNo], named, !(r.existing && r.existing.invoice));
      else if (r.entity === 'payments') want('payments', r, [v.receiptNo, v.bankRef, v.doc], named, true);
    }));
    const st = S.state, lack = (planRows, o) => !planRows.some((r) => r.existing === o);
    const inPlan = (plan || []).reduce((a, sh) => a.concat(sh.rows), []);
    ['receivables', 'payables'].forEach((k) => st[k].forEach((o) => { if (!o.attachment && lack(inPlan, o) && S.visible(k).includes(o)) want(k, { existingObj: o }, [o.doc], '', true); }));
    st.expenses.forEach((o) => { if (!o.invoice && lack(inPlan, o)) want('expenses', { existingObj: o }, [o.no, o.ref], '', true); });
    st.payments.forEach((o) => { if (!o.slip) want('payments', { existingObj: o }, [o.no, o.ref || ''], '', true); });
    return { links, unmatched: files.filter((x) => !used.has(x.a)).map((x) => x.a.name) };
  }

  /* ---------------------------------------------------------------- the whole analysis, and the import */
  async function analyze(files, S) {
    const opened = await openFiles(files), plan = [];
    const first = opened.sheets.map((sh) => analyzeSheet(sh, S, null)), staged = [];
    first.forEach((a) => { if (a.entity === 'receivables' || a.entity === 'payables') a.rows.forEach((r) => staged.push(r)); });
    /* payments are read again once the invoices of the same import are known, and are applied last */
    opened.sheets.forEach((sh, i) => plan.push(first[i].entity === 'payments' ? analyzeSheet(sh, S, staged) : first[i]));
    plan.sort((a, b) => (a.entity === 'payments') - (b.entity === 'payments'));
    const m = matchFiles(S, opened.attachments, plan.filter((p) => p.entity));
    return { sheets: plan, links: m.links, unmatched: m.unmatched, attachments: opened.attachments.length, notes: opened.notes };
  }
  I.analyze = analyze; I.analyzeSheet = analyzeSheet;

  async function apply(result, S, toPdf) {
    const st = S.state, summary = { contacts: 0, receivables: 0, payables: 0, expenses: 0, payments: 0, updated: 0, skipped: 0, errors: 0, attached: 0, attachProblems: [] };
    const made = new Map(); /* row -> created object */
    const contactFor = (name, phone, email, kind) => {
      const n = norm(name); let c = st.contacts.find((x) => norm(x.name) === n);
      if (!c && phone) { const d = latinDigits(phone).replace(/\D/g, ''); if (d.length >= 7) c = st.contacts.find((x) => x.phone && latinDigits(x.phone).replace(/\D/g, '').slice(-9) === d.slice(-9)); }
      if (!c) { c = S.saveContact({ name: String(name).trim(), phone: phone || '', email: email || '', type: kind === 'payables' ? 'supplier' : 'client' }); summary.contacts++; }
      return c;
    };
    S.batch(() => {
      const order = ['contacts', 'receivables', 'payables', 'expenses', 'payments'];
      const sheets = result.sheets.filter((s) => s.entity).slice().sort((a, b) => order.indexOf(a.entity) - order.indexOf(b.entity));
      sheets.forEach((sh) => {
        const counts = { NEW: 0, UPDATE: 0, SKIP: 0, ERROR: 0 }, errors = [];
        sh.rows.forEach((r) => {
          const v = r.values; let act = r.action;
          try {
            if (act === 'ERROR') { errors.push({ line: r.line, error: r.error }); counts.ERROR++; summary.errors++; return; }
            if (r.entity === 'contacts') {
              if (act === 'NEW') { const c = S.saveContact({ name: v.contactName, phone: v.phone, email: v.email, type: v.kindWord, extId: v.extId || '' }); summary.contacts++; made.set(r, c); }
              else if (act === 'UPDATE') { const c = r.contact; S.saveContact({ id: c.id, name: c.name, phone: v.phone || c.phone, email: v.email || c.email, type: c.type, note: c.note }); summary.updated++; }
            } else if (r.entity === 'expenses') {
              if (act === 'NEW') { const e = S.addExpense({ amount: v.amount, category: v.category, date: v.date, note: v.note, ref: v.ref, extId: v.extId }); made.set(r, e); summary.expenses++; }
            } else if (r.entity === 'payments') {
              if (act === 'NEW') { const tg = r.targetRow ? { kind: r.targetRow.entity, rec: made.get(r.targetRow) } : r.target; if (!tg || !tg.rec) { errors.push({ line: r.line, error: 'The invoice for this payment was not created.' }); summary.errors++; return; } const p = S.addPayment(tg.kind, tg.rec.id, { amount: v.amount, date: v.date, method: v.method, note: v.note || '', ref: v.bankRef, extId: v.extId }); made.set(r, p); summary.payments++; }
            } else {
              const c = contactFor(v.contactName, v.phone, v.email, r.entity);
              if (act === 'NEW') {
                const rec = S.addRecord(r.entity, { contactId: c.id, total: v.total, doc: v.doc, date: v.date, due: v.due, note: v.note, extId: v.extId }); made.set(r, rec); summary[r.entity]++;
                if (r.paidBefore > 0) S.addPayment(r.entity, rec.id, { amount: r.paidBefore, date: v.date, method: 'Bank', note: 'Imported as already paid', extId: 'ip-' + rec.id });
              } else if (act === 'UPDATE') {
                const ex = r.existing, paid = S.paidOf(r.entity, ex.id);
                if (v.total < paid) { errors.push({ line: r.line, error: 'The new total is less than what was already paid.' }); counts.ERROR++; summary.errors++; return; }
                Object.assign(ex, { total: v.total, date: v.date || ex.date, due: v.due || ex.due, contactId: c.id }); if (v.doc) ex.doc = v.doc; if (!ex.extId) ex.extId = v.extId; summary.updated++;
              }
            }
            counts[act]++; if (act === 'SKIP') summary.skipped++;
          } catch (e) { errors.push({ line: r.line, error: e.message }); counts.ERROR++; summary.errors++; }
        });
        const batches = st.batches; batches.unshift({ id: S.uid(), at: new Date().toISOString(), entity: sh.entity, file: sh.file + (sh.sheet ? ' / ' + sh.sheet : ''), counts, errors: errors.slice(0, 50) }); st.batches = batches.slice(0, 50);
        /* the company's own column order, remembered for the export */
        const layout = sh.layout.filter((c) => c.header);
        if (layout.length) { st.profiles = (st.profiles || []).filter((p) => p.entity !== sh.entity).concat([{ entity: sh.entity, layout }]); }
      });
    });
    /* files: converted to PDF where possible, then attached */
    for (const link of result.links) {
      try {
        const target = link.obj.existingObj || made.get(link.obj) || link.obj.existing || (link.obj.target && null);
        if (!target) continue;
        const out = toPdf ? await toPdf(await link.file.get()) : null; if (!out) continue;
        if (link.coll === 'expenses') { target.invoice = out.data; target.invoiceName = out.name; }
        else if (link.coll === 'payments') { target.slip = out.data; target.slipName = out.name; }
        else { target.attachment = out.data; target.attachmentName = out.name; }
        summary.attached++;
      } catch (e) { summary.attachProblems.push(link.file.name + ': ' + e.message); }
    }
    S.save();
    return summary;
  }
  I.apply = apply;

  /* ---------------------------------------------------------------- export: the company's own columns */
  /* the value of one field of one record */
  function valueOf(entity, field, o, S, attFile) {
    const st = S.state;
    if (entity === 'contacts') return ({ contactName: o.name, type: o.type, phone: o.phone, email: o.email, note: o.note, extId: o.extId })[field] || '';
    if (field === 'file') return attFile ? attFile(entity, o) : '';
    if (entity === 'expenses') return ({ doc: o.no, receiptNo: o.ref, date: o.date, category: o.category, total: o.amount, status: o.status, note: o.note, by: S.personName(o.by), extId: o.extId })[field] ?? '';
    if (entity === 'payments') { const rec = st[o.kind].find((x) => x.id === o.recordId) || {}; return ({ receiptNo: o.no, doc: rec.doc, contactName: S.contactName(o.contactId), date: o.date, total: o.amount, paid: o.amount, method: o.method, bankRef: o.ref || '', note: o.note, type: o.kind === 'receivables' ? 'Received' : 'Paid', by: S.personName(o.by), extId: o.extId })[field] ?? ''; }
    const paid = S.paidOf(entity, o.id);
    return ({ doc: o.doc, contactName: S.contactName(o.contactId), date: o.date, due: o.due, total: o.total, paid, balance: Math.round((o.total - paid) * 100) / 100, status: S.statusOf(entity, o), note: o.note, extId: o.extId, type: entity === 'receivables' ? 'Invoice' : 'Bill', by: o.by ? S.personName(o.by) : '' })[field] ?? '';
  }
  const DEFAULT_LAYOUT = {
    contacts: [['Name', 'contactName'], ['Type', 'type'], ['Phone', 'phone'], ['Email', 'email'], ['Note', 'note']],
    receivables: [['Invoice no.', 'doc'], ['Client', 'contactName'], ['Date', 'date'], ['Due date', 'due'], ['Total', 'total'], ['Paid', 'paid'], ['Balance', 'balance'], ['Status', 'status'], ['Note', 'note']],
    payables: [['Bill no.', 'doc'], ['Supplier', 'contactName'], ['Date', 'date'], ['Due date', 'due'], ['Total', 'total'], ['Paid', 'paid'], ['Balance', 'balance'], ['Status', 'status'], ['Note', 'note']],
    expenses: [['Expense no.', 'doc'], ['Date', 'date'], ['Category', 'category'], ['Amount', 'total'], ['Status', 'status'], ['Note', 'note'], ['Receipt no.', 'receiptNo'], ['Entered by', 'by']],
    payments: [['Receipt no.', 'receiptNo'], ['Type', 'type'], ['Invoice / bill no.', 'doc'], ['Contact', 'contactName'], ['Date', 'date'], ['Amount', 'total'], ['Method', 'method'], ['Bank reference', 'bankRef'], ['Note', 'note'], ['Entered by', 'by']]
  };
  const ATT_HEADER = 'Attachment file';
  /* the sheet as rows: the columns the company used when it imported (same order), or our standard ones; an attachment column is always last */
  function exportRows(entity, S, attFile) {
    const prof = (S.state.profiles || []).find((p) => p.entity === entity && p.layout);
    let layout = prof ? prof.layout.slice() : DEFAULT_LAYOUT[entity].map(([header, field]) => ({ header, field }));
    if (entity === 'contacts') layout = layout.filter((c) => c.field !== 'file');
    if (!layout.some((c) => c.field === 'file') && entity !== 'contacts') layout.push({ header: ATT_HEADER, field: 'file' });
    const list = entity === 'contacts' ? S.state.contacts : entity === 'payments' ? S.state.payments : entity === 'expenses' ? S.visibleExpenses() : S.visible(entity);
    const rows = [layout.map((c) => c.header)];
    list.forEach((o) => rows.push(layout.map((c) => (c.field ? valueOf(entity, c.field, o, S, attFile) : ''))));
    return rows;
  }
  I.exportRows = exportRows; I.ENTITIES = ['receivables', 'payables', 'payments', 'expenses', 'contacts'];

  root.Importer = I;
  if (typeof module !== 'undefined' && module.exports) module.exports = I;
})(typeof window !== 'undefined' ? window : globalThis);
