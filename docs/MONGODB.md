# Using MongoDB (Atlas) as the database

By default the sync server keeps its data in a SQLite file. Set one environment variable and it uses **MongoDB** instead, for example a free **MongoDB Atlas** cluster. The data then lives in the cloud, the server keeps no files, and it can be restarted, moved or run on a host without a disk.

| Setting | Meaning |
|---|---|
| `MONGODB_URI` | The connection string from Atlas. **Setting it switches the server to MongoDB.** |
| `MONGODB_DB` | The database name. Default `ledgerflow`. Atlas creates it on first use. |
| `SETUP_CODE` | Same as before: the one-time code for the first admin phone. |

## 1. In MongoDB Atlas (you do this)

1. **Database Access:** make a database user with a strong password. Give it the role *Read and write to any database* (or only the `ledgerflow` database).
2. **Network Access:** add the address the server runs from. Cloud hosts such as Render use changing addresses, so the usual choice is **Allow access from anywhere (0.0.0.0/0)**. This is only safe with a long random password.
3. **Connect, Drivers:** copy the connection string. It looks like `mongodb+srv://USER:<db_password>@cluster.mongodb.net/`. Replace `<db_password>` with the real password. If the password has symbols such as `@ : / ? # %`, write them URL-encoded (`@` is `%40`).

> **Never paste the password into a chat, an e-mail or a file in the repository.** If it has been shared anywhere, change it in Atlas (Database Access, Edit, Edit Password) and use the new one.

## 2. Run the server with it

The easiest way is a file named `server/.env` (it is ignored by git and never committed) with one line:

```
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster.mongodb.net/
```

No `$env:`, no quotes, and a password with `@` must be written `%40` (see above). The server and the test script read this file by themselves. Or, in PowerShell, from the project folder:

```
cd server
npm install
cd ..
$env:MONGODB_URI = "mongodb+srv://USER:PASSWORD@cluster.mongodb.net/"
node server/server.js
```

It prints `Data: MongoDB database "ledgerflow"` and the first-time setup code.

On a host (Render, Railway, a VPS, Docker): add `MONGODB_URI` (and `SETUP_CODE`) as **environment variables** in the host's settings. The `Dockerfile` already installs the MongoDB driver. **No persistent disk is needed**, which is what makes a cheaper or free host workable. Free plans that sleep will be slow on the first request after a quiet period, but nothing is lost.

## 3. Check it against your real cluster

```
$env:MONGODB_URI = "mongodb+srv://USER:PASSWORD@cluster.mongodb.net/"
npm run test:atlas
```

This runs the 36 server checks and a test where 20 phones pay the same invoice at the same instant (only 3 of 30 may fit into 100), each in a throw-away database, and deletes the databases afterwards. Run it once before you trust a new cluster.

Tested on a real Atlas cluster on 2 December 2026: all 41 checks passed, including the simultaneous payments.

## How it behaves

- Writes happen in MongoDB transactions (Atlas supports them), so a batch from a phone is saved completely or not at all.
- The rule "a payment cannot be above the pending balance" stays safe even if several server copies run at the same time: every batch updates one shared counter, so two batches at the same moment conflict and one is retried.
- Pairing codes work once, even if two phones use the same code at the same instant.
- Phones, the connector and the apps need no change. Only the server's storage changed.

## Moving existing data

Data already in the SQLite file is **not** copied automatically. If you only tested so far, start fresh on MongoDB. If you have real data in SQLite, tell the developer: a one-time copy script is needed.

## Limits

- `npm test` uses a pretend MongoDB so it runs anywhere. `npm run test:atlas` is the real check.
- The sync server still has to run somewhere (it is a normal Node program). MongoDB replaces only the disk.
- Backups: turn on Atlas backups (paid clusters) or export regularly. The free M0 cluster has no automatic backup.
