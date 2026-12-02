# Live Sync: connecting phones and desktop software

Live Sync has three parts.

| Part | What it is | Where it runs |
|---|---|---|
| **Server** (`server/`) | One small Node program with its own database. All phones and the connector talk to it. | An always-on computer or a cloud host |
| **Phones** (the app) | Keep working offline and sync in the background every 30 seconds. | Each phone |
| **Connector** (`connector/`) | Moves data between the server and your desktop accounting software. | The office PC |

You can use the server and phones without the connector (shared data across phones), and add the connector later.

Requirements: **Node.js 22.13 or newer** on the server computer and the office PC (`node -v`). No other installs are needed.

---

## 1. Start the server

On the computer that will host it, in the project folder:

```
node server/server.js
```

It prints a line like `FIRST-TIME SETUP CODE: 7F3A-91BC`. Keep it for step 2.

- **Port:** 8787 (change with `PORT=9000`).
- **Data:** stored in `server/data/` (change with `DATA_DIR=...`). **Back this folder up** (copy it while the server is stopped, or daily).
- **Always on:** make it start with the computer. On Windows use Task Scheduler (*At startup*, action `node` with the argument `server\server.js`), or a tool such as NSSM or pm2.
- **Web app too:** the same server also serves the app, so a browser can open `http://server-address:8787`.

### Where phones can reach it

- **Inside the office only:** use the computer's LAN address, for example `http://192.168.1.20:8787`. Phones must be on the office Wi-Fi.
- **From anywhere:** put the server on a cloud host, or publish the office computer with a tunnel such as Cloudflare Tunnel or Tailscale. Use an **https** address for anything on the internet.

---

## 2. Connect the first phone (the owner's)

1. Open the app, **More → Live Sync**.
2. Enter the server address, a name such as `Owner phone`, and the **setup code** from step 1.
3. Tap **Connect**. This phone becomes the admin device and uploads its data. The setup code works once.

## 3. Add staff phones

1. On the owner's phone: **More → Live Sync → Add a device → Staff phone**. A one-time code appears (valid 15 minutes).
2. On the staff phone: open the app. On a brand-new install it asks for an admin PIN first; make up a temporary one.
3. **More → Live Sync**, enter the server address and the code, tap **Connect**.
4. The phone takes over the company data from the server and returns to the sign-in screen. The person signs in with **their own** name and PIN (set by the admin under **Team & access**).

Use **Another admin phone** for a second admin device. **Remove** on the Live Sync screen cuts a lost phone off the server.

---

## 4. Connect the desktop accounting software (the connector)

The connector copies data both ways: desktop to phones, and phone-made records back to the desktop. It works with **any** software through CSV files, or straight from a SQLite database.

### Install and pair

1. Copy the `connector` folder to the office PC.
2. On the owner's phone: **Live Sync → Add a device → Office computer**. It shows a code and the exact command.
3. In the connector folder run:
   ```
   node connector.js pair --server http://192.168.1.20:8787 --code ABCD-1234 --name "Office PC"
   ```
   This writes `config.json`.

### Option A: CSV files (works with any software)

Set this in `config.json`:

```json
"adapter": { "type": "csv", "exportDir": "C:/Accounting/export", "importDir": "C:/Accounting/import" }
```

- **Desktop to phones:** export from your software into `exportDir` as `contacts.csv`, `receivables.csv`, `payables.csv`, `payments.csv`. The first row is the header. Columns:

  | File | Columns |
  |---|---|
  | contacts.csv | `ExternalID, Name, Phone, Email, Type` (Type is `client` or `supplier`) |
  | receivables.csv / payables.csv | `ExternalID, Number, ContactExternalID, Total, Date, DueDate` |
  | payments.csv | `ExternalID, Kind, InvoiceExternalID, Amount, Date, Method, Reference` (Kind is `receipt` for money received, `payment` for money paid) |

  `ExternalID` is any code that never changes for that record in your software (customer code, invoice id). Dates can be `2026-12-02` or `02/12/2026`; amounts can contain commas. If your software uses other column names, map them in `config.json` under `adapter.columns`, for example `"contacts": { "extId": "Customer Code", "name": "Customer Name" }`.
- **Phones to desktop:** the connector writes the same files into `importDir`. They always hold everything the desktop does not have yet. **Import them into your software**. The rows carry an `ExternalID` starting with `APP-`, and your software must keep it. When it appears in the next export, the row leaves the import file.
- Do contacts first, then invoices and bills, then payments.

### Option B: a SQLite database

```json
"adapter": { "type": "sqlite", "path": "C:/Accounting/data.db", "tables": {
  "contacts":    { "table": "customers", "columns": { "extId": "id", "name": "name", "phone": "phone", "email": "email", "type": "kind" } },
  "receivables": { "table": "invoices",  "columns": { "extId": "id", "doc": "number", "contactExtId": "customer_id", "total": "total", "date": "inv_date", "due": "due_date" } },
  "payables":    { "table": "bills",     "columns": { "extId": "id", "doc": "number", "contactExtId": "supplier_id", "total": "total", "date": "bill_date", "due": "due_date" } },
  "payments":    { "table": "receipts",  "columns": { "extId": "id", "kind": "kind", "invoiceExtId": "invoice_id", "amount": "amount", "date": "paid_on", "method": "method", "ref": "reference" } } } }
```

The `extId` column must be unique (a primary key). **SQL Server, MySQL and PostgreSQL need their own adapter** (a short file in `connector/adapters/`). Those are not included yet.

### Option C: Odoo (read-only)

Use `"adapter": { "type": "odoo", ... }`. It copies customers, suppliers, invoices, bills and payments from Odoo to the phones and never writes to Odoo. See [ODOO.md](ODOO.md).

### Who owns what

`owners` in `config.json` sets the direction per record type: `"both"` (default), `"desktop"` (only desktop to phones) or `"app"` (only phones to desktop). Keep one owner per type where you can; it avoids conflicts.

### Test first, then run

1. **Back up the desktop database.**
2. `node connector.js --test --once` shows what it *would* send and write. It changes nothing.
3. `node connector.js --once` runs one real cycle. Check the result in the app and in your software.
4. `node connector.js` runs forever (every `intervalSec`, default 30). Start it automatically with Task Scheduler (*At log on*, `node connector.js`, start in the connector folder).

Set `"testMode": false` in `config.json` once you are happy, or leave it `true` and use `--test` only when you want to look.

---

## How it behaves

- **Offline first.** The phone works without internet and sends changes when it reconnects. The Live Sync screen shows how many changes are waiting.
- **Payments are append-only** and checked by the server: a payment above the pending balance is refused, and an invoice total cannot drop below the payments already taken. A refused payment disappears from that phone and is listed under **Refused by the server**.
- **Numbers stay unique.** If two phones pick the same invoice or receipt number, the server renumbers the later one.
- **Conflicts are never silent.** If two devices change the same record, the server keeps its copy and the admin chooses **Keep server copy** or **Keep changed copy** under **Live Sync → Changes to review**.
- **Follow-ups** assigned by the admin show up on the staff phone at its next sync (within about 30 seconds while the app is open).

## Limits you should know

- **Staff phones hold all company data.** Screens and permissions are enforced in the app, but each phone downloads everything. Only give a phone to people you trust with the data, and remove a lost phone on the Live Sync screen.
- **PINs protect the app screens on a device, not the stored data.** Anyone who can open the phone's browser storage could read it.
- **No push notifications.** A phone learns about changes only while the app is open. Real push (Firebase) needs a Google account and a build step; it is not included.
- **Only admin devices change the team, settings and categories.** A staff member's own PIN change is made by the admin.
- **One connector at a time.** Do not run two connectors against the same server.
- **Backups.** Back up `server/data/` and your desktop database. Before the first live run, take a full backup.

## Troubleshooting

| Message | Meaning and fix |
|---|---|
| Cannot reach the server | Wrong address, server not running, or phone not on the right network. Open the address in the phone's browser; you should see the app. |
| That address is not a LedgerFlow sync server | The address points at something else. Check the port. |
| That pairing code is wrong or has expired | Codes last 15 minutes and work once. Make a new one. |
| This device was removed from the server | The admin removed it. Pair it again. |
| `has no "ExternalID" column` | The CSV needs an ID column. Add it or map it under `adapter.columns`. |
| `Waiting: ... refers to a record the server does not have yet` | A row points at a customer or invoice that is not in its file yet. It resolves on the next cycle. |

## Automated tests

```
npm test
```

Runs the server tests (rules, pairing, conflicts, payments) and the connector tests (SQLite and CSV, both directions, repeat runs).
