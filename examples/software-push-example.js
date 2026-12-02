/*
  Example: how YOUR accounting software talks to the LedgerFlow sync server.
  It needs only an HTTP client. This file uses Node 18+ (global fetch), but the same calls work from PHP, Python, C#, Java...

  Run:  SERVER=https://your-server TOKEN=your-connector-token node examples/software-push-example.js
  Get a token: in the app, More > Live Sync > Add a device > Office computer, then
               curl -X POST $SERVER/api/pair -H "Content-Type: application/json" -d '{"code":"ABCD-1234","name":"Accounting system"}'
  The answer contains "token". Keep it secret; it works like a password.
*/
const SERVER = (process.env.SERVER || 'http://localhost:8787').replace(/\/$/, '');
const TOKEN = process.env.TOKEN;
if (!TOKEN) { console.log('Set TOKEN first (see the comment at the top of this file).'); process.exit(1); }

async function call(method, url, body) {
  const r = await fetch(SERVER + url, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(url + ': ' + (j.error || r.status));
  return j;
}

/* Rule of thumb: id = "x-" + your own record id. The same id every time means "update that record". */
const id = (yourId) => 'x-' + yourId;

(async () => {
  // 1) send a customer, an invoice and a payment from your system
  const today = new Date().toISOString().slice(0, 10);
  const res = await call('POST', '/api/push', { changes: [
    { coll: 'contacts', id: id('CUST-1001'), baseRev: 0, data: { id: id('CUST-1001'), name: 'Example Trading Co', phone: '+966500000000', email: '', type: 'client', note: '', extId: 'CUST-1001' } },
    { coll: 'receivables', id: id('INV-5001'), baseRev: 0, data: { id: id('INV-5001'), doc: 'INV-5001', contactId: id('CUST-1001'), total: 2500, date: today, due: today, note: '', assignee: 'admin', extId: 'INV-5001' } },
    { coll: 'payments', id: id('PAY-9001'), baseRev: 0, data: { id: id('PAY-9001'), kind: 'receivables', recordId: id('INV-5001'), contactId: id('CUST-1001'), amount: 1000, date: today, method: 'Bank', ref: 'TRX-12345', no: 'PAY-9001', note: '', by: 'accounting', extId: 'PAY-9001' } }
  ] });
  res.results.forEach((r) => console.log(r.coll, r.id, '->', r.status, r.reason || ('rev ' + r.rev)));

  // 2) read what the phones changed since last time. Save "seq" and send it back next time as ?since=
  let since = Number(process.env.SINCE || 0);
  for (;;) {
    const page = await call('GET', '/api/state?since=' + since + '&limit=200');
    page.changes.filter((c) => ['contacts', 'receivables', 'payables', 'payments'].includes(c.coll)).forEach((c) => console.log('changed on a phone:', c.coll, c.id, JSON.stringify(c.data).slice(0, 90)));
    since = page.seq; if (!page.more) break;
  }
  console.log('Next time start from since =', since);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
