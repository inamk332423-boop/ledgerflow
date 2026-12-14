/* Languages: English, Urdu, Arabic. The app is written in English; every piece of text that reaches the screen is
   translated here from a dictionary (www/js/i18n-data.js), so a new screen only needs its sentences added there.
   Keys may hold {0} {1} ... placeholders for names and numbers. Text that is not in the dictionary stays in English. */
(function () {
  'use strict';
  const LANGS = { en: { label: 'English', dir: 'ltr' }, ur: { label: 'اردو', dir: 'rtl' }, ar: { label: 'العربية', dir: 'rtl' } };
  const KEY = 'lf_lang';
  const DICT = {}; /* lang -> { english text: translation } */
  const exact = {}, rules = {}; /* per language: Map of exact text, list of [regex, template] */
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 1, PRE: 0 };
  let lang = 'en', missing = null;

  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function guess() {
    const n = ((typeof navigator !== 'undefined' && navigator.language) || 'en').slice(0, 2).toLowerCase();
    return LANGS[n] ? n : 'en';
  }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function build(l) {
    const d = DICT[l] || {}; exact[l] = new Map(); rules[l] = [];
    Object.keys(d).forEach((k) => {
      if (!/\{\d+\}/.test(k)) { exact[l].set(k, d[k]); return; }
      const order = [];
      const src = '^' + k.split(/(\{\d+\})/).map((p) => { const m = /^\{(\d+)\}$/.exec(p); if (m) { order.push(+m[1]); return '([\\s\\S]+?)'; } return esc(p); }).join('') + '$';
      rules[l].push([new RegExp(src), order, d[k], k.length]);
    });
    rules[l].sort((a, b) => b[3] - a[3]); /* the most specific sentence first */
  }

  /* translate one piece of text; leading and trailing spaces are kept */
  function t(text) {
    if (typeof text !== 'string' || lang === 'en') return text;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text); const core = m[2];
    if (!core) return text;
    if (!exact[lang]) build(lang);
    let out = exact[lang].get(core);
    if (out === undefined) {
      for (const [re, order, tpl] of rules[lang]) {
        const r = re.exec(core); if (!r) continue;
        out = tpl.replace(/\{(\d+)\}/g, (_, i) => { const at = order.indexOf(+i); return at < 0 ? '' : t(r[at + 1]); });
        break;
      }
    }
    if (out === undefined) { if (missing && /[A-Za-z]{2}/.test(core)) missing.add(core); return text; }
    return m[1] + out + m[3];
  }

  /* ---- the screen: text nodes and a few attributes ---- */
  const nodes = new WeakMap(); /* node -> { src, out } */
  const attrs = new WeakMap(); /* element -> { attr: { src, out } } */
  const skipEl = (el) => !el || SKIP[el.nodeName] || (el.closest && el.closest('.notr'));
  function doText(n) {
    if (skipEl(n.parentNode)) return;
    const rec = nodes.get(n);
    const src = rec && n.data === rec.out ? rec.src : n.data;
    const out = lang === 'en' ? src : t(src);
    if (out !== n.data) n.data = out;
    nodes.set(n, { src, out });
  }
  function doAttrs(el) {
    if (skipEl(el)) return;
    let rec = attrs.get(el);
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const cur = el.getAttribute(a); const r = rec && rec[a];
      const src = r && cur === r.out ? r.src : cur;
      const out = lang === 'en' ? src : t(src);
      if (out !== cur) el.setAttribute(a, out);
      if (!rec) rec = {}; rec[a] = { src, out };
    }
    if (rec) attrs.set(el, rec);
    if (el.nodeName === 'INPUT' && (el.type === 'button' || el.type === 'submit')) { /* a button's caption lives in value */
      const cur = el.value; const r = rec && rec.value; const src = r && cur === r.out ? r.src : cur; const out = lang === 'en' ? src : t(src);
      if (out !== cur) el.value = out; rec = rec || {}; rec.value = { src, out }; attrs.set(el, rec);
    }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    if (skipEl(root)) return;
    doAttrs(root);
    for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  }
  let obs = null;
  function watch() {
    if (obs || typeof MutationObserver === 'undefined') return;
    obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  function apply() {
    if (typeof document === 'undefined') return;
    const dir = LANGS[lang].dir;
    document.documentElement.lang = lang; document.documentElement.dir = dir;
    document.body.classList.toggle('rtl', dir === 'rtl'); document.body.setAttribute('data-lang', lang);
    if (obs) obs.takeRecords();
    walk(document.body);
    document.title = t('LedgerFlow');
    document.querySelectorAll('[data-lang]').forEach((b) => { if (b.tagName === 'BUTTON') b.classList.toggle('on', b.dataset.lang === lang); });
  }
  function set(l) {
    if (!LANGS[l]) return;
    lang = l; try { localStorage.setItem(KEY, l); } catch (e) { /* private mode: the choice lasts until the page closes */ }
    apply();
    if (api.onChange) api.onChange(l);
  }

  /* the three-button chooser used on the login page, the lock screen and Settings */
  function picker() {
    return '<div class="langs notr" role="group" aria-label="Language / اللغة / زبان">' +
      ['en', 'ur', 'ar'].map((l) => '<button type="button" class="langbtn' + (l === lang ? ' on' : '') + '" data-lang="' + l + '" lang="' + l + '">' + LANGS[l].label + '</button>').join('') + '</div>';
  }
  function add(l, words) { DICT[l] = Object.assign(DICT[l] || {}, words); delete exact[l]; }

  const api = { LANGS, t, set, picker, add, apply, get lang() { return lang; }, get dir() { return LANGS[lang].dir; }, onChange: null,
    collect(on) { missing = on ? new Set() : null; return { list: () => Array.from(missing || []) }; } };
  window.I18n = api;

  function init() {
    lang = LANGS[saved()] ? saved() : guess();
    const nativeConfirm = window.confirm && window.confirm.bind(window), nativeAlert = window.alert && window.alert.bind(window);
    if (nativeConfirm) window.confirm = (m) => nativeConfirm(t(String(m)));
    if (nativeAlert) window.alert = (m) => nativeAlert(t(String(m)));
    document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button[data-lang]'); if (b) { e.preventDefault(); set(b.dataset.lang); } });
    watch(); apply();
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init(); }
})();
