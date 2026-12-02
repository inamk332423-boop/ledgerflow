/* Helpers that read a receipt photo's text and clean phone numbers for WhatsApp. Pure functions, also tested in Node. */
(function (root) {
  'use strict';

  const toNum = (s) => parseFloat(String(s).replace(/,/g, ''));
  const numbersIn = (line) => {
    const out = [], re = /(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g; let m;
    while ((m = re.exec(line))) {
      const before = line[m.index - 1], after = line[m.index + m[0].length];
      if (before === '/' || after === '/' || before === ':' || after === ':') continue; /* part of a date or a time */
      const v = toNum(m[0]);
      if (v > 0 && v < 10000000) out.push({ v, dec: /\.\d{1,2}$/.test(m[0]) });
    }
    return out;
  };

  /* The amount to pay on a receipt. sure=false means only a best guess. */
  function findAmount(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const skip = /sub\s*-?\s*total|vat|tax|discount|qty|quantity|items?\b|cash|tender|change|received|rate/i;
    const tiers = [/grand\s*total|total\s*(amount\s*)?(due|payable|incl|inc|with)|amount\s*(due|payable)|net\s*(amount|total|payable)|balance\s*due|to\s*pay/i, /\btotal\b/i, /amount|paid|payable|sar|sr\b|ريال/i];
    for (let t = 0; t < tiers.length; t++) {
      for (let i = 0; i < lines.length; i++) {
        if (!tiers[t].test(lines[i]) || (t > 0 && skip.test(lines[i]) && !/grand/i.test(lines[i]))) continue;
        let n = numbersIn(lines[i]);
        if (!n.length && lines[i + 1]) n = numbersIn(lines[i + 1]);
        const dec = n.filter((x) => x.dec);
        const pick = (dec.length ? dec : n).slice().sort((a, b) => b.v - a.v)[0];
        if (pick && (dec.length || t < 2)) return { value: pick.v, sure: t < 2 };
      }
    }
    let best = null;
    lines.filter((l) => !skip.test(l)).forEach((l) => numbersIn(l).filter((x) => x.dec).forEach((x) => { if (!best || x.v > best) best = x.v; }));
    return best ? { value: best, sure: false } : null;
  }

  /* The date printed on the receipt, as YYYY-MM-DD. Never a future date. */
  function findDate(text, today) {
    const now = today ? new Date(today + 'T00:00:00') : new Date(), s = String(text || '');
    const ok = (y, m, d) => {
      if (y < 100) y += 2000;
      const dt = new Date(y, m - 1, d);
      if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
      if (dt > now || now - dt > 3 * 365 * 864e5) return null;
      return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    };
    let m, re = /\b(20\d{2})[-\/.](\d{1,2})[-\/.](\d{1,2})\b/g;
    while ((m = re.exec(s))) { const r = ok(+m[1], +m[2], +m[3]); if (r) return r; }
    re = /\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})\b/g;
    while ((m = re.exec(s))) { const r = ok(+m[3], +m[2], +m[1]); if (r) return r; }
    return '';
  }

  /* The invoice or receipt number printed by the shop (optional extra). */
  function findDocNo(text) {
    const re = /(?:invoice|inv|receipt|bill|order|ref)\s*(?:no|number|num|#)?\s*[:.#-]?\s*([A-Z0-9][A-Z0-9\-\/]{3,24})/gi; let m;
    while ((m = re.exec(String(text || '')))) { if ((m[1].match(/\d/g) || []).length >= 3) return m[1]; }
    return '';
  }

  /*
    The number WhatsApp needs: country code and digits only, no +, no leading zeros.
    Accepts 0501234567, 501234567, +966 50 123 4567, 00966501234567, +966 (0)50 123 4567.
    Returns '' when it cannot be a real number.
  */
  function waNumber(phone, countryCode) {
    const cc = String(countryCode || '966').replace(/\D/g, '') || '966';
    let raw = String(phone || '').trim();
    if (!raw) return '';
    const plus = /^\+/.test(raw);
    raw = raw.replace(/\(0\)/g, ''); /* +966 (0)50 ... */
    let d = raw.replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    else if (!plus) {
      if (d.startsWith('0')) d = cc + d.replace(/^0+/, '');
      else if (!(d.startsWith(cc) && d.length >= cc.length + 8)) d = cc + d;
    }
    if (d.startsWith(cc + '0')) d = cc + d.slice(cc.length).replace(/^0+/, ''); /* +966 050... */
    if (d.length < 9 || d.length > 15) return '';
    if (cc === '966' && d.startsWith('966') && d.length !== 12) return '';
    return d;
  }

  const api = { findAmount, findDate, findDocNo, waNumber };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Scan = api;
})(typeof window !== 'undefined' ? window : globalThis);
