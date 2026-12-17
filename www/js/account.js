/* Company accounts: the screens for creating a company, logging in with mobile + PIN, and managing staff. */
(function () {
  'use strict';
  window.AccountUI = function (h) {
    const { $, esc, modal, closeModal, toast, render, opts, fd } = h;
    const st = () => S.state;
    const acc = () => st().live.account;
    let phoneOnly = false; /* this visit: the person chose to open the data already stored on this phone (no account) */
    let mode = '';        /* '' = the first screen (login, or the PIN pad when logged in); otherwise login | signup | choose */
    let pending = null;   /* log-in details while the person chooses between two companies */
    let busy = false;
    let wantKeep = true;  /* the "keep me logged in" tick of the last log-in */

    const field = (name, label, attrs) => '<label>' + label + '</label><input name="' + name + '" ' + (attrs || '') + '>';
    const pinField = (name, label) => field(name, label, 'type="password" inputmode="numeric" maxlength="6" autocomplete="off"');
    const mobileField = (v) => field('mobile', 'Mobile number', 'type="tel" inputmode="tel" placeholder="05XXXXXXXX" autocomplete="tel" value="' + esc(v || '') + '"');
    const otpBlock = () => '<div class="otpbox"><button type="button" class="btn ghost sm" data-act="otp-send">Send a code by SMS</button>' +
      '<p class="muted otp-msg">A 6-digit code is sent to this mobile number to confirm that it is real.</p>' +
      field('otp', 'Code from the SMS', 'inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="6 digits"') + '</div>';
    const serverField = () => S.lockedServer ? '<input type="hidden" name="server" value="' + esc(S.lockedServer) + '">' : '<details class="adv"><summary>Server settings</summary>' + field('server', 'Server address', 'autocapitalize="off" autocorrect="off" value="' + esc(st().live.serverUrl) + '"') + '</details>';
    const link = (act, label) => '<button type="button" class="linkbtn" data-act="' + act + '">' + label + '</button>';
    const hasWork = () => ['contacts', 'receivables', 'payables', 'payments', 'expenses'].some((c) => st()[c].length);

    /* which screen the lock should show; null means the PIN pad */
    function screen(message) {
      const l = st().live;
      let m = mode;
      if (!m && acc() && !l.token) m = 'login';
      /* nobody is logged in with a company account: the first screen is the login page */
      if (!m && !acc() && !l.token && !phoneOnly) m = 'login';
      if (!m) return null;
      const note = '<div class="err" id="acc-msg">' + esc(message || '') + '</div>';
      const legacy = !acc() && (S.hasAdminPin() || st().localOnly || hasWork()); /* this phone already holds phone-only data */
      let body = '';
      if (m === 'login') {
        body = '<form data-submit="acc-login">' + mobileField(acc() ? '+' + acc().mobile : '') + pinField('pin', 'PIN (6 digits)') +
          '<label class="chk"><input type="checkbox" name="keep" checked> Keep me logged in on this phone</label><p class="muted keephint">Ticked: next time the app opens straight in. Not ticked: a one-time login, you log in again after closing the app.</p>' + serverField() +
          '<button class="btn wide">Log in</button></form>' + note +
          '<p class="muted center">Your user name is your mobile number. Your password is your 6-digit PIN. Staff: your admin gives you both. Forgot the PIN? Ask your admin to reset it.</p>' +
          '<div class="center">' + (acc() ? link('acc-forget', 'Remove this account from this phone') + ' ' : '') + link('acc-signup', 'Create company account') + '</div>' +
          (legacy ? '<div class="center">' + link('acc-local-open', 'Open the data already on this phone (no account)') + '</div>' : '');
      } else if (m === 'signup') {
        body = '<form data-submit="acc-signup">' + field('company', 'Company name') + field('name', 'Your name', 'autocomplete="name"') + mobileField() +
          field('email', 'E-mail', 'type="email" autocomplete="email" autocapitalize="off"') + otpBlock() + pinField('pin', 'Make a PIN (6 digits)') + pinField('pin2', 'Repeat the PIN') +
          (!acc() && hasWork() ? '<label class="chk"><input type="checkbox" name="carry"> Copy the records already on this phone into the new company</label>' : '') +
          serverField() + '<button class="btn wide">Create company</button></form>' + note +
          '<p class="muted center">You become the admin. Only you can add people to your company.</p><div class="center">' + link('acc-login', 'Log in instead') + '</div>';
      } else if (m === 'choose') {
        body = '<p class="center">Which company?</p>' + pending.choose.map((c) => '<button class="btn ghost wide" data-act="acc-pick" data-id="' + esc(c.orgId) + '">' + esc(c.company) + '</button>').join('') + note + '<div class="center">' + link('acc-login', 'Back') + '</div>';
      }
      return '<div class="lockbox"><h2>LedgerFlow</h2><p class="langask notr">Language · اللغة · زبان</p>' + I18n.picker() + body + '</div>';
    }

    const say = (t) => { const m = $('#acc-msg'); if (m) m.textContent = t; else if (t) toast(t, true); };
    function go(m) { mode = m; h.showLock(); }

    async function run(label, job) {
      if (busy) return;
      busy = true; say(label);
      try { await job(); } catch (e) { say(e.message || String(e)); } finally { busy = false; }
    }
    function finished(r) {
      if (!r) return say('');
      if (r.choose) { mode = 'choose'; return h.showLock(); }
      Keep.set(wantKeep); Keep.mark(); /* a one-time login is forgotten at the next fresh start */
      mode = ''; pending = null; h.afterSignIn();
    }
    /* this phone holds records the company does not have: first choice is to add them to the company, so nothing is lost */
    const confirmReplace = (isAdmin) => {
      if (isAdmin && confirm('This phone holds records that are not in the company yet. Add them to the company so that nothing is lost?')) return 'carry';
      return confirm('The records on this phone will be replaced by the company\'s records. A backup file of this phone\'s records is saved first. Continue?') ? 'replace' : false;
    };

    /* ---- sharing log-in details with a new person ---- */
    let shareText = '', shareTo = '';
    function shareDialog(person, pin, title) {
      shareTo = person.mobile;
      shareText = I18n.t('LedgerFlow login for ' + st().settings.company + '\nName: ' + person.name + '\nMobile: +' + person.mobile + '\nPIN: ' + pin + '\nOpen the LedgerFlow app, tap "Log in", and change your PIN under My account.');
      modal('<h3>' + esc(title) + '</h3><pre class="share">' + esc(shareText) + '</pre><p class="muted">The PIN is shown only now. Send it to this person only.</p>' +
        '<div class="btnrow"><button class="btn" data-act="acc-whatsapp">Send by WhatsApp</button><button class="btn ghost" data-act="acc-copy">Copy</button><button class="btn ghost" data-act="close">Done</button></div>');
    }
    function randomPin() {
      const a = new Uint32Array(1);
      for (;;) { crypto.getRandomValues(a); const p = String(a[0] % 1000000).padStart(6, '0'); if (!/^(\d)\1{5}$/.test(p) && p !== '123456' && p !== '654321') return p; }
    }
    const suggest = '<button type="button" class="linkbtn" data-act="free-pin">Make a PIN for me</button>';

    /* what the company's plan includes, and how to upgrade */
    function planCard() {
      const pl = Live.plan();
      if (!pl) { Live.loadPlan().then((x) => { if (x && h.render && location.hash.replace('#', '') === 'team') h.render(true); }); return ''; }
      if (!pl.plan.enabled) return ''; /* plans are not switched on: nothing to show */
      const p = pl.plan, prem = p.tier === 'premium';
      const feat = '<p class="muted">' + (prem ? 'Premium includes unlimited employees, import from Excel in the Sync Center and connecting the office computer.' : 'Premium adds unlimited employees, import from Excel in the Sync Center and connecting the office computer.') + '</p>';
      return '<div class="card"><div class="cardhead"><h3>Your plan</h3><span class="chip ' + (prem ? 'approved' : 'pending') + '">' + (prem ? 'Premium' : 'Free') + '</span></div>' +
        (prem ? (p.until ? '<p><b>' + esc(I18n.t('Premium until {0}').replace('{0}', p.until)) + '</b></p>' : '') + feat
          : '<p><b>' + esc(I18n.t('Employees: {0} of {1}').replace('{0}', pl.employees || 0).replace('{1}', p.employees)) + '</b></p>' + feat +
            (p.expired ? '<p class="muted">' + esc(I18n.t('Your Premium ended on {0}. Nothing was deleted: everyone can still log in and export.').replace('{0}', p.until)) + '</p>' : '') +
            (p.contact ? '<p><b>' + esc(I18n.t('To upgrade, contact: {0}').replace('{0}', p.contact)) + '</b></p>' : '<p><b>To upgrade, contact the LedgerFlow owner.</b></p>')) + '</div>';
    }
    function teamView() {
      return planCard() + '<div class="card"><h3>People</h3><p class="muted">Admins can open every screen. Staff get only what you switch on under Access. A blocked person is logged out and cannot log in.</p>' +
        st().team.map((m) => {
          const self = m.id === st().me;
          return '<div class="row"><div><b>' + esc(m.name) + (self ? ' (you)' : '') + '</b><small>' + (m.mobile ? '+' + esc(m.mobile) + ' · ' : '') + (m.role === 'admin' ? 'Admin' : 'Staff · ' + Object.keys(m.perm || {}).length + ' permissions') + '</small>' +
            (m.blocked ? '<span class="chip rejected">Blocked</span>' : '<span class="chip approved">Active</span>') + '</div><div class="mini col">' +
            '<button class="btn sm ghost" data-act="team-access" data-id="' + esc(m.id) + '">Access</button>' +
            (self ? '' : '<button class="btn sm ghost" data-act="team-pin" data-id="' + esc(m.id) + '">Reset PIN</button><button class="btn sm ghost danger" data-act="team-remove" data-id="' + esc(m.id) + '">Remove</button><button class="btn sm ghost" data-act="team-block" data-id="' + esc(m.id) + '">' + (m.blocked ? 'Unblock' : 'Block') + '</button>') + '</div></div>';
        }).join('') + '</div>' +
        '<div class="card"><h3>Add a person</h3><form data-submit="member">' + field('name', 'Name', 'placeholder="e.g. Ahmed Hassan"') + mobileField() + field('email', 'E-mail', 'type="email" autocapitalize="off"') + otpBlock() +
        '<div class="two"><div>' + pinField('pin', 'PIN (6 digits)') + suggest + '</div><div><label>Role</label><select name="role"><option value="member">Staff</option><option value="admin">Admin</option></select></div></div>' +
        '<label>Start with</label><select name="preset">' + opts(Object.keys(S.PRESETS).map((k) => ({ v: k, t: S.PRESETS[k].label })), 'field') + '</select>' +
        '<p class="muted">You can fine-tune every permission afterwards under Access. This needs internet.</p><button class="btn">Add person</button></form></div>';
    }
    const bioRow = () => !Bio.supported() ? '' : '<div class="row"><div><b>Face / fingerprint lock</b><small>' + (Bio.enabled() ? 'On. The app opens with your face or fingerprint instead of the PIN.' : 'Open the app with your face or fingerprint instead of the PIN.') + '</small></div>' +
      (Bio.enabled() ? '<button class="btn sm ghost" data-act="bio-off">Turn off</button>' : '<button class="btn sm" data-act="bio-on">Turn on</button>') + '</div>';
    function accountCard() {
      const a = acc(), u = S.user();
      const list = [].concat.apply([], S.PERMS.map((g) => g[1].filter((p) => S.can(p[0])).map((p) => p[1])));
      return '<div class="card"><h3>My account</h3><p><b>' + esc(u.name) + '</b> · ' + (u.role === 'admin' ? 'Admin' : 'Staff') + '</p>' +
        '<div class="row"><small>Company</small><span>' + esc(st().settings.company) + '</span></div><div class="row"><small>Mobile</small><span>+' + esc(a.mobile) + '</span></div>' +
        (u.email ? '<div class="row"><small>E-mail</small><span>' + esc(u.email) + '</span></div>' : '') +
        '<p class="muted">' + esc(u.role === 'admin' ? 'Full access to every screen and job.' : (list.join(', ') || 'No access yet. Ask the admin.')) + '</p>' +
        '<form data-submit="mypin"><div class="two"><div>' + pinField('cur', 'Current PIN') + '</div><div>' + pinField('pin', 'New PIN (6 digits)') + '</div></div><button class="btn">Change my PIN</button></form>' +
        bioRow() +
        '<div class="btnrow"><button class="btn ghost" data-act="signout">Lock</button><button class="btn ghost" data-act="acc-logout">Log out of company</button></div></div>';
    }

    const permsOf = (keys) => { const o = {}; keys.forEach((k) => { o[k] = 1; }); return o; };

    const actions = {
      'bio-on': () => Bio.enable(S.user().id, S.user().name).then(() => { Keep.set(true); Keep.mark(); render(); toast('Face / fingerprint lock is on.'); }).catch((e) => toast(e && e.name === 'NotAllowedError' ? 'The face or fingerprint check was cancelled.' : (e.message || String(e)), true)),
      'bio-off': () => { Bio.disable(); render(); toast('Face / fingerprint lock is off.'); },
      'acc-open': () => { phoneOnly = false; go('login'); },
      'acc-login': () => go('login'),
      'acc-signup': () => go('signup'),
      'otp-send': (el) => {
        const f = el.closest('form'), val = (n) => ((f.querySelector('[name="' + n + '"]') || {}).value || '').trim(), msg = f.querySelector('.otp-msg');
        if (!val('mobile')) return toast('Type the mobile number first.', true);
        el.disabled = true; msg.textContent = 'Sending…';
        Live.otpSend(val('server'), val('mobile')).then((r) => {
          if (r && r.required === false) { f.querySelector('.otpbox').hidden = true; return; } /* this server does not use codes */
          msg.textContent = 'The code was sent to ' + val('mobile') + '. It is valid for 10 minutes.';
          setTimeout(() => { el.disabled = false; el.textContent = 'Send the code again'; }, 30000);
        }).catch((e) => { msg.textContent = e.message; el.disabled = false; });
      },
      'acc-back': () => { mode = ''; if (S.signedIn()) { h.hideLock(); render(); } else h.showLock(); },
      'acc-local-open': () => { phoneOnly = true; mode = ''; h.showLock(); },
      'acc-relogin': () => { S.signOut(); go('login'); },
      'acc-forget': () => {
        const n = Live.unsent();
        if (!confirm(n ? n + ' change(s) on this phone were never sent to the server and would be lost. A backup file of this phone is saved first. Remove the account anyway?' : 'Remove this account and its records from this phone?')) return;
        if (n) Live.safety('forget');
        mode = ''; Bio.disable(); S.leaveAccount(); h.showLock();
      },
      'acc-pick': (el) => run('Logging in…', async () => finished(await Live.login(pending.server, Object.assign({}, pending.data, { orgId: el.dataset.id }), confirmReplace))),
      'acc-logout': () => {
        const waiting = Live.pendingCount();
        if (!confirm('Log out of ' + st().settings.company + ' on this phone? The company records are removed from this phone.' + (waiting ? ' ' + waiting + ' change(s) have not been sent yet.' : ''))) return;
        Live.logout().then((done) => { if (done === false) return; Bio.disable(); mode = ''; h.showLock(); toast('Logged out.'); }).catch((e) => toast(e.message, true));
      },
      'acc-whatsapp': () => h.openWhatsApp(shareTo, shareText),
      'acc-copy': () => { if (navigator.clipboard) navigator.clipboard.writeText(shareText).then(() => toast('Copied.'), () => toast('Select the text and copy it.', true)); else toast('Select the text and copy it.', true); }
    };

    const submits = {
      'acc-login': (f) => {
        const d = fd(f);
        if (!d.mobile.trim() || !/^\d{6}$/.test(d.pin)) return say('Enter your mobile number and 6-digit PIN.');
        wantKeep = !!d.keep; pending = { server: d.server, data: { mobile: d.mobile, pin: d.pin } };
        return run('Logging in…', async () => { const r = await Live.login(d.server, pending.data, confirmReplace); if (r && r.choose) pending.choose = r.choose; finished(r); });
      },
      'acc-signup': (f) => {
        const d = fd(f);
        if (!d.company.trim() || !d.name.trim() || !d.mobile.trim() || !d.email.trim()) return say('Fill in every box.');
        if (!/^\d{6}$/.test(d.pin)) return say('The PIN must be 6 digits.');
        if (d.pin !== d.pin2) return say('The two PINs do not match.');
        if (!acc() && hasWork() && !d.carry && !confirm('The records now on this phone will be removed, because the new company starts empty. Continue without copying them?')) return;
        wantKeep = true;
        return run('Creating your company…', async () => finished(await Live.signup(d.server, { company: d.company, name: d.name, mobile: d.mobile, email: d.email, pin: d.pin, otp: d.otp }, !!d.carry)));
      }
    };

    /* the team and PIN forms go to the server when this phone uses a company account */
    const overrides = {
      submits: {
        member: async (f) => {
          const d = fd(f);
          const r = await Live.addUser({ name: d.name, mobile: d.mobile, email: d.email, otp: d.otp, pin: d.pin, role: d.role, perm: permsOf((S.PRESETS[d.preset] || S.PRESETS.field).perm) });
          render(); shareDialog(r.user, d.pin, 'Person added');
        },
        access: async (f) => { const data = new FormData(f); await Live.updateUser(f.dataset.id, { role: data.get('role') || 'member', perm: permsOf(data.getAll('perm')) }); closeModal(); render(); toast('Access saved.'); },
        setpin: async (f) => { const d = fd(f), r = await Live.updateUser(f.dataset.id, { pin: d.pin }); render(); shareDialog(r.user, d.pin, 'PIN reset'); },
        mypin: async (f) => { const d = fd(f); await Live.changePin(d.cur, d.pin); f.reset(); toast('Your PIN was changed.'); }
      },
      actions: {
        'team-pin': (el) => {
          const m = st().team.find((x) => x.id === el.dataset.id); if (!m) return;
          modal('<h3>Reset PIN · ' + esc(m.name) + '</h3><form data-submit="setpin" data-id="' + esc(m.id) + '">' + pinField('pin', 'New PIN (6 digits)') + suggest +
            '<p class="muted">Their phone is logged out and they log in again with the new PIN.</p><div class="btnrow"><button class="btn">Save PIN</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>');
        },
        'team-block': (el) => {
          const m = st().team.find((x) => x.id === el.dataset.id); if (!m) return;
          const block = !m.blocked;
          if (block && !confirm('Block ' + m.name + '? They are logged out and cannot log in.')) return;
          Live.updateUser(m.id, { blocked: block }).then(() => { render(); toast(m.name + (block ? ' is blocked.' : ' is unblocked.')); }).catch((e) => toast(e.message, true));
        },
        'team-remove': (el) => {
          const m = st().team.find((x) => x.id === el.dataset.id); if (!m) return;
          if (!confirm('Remove ' + m.name + ' from your team? They are logged out and can no longer log in. Their old entries stay in your records, still under their name.')) return;
          Live.removeUser(m.id).then(() => { S.reassignFrom(m.id); S.saveQuiet(); render(); toast(m.name + ' was removed.'); }).catch((e) => toast(e.message, true));
        },
        'free-pin': (el) => { const f = el.closest('form'), i = f && f.querySelector('[name="pin"]'); if (!i) return; i.type = 'text'; i.value = randomPin(); }
      }
    };

    /* adds our actions and forms to the app's, keeping the old behaviour for phones without an account */
    function install(appActions, appSubmits) {
      Object.assign(appActions, actions); Object.assign(appSubmits, submits);
      [[appActions, overrides.actions], [appSubmits, overrides.submits]].forEach(([target, extra]) => Object.keys(extra).forEach((k) => {
        const old = target[k];
        target[k] = (el) => (acc() ? extra[k](el) : old(el));
      }));
    }

    return { screen, install, teamView, planCard, accountCard, expired: () => { mode = 'login'; h.showLock('Please log in again.'); }, reset: () => { mode = ''; } };
  };
})();
