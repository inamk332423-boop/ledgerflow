# Connecting Odoo (Odoo to phones, read-only)

The Odoo adapter copies your **customers, suppliers, posted invoices, posted vendor bills and posted payments** from Odoo to the phones. It **never writes to Odoo**. Anything staff create on a phone stays in LedgerFlow until someone enters it in Odoo by hand.

## Before you start

1. **Your Odoo plan must allow the external API.** On Odoo Online this is usually only on the higher paid plan. If the login test below says it refuses, that is the likely reason. Odoo.sh and self-hosted Odoo allow it.
2. **The sync server must be running** and reachable (see QUICK-START.md).
3. **Node.js 22.13 or newer** on the computer that runs the connector. It can be any PC that stays on, or the same server as the sync server.

## Step 1: make an API key in Odoo (you do this)

In Odoo: click your avatar, **My Profile**, **Account Security**, **New API Key**. Give it a name such as `LedgerFlow`, and copy the key. **Use a user that can only read accounting data.** The key is shown only once. Do not paste it in chat or e-mail.

## Step 2: pair the connector

On the admin phone: **More, Live Sync, Add a device, Office computer**. Then on the connector PC, in the `connector` folder:

```
node connector.js pair --server https://YOUR-SERVER --code ABCD-1234 --name "Odoo link"
```

## Step 3: edit `config.json`

Copy the `adapter` and `owners` sections from `config.odoo.example.json` into `config.json`. Fill in:

| Setting | Example |
|---|---|
| `url` | `https://yourcompany.odoo.com` |
| `db` | the database name (for Odoo Online it is the part before `.odoo.com`) |
| `login` | the e-mail of the Odoo user who made the key |
| `fromDate` | `2026-01-01` (optional: only documents from this date, keeps the first copy small) |

Put the API key in an **environment variable** instead of the file:

```
$env:LEDGERFLOW_ODOO_KEY = "paste-the-key-here"
```

## Step 4: test, then run

1. `node connector.js --test --once` shows what it would send. Nothing changes.
2. `node connector.js --once` sends it. Open the app and check customers, receivables and payables.
3. `node connector.js` keeps it running (every 30 seconds). Start it automatically with Task Scheduler.

## What gets copied

| Odoo | LedgerFlow |
|---|---|
| Contacts that have been a customer or a supplier | Customers or suppliers (a contact that is both counts as a customer) |
| Posted customer invoices | Receivables |
| Posted vendor bills | Payables |
| Posted payments, in and out | Payments received / made (bank or cash, taken from the journal name) |

## Limits

- **A payment must belong to exactly one invoice or bill.** A payment spread over several documents is skipped and the connector prints a message. Use Odoo's own reports for those.
- **Draft and cancelled documents are not copied.** Only posted ones.
- **Amounts are in the company currency.** Foreign-currency invoices show the company-currency amount.
- **Phone-made records do not go back into Odoo.** The connector tells you how many are waiting.
- **Only one connector** at a time, as with the other adapters.
- **Staff phones hold all copied data.** Only give phones to people who may see these customer and invoice details.
- The adapter uses Odoo's `/jsonrpc` interface, which exists in Odoo up to version 19. A newer Odoo may need a small change.
- Tested here against a pretend Odoo only. The first real run is why `--test` comes first.
