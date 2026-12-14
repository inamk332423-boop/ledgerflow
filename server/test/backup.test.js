/* Automatic database copies (SQLite). node server/test/backup.test.js */
'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
let fail = 0; const ok = (c, n) => { console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) fail++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-bk-'));
  const store = require('../store-sqlite')({ dataDir: dir });
  await store.metaSet('hello', 'world');
  const co = store.org('org1'); await co.putDoc('expenses', 'e1', { id: 'e1', amount: 5 }, 'dev', false);
  const dest = path.join(dir, 'backups', 'copy.db');
  await store.backup(dest); ok(fs.existsSync(dest), 'a copy file is made');
  await store.backup(dest); ok(fs.existsSync(dest), 'copying again over the same name works');
  await co.putDoc('expenses', 'e2', { id: 'e2', amount: 9 }, 'dev', false);
  const db = new DatabaseSync(dest);
  ok(db.prepare("SELECT v FROM meta WHERE k='hello'").get().v === 'world', 'the copy holds the settings');
  ok(db.prepare("SELECT COUNT(*) AS n FROM docs WHERE org='org1'").get().n === 1, 'the copy is a snapshot of that moment');
  db.close(); await store.close();
  console.log(fail ? fail + ' failed' : 'all passed'); process.exit(fail ? 1 : 0);
})();
