'use strict';
/*
  MongoDB storage (for example a free MongoDB Atlas cluster). Used when MONGODB_URI is set.
  The data lives in the cloud, so the server itself keeps no files and can be restarted or moved freely.

  Collections: meta, docs, devices, codes, conflicts, events. Every write that matters happens inside a
  transaction (Atlas supports them). Every write batch also bumps the one "seq" counter document, so two
  batches that run at the same moment conflict and one is retried: that is what keeps the "payment cannot
  be above the pending balance" rule safe even with several server copies running.
*/
const now = () => new Date().toISOString();

module.exports = function mongoStore({ driver, uri, dbName }) {
  let client, db;
  const col = (n) => db.collection(n);
  const doc = (r) => (r ? { coll: r.coll, id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, by: r.by, data: r.data } : null);
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* build(session): the same methods, all running inside one transaction when a session is given */
  const build = (session) => {
    const opt = () => (session ? { session } : {});
    const store = {
    name: 'mongodb',
    where: '',

    async metaGet(k) { const r = await col('meta').findOne({ _id: k }, opt()); return r ? r.v : null; },
    async metaSet(k, v) { await col('meta').updateOne({ _id: k }, { $set: { v } }, { upsert: true, ...opt() }); },
    async seqNow() { const r = await col('meta').findOne({ _id: 'seq' }, opt()); return r ? Number(r.v) : 0; },
    async nextSeq() {
      const r = await col('meta').findOneAndUpdate({ _id: 'seq' }, { $inc: { v: 1 } }, { upsert: true, returnDocument: 'after', ...opt() });
      return Number((r && r.value !== undefined ? r.value : r).v); /* driver 5 returns {value}, driver 6+ returns the document */
    },

    async getDoc(coll, id) { return doc(await col('docs').findOne({ coll, id }, opt())); },
    async putDoc(coll, id, data, deviceId, deleted) {
      const ex = await col('docs').findOne({ coll, id }, opt());
      const rev = (ex ? ex.rev : 0) + 1, seq = await store.nextSeq();
      await col('docs').updateOne({ coll, id }, { $set: { rev, seq, deleted: !!deleted, data, by: deviceId, upd: now() } }, { upsert: true, ...opt() });
      return { rev, seq };
    },
    async paidSum(recordId, exceptId) {
      const rows = await col('docs').find({ coll: 'payments', deleted: false, 'data.recordId': recordId, id: { $ne: exceptId || '' } }, opt()).toArray();
      return rows.reduce((a, r) => a + (Number(r.data.amount) || 0), 0);
    },
    async numberTaken(coll, field, id, value) { return !!(await col('docs').findOne({ coll, id: { $ne: id }, ['data.' + field]: value }, opt())); },
    async numbersWithPrefix(coll, field, prefix) {
      const rows = await col('docs').find({ coll, ['data.' + field]: { $regex: '^' + escapeRe(prefix) } }, opt()).toArray();
      return rows.map((r) => String(r.data[field]));
    },
    async docsSince(since, limit) { return (await col('docs').find({ seq: { $gt: since } }, opt()).sort({ seq: 1 }).limit(limit).toArray()).map(doc); },

    async adminExists() { return !!(await col('devices').findOne({ role: 'admin', revoked: false }, opt())); },
    async insertDevice(d) { await col('devices').insertOne({ _id: d.id, name: d.name, kind: d.kind, role: d.role, tokenHash: d.tokenHash, created: now(), lastSeen: now(), revoked: false }, opt()); },
    async deviceByToken(hash) {
      const d = await col('devices').findOne({ tokenHash: hash, revoked: false }, opt()); if (!d) return null;
      await col('devices').updateOne({ _id: d._id }, { $set: { lastSeen: now() } }, opt());
      return { id: d._id, name: d.name, kind: d.kind, role: d.role, created: d.created, lastSeen: d.lastSeen, revoked: false };
    },
    async listDevices() { return (await col('devices').find({}, opt()).sort({ created: 1 }).toArray()).map((d) => ({ id: d._id, name: d.name, kind: d.kind, role: d.role, created: d.created, lastSeen: d.lastSeen, revoked: !!d.revoked })); },
    async revokeDevice(id) { await col('devices').updateOne({ _id: id }, { $set: { revoked: true } }, opt()); },

    async insertCode(c) { await col('codes').insertOne({ _id: c.code, kind: c.kind, role: c.role, expires: c.expires, used: false, createdBy: c.createdBy }, opt()); },
    async takeCode(code) { /* the used flag is flipped in the same step it is checked, so a code can never work twice */
      const r = await col('codes').findOneAndUpdate({ _id: code, used: false }, { $set: { used: true } }, { returnDocument: 'before', ...opt() });
      const c = r && r.value !== undefined ? r.value : r; if (!c) return null;
      return { code: c._id, kind: c.kind, role: c.role, expires: c.expires };
    },

    async insertConflict(c) { await col('conflicts').insertOne({ _id: c.id, coll: c.coll, docId: c.docId, mine: c.mine, theirs: c.theirs, device: c.device, at: now(), resolved: false }, opt()); },
    async listConflicts() { return (await col('conflicts').find({ resolved: false }, opt()).sort({ at: 1 }).toArray()).map((r) => ({ id: r._id, coll: r.coll, docId: r.docId, mine: r.mine, theirs: r.theirs, device: r.device, at: r.at })); },
    async getConflict(id) { const r = await col('conflicts').findOne({ _id: id, resolved: false }, opt()); return r ? { id: r._id, coll: r.coll, docId: r.docId, mine: r.mine, theirs: r.theirs } : null; },
    async resolveConflict(id) { await col('conflicts').updateOne({ _id: id }, { $set: { resolved: true } }, opt()); },

    async logEvent(deviceId, text) {
      const n = await store.eventNo();
      await col('events').insertOne({ _id: n, at: now(), device: deviceId || '', text }, opt());
    },
    async eventNo() {
      const r = await col('meta').findOneAndUpdate({ _id: 'event_no' }, { $inc: { v: 1 } }, { upsert: true, returnDocument: 'after', ...opt() });
      return Number((r && r.value !== undefined ? r.value : r).v);
    },
    async listEvents() { return (await col('events').find({}, opt()).sort({ _id: -1 }).limit(100).toArray()).map((e) => ({ id: e._id, at: e.at, device: e.device, text: e.text })); },

    async transaction(fn) { return fn(store); } /* already inside one */
    };
    return store;
  };

  const base = build(null);
  base.where = '';
  base.init = async function init() {
    client = new driver.MongoClient(uri, { serverSelectionTimeoutMS: 15000, retryWrites: true });
    await client.connect();
    db = client.db(dbName);
    base.where = 'MongoDB database "' + dbName + '"';
    await col('docs').createIndex({ coll: 1, id: 1 }, { unique: true });
    await col('docs').createIndex({ seq: 1 });
    await col('docs').createIndex({ coll: 1, 'data.recordId': 1 });
    await col('devices').createIndex({ tokenHash: 1 }, { unique: true });
    /* make the counters exist now, so two first writes can never both try to create them */
    for (const k of ['seq', 'event_no']) await col('meta').updateOne({ _id: k }, { $setOnInsert: { v: 0 } }, { upsert: true });
  };
  base.close = async function close() { if (client) await client.close(); };
  /* all changes inside fn happen together or not at all (the callback may run again if MongoDB asks for a retry) */
  base.transaction = async function transaction(fn) {
    const s = client.startSession();
    try {
      let out;
      await s.withTransaction(async () => { out = await fn(build(s)); });
      return out;
    } finally { await s.endSession(); }
  };
  return base;
};
