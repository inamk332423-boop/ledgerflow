/*
  Runs the server tests against YOUR real MongoDB (for example Atlas) in a throw-away database, then deletes that database.
  The password stays on your computer: set the variable in your own terminal, then run this.
    PowerShell:  $env:MONGODB_URI = "mongodb+srv://USER:PASSWORD@cluster.mongodb.net/"
                 npm run test:atlas
*/
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');

const uri = process.env.MONGODB_URI;
if (!uri) { console.log('Set MONGODB_URI first (see the top of this file or docs/MONGODB.md).'); process.exit(2); }
const dbName = 'ledgerflow_selftest_' + Date.now().toString(36);
console.log('Testing against a temporary database named ' + dbName + ' (it is deleted at the end).');

const child = spawn(process.execPath, [path.join(__dirname, 'server.test.js')], { stdio: 'inherit', env: Object.assign({}, process.env, { MONGODB_DB: dbName }) });
child.on('exit', async (code) => {
  try {
    const { MongoClient } = require('mongodb');
    const c = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
    await c.connect(); await c.db(dbName).dropDatabase(); await c.close();
    console.log('Temporary database deleted.');
  } catch (e) { console.log('Could not delete the temporary database ' + dbName + ' (delete it in Atlas): ' + e.message); }
  process.exit(code || 0);
});
