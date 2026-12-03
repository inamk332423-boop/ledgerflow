/*
  Runs the server tests against YOUR real MongoDB (for example Atlas) in throw-away databases, then deletes them.
  Put MONGODB_URI in server/.env (a line like  MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/ )
  or set it in your terminal first, then run:   npm run test:atlas
  The password never leaves your computer and is never printed.
*/
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* no server/.env: use the terminal variable */ }
const uri = process.env.MONGODB_URI;
if (!uri) { console.log('Set MONGODB_URI first (see the top of this file or docs/MONGODB.md).'); process.exit(2); }
const stamp = Date.now().toString(36);
const runs = [
  { file: 'server.test.js', db: 'ledgerflow_selftest_' + stamp, title: 'the 36 server checks' },
  { file: 'race.test.js', db: 'ledgerflow_selftest_race_' + stamp, title: 'the many-phones-at-once payment test' },
  { file: 'accounts.test.js', db: 'ledgerflow_selftest_acc_' + stamp, title: 'company accounts kept apart' }
];

const run = (r) => new Promise((done) => {
  console.log('\n=== ' + r.title + ' (temporary database ' + r.db + ')');
  spawn(process.execPath, [path.join(__dirname, r.file)], { stdio: 'inherit', env: Object.assign({}, process.env, { MONGODB_DB: r.db }) }).on('exit', (code) => done(code || 0));
});

(async () => {
  let worst = 0;
  for (const r of runs) worst = Math.max(worst, await run(r));
  try {
    const { MongoClient } = require('mongodb');
    const c = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
    await c.connect();
    for (const r of runs) await c.db(r.db).dropDatabase();
    await c.close();
    console.log('\nTemporary databases deleted.');
  } catch (e) { console.log('\nCould not delete the temporary databases (delete ledgerflow_selftest_* in Atlas): ' + String(e.message).replace(/mongodb(\+srv)?:\/\/\S+/g, '<hidden>')); }
  process.exit(worst);
})();
