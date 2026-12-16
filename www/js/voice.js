/* Voice search (the phone's speech recognition, in English, Urdu or Arabic) and forgiving name matching.
   Voice.listen(lang) -> Promise<string>. Voice.matches(text, query): every word of the query is somewhere in the text,
   ignoring case, accents, Arabic/Urdu letter variants and Arabic-Indic digits. */
(function (root) {
  'use strict';
  const CODE = { en: 'en-US', ur: 'ur-PK', ar: 'ar-SA' };
  const native = () => { const c = root.Capacitor; return c && c.isNativePlatform && c.isNativePlatform() && c.Plugins && c.Plugins.SpeechRecognition ? c.Plugins.SpeechRecognition : null; };
  const web = () => root.SpeechRecognition || root.webkitSpeechRecognition || null;
  const clean = (t) => String(t == null ? '' : t).replace(/[.,!?؟،。]+$/g, '').trim();

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6F0))
      .replace(/[ً-ٰٟـ]/g, '')                       /* Arabic marks and tatweel */
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/[ةہۃ]/g, 'ه').replace(/ک/g, 'ك').replace(/[یێ]/g, 'ي').replace(/[ھۂ]/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')   /* accents */
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  const matches = (text, query) => { const q = norm(query); if (!q) return true; const h = ' ' + norm(text) + ' '; return q.split(' ').every((w) => h.includes(w)); };

  const V = {
    norm, matches, busy: false,
    supported: () => !!native() || !!web(),
    stop() { try { if (V._r) V._r.stop(); } catch (e) { /* already stopped */ } },
    /* resolves to what was said ('' when nothing was heard); rejects with an Error whose message can be shown */
    async listen(lang) {
      const code = CODE[lang] || 'en-US', n = native();
      V.busy = true;
      try {
        if (n) {
          const a = await n.available().catch(() => ({ available: false })); if (!a.available) throw new Error('Voice search is not available on this phone.');
          const p = await n.requestPermissions().catch(() => null); if (p && p.speechRecognition === 'denied') throw new Error('Allow the microphone to use voice search.');
          const r = await n.start({ language: code, maxResults: 1, popup: true, partialResults: false, prompt: 'Say a name' });
          return clean(r && r.matches && r.matches[0]);
        }
        const R = web(); if (!R) throw new Error('Voice search is not available in this browser. Use the microphone on your keyboard instead.');
        return await new Promise((ok, no) => {
          const r = new R(); V._r = r; r.lang = code; r.interimResults = false; r.maxAlternatives = 1; let got = '', bad = null;
          r.onresult = (e) => { got = (e.results[0] && e.results[0][0] && e.results[0][0].transcript) || ''; };
          r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') bad = new Error('Allow the microphone to use voice search.'); else if (e.error === 'network') bad = new Error('Voice search needs an internet connection.'); else if (e.error === 'language-not-supported') bad = new Error('This phone cannot listen in that language.'); };
          r.onend = () => (bad ? no(bad) : ok(clean(got)));
          try { r.start(); } catch (e) { no(e); }
        });
      } finally { V.busy = false; }
    }
  };
  root.Voice = V; if (typeof module !== 'undefined' && module.exports) module.exports = V;
})(typeof window !== 'undefined' ? window : globalThis);
