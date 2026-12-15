/* Staying logged in, and unlocking with a face or fingerprint.
   Keep: "keep me logged in" (opens straight in next time) or a one-time login (the next fresh start asks to log in again).
   Bio: the phone's own Face ID / fingerprint check (native in the Android app, WebAuthn in the browser). It unlocks the sign-in that is
   already kept on this phone; the face or finger never leaves the phone and no PIN is stored by it. */
(function (root) {
  'use strict';
  const ls = () => { try { return root.localStorage; } catch (e) { return null; } };
  const ss = () => { try { return root.sessionStorage; } catch (e) { return null; } };
  const get = (s, k) => { try { return s && s.getItem(k); } catch (e) { return null; } };
  const put = (s, k, v) => { try { if (s) { if (v == null) s.removeItem(k); else s.setItem(k, v); } } catch (e) { /* private mode */ } };

  const Keep = {
    /* 'keep' (ticked), 'once' (not ticked) or 'legacy' (signed in before this existed: stays as it was, with the PIN pad) */
    mode() { const v = get(ls(), 'lf_keep'); return v === '1' ? 'keep' : v === '0' ? 'once' : 'legacy'; },
    set(keep) { put(ls(), 'lf_keep', keep ? '1' : '0'); },
    mark() { put(ss(), 'lf_sess', '1'); },       /* this window/app session has logged in */
    marked() { return get(ss(), 'lf_sess') === '1'; },
    /* what to do when the app starts and a company sign-in is stored: forget | face | resume | pad */
    startup(hasToken, bioOn) {
      if (!hasToken) return 'none';
      const m = Keep.mode();
      if (m === 'once' && !Keep.marked()) return 'forget';
      if (m === 'keep') return bioOn ? 'face' : 'resume';
      return 'pad';
    },
    /* after being away: with a kept login and no face lock the app is not locked again */
    relock(bioOn) { return Keep.mode() !== 'keep' || !!bioOn; }
  };

  const b64 = (buf) => btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const native = () => { const c = root.Capacitor; return c && c.isNativePlatform && c.isNativePlatform() && c.Plugins && c.Plugins.NativeBiometric ? c.Plugins.NativeBiometric : null; };
  const rnd = (n) => root.crypto.getRandomValues(new Uint8Array(n));
  const rec = () => { try { return JSON.parse(get(ls(), 'lf_bio') || 'null'); } catch (e) { return null; } };

  const Bio = {
    enabled: () => !!rec(),
    userId: () => (rec() || {}).user || '',
    /* worth showing the option at all */
    supported: () => !!native() || !!(root.PublicKeyCredential && root.isSecureContext),
    async available() {
      const n = native();
      if (n) { try { return !!(await n.isAvailable()).isAvailable; } catch (e) { return false; } }
      try { return !!(root.PublicKeyCredential && root.isSecureContext && await root.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; }
    },
    /* turns it on for this person; the phone asks for the face or finger once, to prove it works */
    async enable(userId, name) {
      if (!(await Bio.available())) throw new Error('This phone has no face or fingerprint lock set up. Turn one on in the phone settings first.');
      const n = native();
      if (n) { await n.verifyIdentity({ reason: 'Turn on the face / fingerprint lock', title: 'LedgerFlow' }); put(ls(), 'lf_bio', JSON.stringify({ mode: 'native', user: userId })); return true; }
      const cred = await root.navigator.credentials.create({ publicKey: {
        challenge: rnd(32), rp: { name: 'LedgerFlow' }, user: { id: rnd(16), name: name || 'user', displayName: name || 'user' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
      if (!cred) throw new Error('The face or fingerprint lock was not set up.');
      put(ls(), 'lf_bio', JSON.stringify({ mode: 'web', user: userId, id: b64(cred.rawId) })); return true;
    },
    disable() { put(ls(), 'lf_bio', null); },
    /* true when the phone confirmed the person's face or finger */
    async verify() {
      const r = rec(); if (!r) return false;
      try {
        if (r.mode === 'native') { const n = native(); if (!n) return false; await n.verifyIdentity({ reason: 'Unlock LedgerFlow', title: 'LedgerFlow' }); return true; }
        const a = await root.navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: unb64(r.id) }], userVerification: 'required', timeout: 60000 } });
        return !!a;
      } catch (e) { return false; }
    }
  };

  root.Keep = Keep; root.Bio = Bio;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Keep, Bio };
})(typeof window !== 'undefined' ? window : globalThis);
