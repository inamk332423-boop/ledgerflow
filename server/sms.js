/*
  Sends the 6-digit codes that confirm a mobile number.
  Twilio:  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and either TWILIO_FROM (a number or sender id) or TWILIO_MESSAGING_SERVICE_SID.
  Testing: SMS_DRIVER=file with SMS_FILE=/path/to/log writes each message to that file instead of sending it. Never use this live.
  With neither set, codes are switched off and the server behaves as before.
*/
'use strict';
const fs = require('node:fs');

module.exports = function makeSms(env = process.env, fetchFn = globalThis.fetch) {
  if (env.SMS_DRIVER === 'file' && env.SMS_FILE) {
    return { enabled: true, async send(to, body) { fs.appendFileSync(env.SMS_FILE, JSON.stringify({ to, body }) + '\n'); } };
  }
  const sid = env.TWILIO_ACCOUNT_SID, token = env.TWILIO_AUTH_TOKEN, from = env.TWILIO_FROM, svc = env.TWILIO_MESSAGING_SERVICE_SID;
  if (!(sid && token && (from || svc))) return { enabled: false, async send() { throw new Error('SMS is not set up on this server.'); } };
  return {
    enabled: true,
    async send(to, body) { /* to = digits with the country code, no + */
      const form = new URLSearchParams({ To: '+' + to, Body: body });
      if (svc) form.set('MessagingServiceSid', svc); else form.set('From', from);
      const r = await fetchFn('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error('The SMS service refused the message' + (j.code ? ' (code ' + j.code + ')' : '') + '.'); }
    }
  };
};
