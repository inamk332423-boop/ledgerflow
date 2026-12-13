'use strict';
/*
  A small pretend "mongodb" driver kept in memory, only for the automated tests (no MongoDB is needed to run them).
  It supports just what store-mongo.js uses: findOne, find().sort().limit().toArray(), insertOne, updateOne, deleteOne and
  findOneAndUpdate with $set / $inc / upsert, unique indexes, and withTransaction (all-or-nothing, one at a time).
  It does NOT copy MongoDB's real conflict handling, so the real thing must still be tried once on Atlas.
*/
const get = (o, p) => String(p).split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const setPath = (o, p, v) => { const ks = String(p).split('.'); let a = o; ks.slice(0, -1).forEach((k) => { if (typeof a[k] !== 'object' || a[k] === null) a[k] = {}; a = a[k]; }); a[ks[ks.length - 1]] = v; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function matches(doc, filter) {
  return Object.keys(filter).every((k) => {
    const want = filter[k], have = get(doc, k);
    if (want && typeof want === 'object' && !Array.isArray(want) && Object.keys(want).some((x) => x[0] === '$')) {
      return Object.keys(want).every((op) => {
        if (op === '$ne') return !eq(have, want[op]);
        if (op === '$exists') return (have !== undefined) === want[op];
        if (op === '$gt') return have > want[op];
        if (op === '$regex') return typeof have === 'string' && new RegExp(want[op]).test(have);
        throw new Error('fake mongo: unsupported operator ' + op);
      });
    }
    return eq(have, want);
  });
}

class Collection {
  constructor(db, name) { this.db = db; this.name = name; }
  get rows() { return (this.db.data[this.name] = this.db.data[this.name] || []); }
  get uniques() { return (this.db.uniques[this.name] = this.db.uniques[this.name] || []); }
  async createIndex(spec, o) { if (o && o.unique) this.uniques.push(Object.keys(spec)); return 'ok'; }
  checkUnique(doc, skip) {
    for (const keys of this.uniques) {
      const clash = this.rows.find((r) => r !== skip && keys.every((k) => eq(get(r, k), get(doc, k))));
      if (clash) throw Object.assign(new Error('E11000 duplicate key error on ' + this.name), { code: 11000 });
    }
  }
  async dropIndex() { throw new Error('index not found'); }
  async deleteOne(filter) { const i = this.rows.findIndex((x) => matches(x, filter)); if (i < 0) return { deletedCount: 0 }; this.rows.splice(i, 1); return { deletedCount: 1 }; }
  async updateMany(filter, update) { const hit = this.rows.filter((x) => matches(x, filter)); hit.forEach((r) => this.apply(r, update)); return { matchedCount: hit.length }; }
  async findOne(filter) { const r = this.rows.find((x) => matches(x, filter || {})); return r ? structuredClone(r) : null; }
  find(filter) {
    const self = this; let sort = null, lim = 0;
    const cur = {
      sort(s) { sort = s; return cur; }, limit(n) { lim = n; return cur; },
      async toArray() {
        let out = self.rows.filter((x) => matches(x, filter || {})).map((x) => structuredClone(x));
        if (sort) { const [f, dir] = Object.entries(sort)[0]; out.sort((a, b) => (get(a, f) > get(b, f) ? 1 : get(a, f) < get(b, f) ? -1 : 0) * dir); }
        return lim ? out.slice(0, lim) : out;
      }
    };
    return cur;
  }
  async insertOne(doc) {
    if (doc._id !== undefined && this.rows.some((r) => eq(r._id, doc._id))) throw Object.assign(new Error('E11000 duplicate key error (_id) on ' + this.name), { code: 11000 });
    const d = structuredClone(doc); this.checkUnique(d); this.rows.push(d); return { insertedId: d._id };
  }
  apply(doc, update) {
    Object.entries(update.$set || {}).forEach(([k, v]) => setPath(doc, k, structuredClone(v)));
    Object.entries(update.$inc || {}).forEach(([k, v]) => setPath(doc, k, (get(doc, k) || 0) + v));
  }
  async updateOne(filter, update, o) {
    let r = this.rows.find((x) => matches(x, filter));
    if (!r) {
      if (!(o && o.upsert)) return { matchedCount: 0, modifiedCount: 0 };
      r = {}; Object.entries(filter).forEach(([k, v]) => { if (!(v && typeof v === 'object')) setPath(r, k, v); });
      this.apply(r, update); Object.entries(update.$setOnInsert || {}).forEach(([k, v]) => setPath(r, k, v)); this.checkUnique(r); this.rows.push(r); return { matchedCount: 0, upsertedCount: 1 };
    }
    const copy = structuredClone(r); this.apply(copy, update); this.checkUnique(copy, r); this.apply(r, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async findOneAndUpdate(filter, update, o) {
    let r = this.rows.find((x) => matches(x, filter)), before = r ? structuredClone(r) : null;
    if (!r) {
      if (!(o && o.upsert)) return null;
      r = {}; Object.entries(filter).forEach(([k, v]) => { if (!(v && typeof v === 'object')) setPath(r, k, v); });
      this.apply(r, update); this.rows.push(r); return o.returnDocument === 'before' ? null : structuredClone(r);
    }
    this.apply(r, update);
    return o && o.returnDocument === 'after' ? structuredClone(r) : before;
  }
}
class Db {
  constructor(data, uniques) { this.data = data; this.uniques = uniques; }
  collection(n) { return new Collection(this, n); }
}
let gate = Promise.resolve();
class MongoClient {
  constructor(uri) { if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw new Error('Invalid connection string'); this.data = {}; this.uniques = {}; }
  async connect() {}
  async close() {}
  db() { return new Db(this.data, this.uniques); }
  startSession() {
    const client = this;
    return {
      async withTransaction(fn) { /* one at a time, and put everything back if it fails */
        const run = gate.then(async () => {
          const saved = structuredClone(client.data);
          try { await fn(); } catch (e) { for (const k of Object.keys(client.data)) delete client.data[k]; Object.assign(client.data, saved); throw e; }
        });
        gate = run.catch(() => {}); return run;
      },
      async endSession() {}
    };
  }
}
module.exports = { MongoClient };
