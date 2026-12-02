# Quick start: phones + your accounting software

The short path. About an hour in total, most of it step 4.

## 1. Put the server online (about 10 minutes)

The server is one small program (`server/`). It needs a place that runs 24 hours a day.

**Any cloud host that can run Docker or Node 22 works** (Render, Railway, Fly.io, a VPS). Use these settings:

| Setting | Value |
|---|---|
| Source | this GitHub repository (the `Dockerfile` is in the root) |
| Start command (if not using Docker) | `node server/server.js` |
| Node version (if not using Docker) | 22.13 or newer |
| Environment `SETUP_CODE` | a secret of your choice, for example `OWNER-7391` |
| Environment `DATA_DIR` | `/data` |
| **Persistent disk** | mount one at `/data` (1 GB is plenty) |

> **Using MongoDB instead of a disk?** Set `MONGODB_URI` (see [MONGODB.md](MONGODB.md)). Then no persistent disk is needed.

> **Important:** without MongoDB and without a persistent disk the database is erased every time the host restarts. Free plans usually have no disk. Pay for the smallest plan that includes one (a few dollars a month).

When it is running you get an address such as `https://ledgerflow-xyz.onrender.com`. Opening it shows the app. The setup code is the one you chose.

## 2. Connect the owner's phone

App: **More → Live Sync**. Enter the address, a name (`Owner phone`) and the setup code, then **Connect**. This phone becomes the admin device.

## 3. Add staff phones

Owner's phone: **Live Sync → Add a device → Staff phone** shows a one-time code.
Staff phone: open the app, make up a temporary PIN if it asks, then **More → Live Sync**, enter the address and the code. It takes the company data and returns to sign-in. The person signs in with their own PIN (set under **More → Team & access**).

## 4. Connect your accounting software

Pick the one that fits.

**A. Your developer connects it (recommended for custom software, about an hour).**
Give them [DEVELOPER-API.md](DEVELOPER-API.md) and [examples/software-push-example.js](../examples/software-push-example.js). The software then sends customers, invoices, bills and payments to the server, and reads what phones created. No office PC and no connector program are needed.
To get its token: **Live Sync → Add a device → Office computer**, then your developer runs the `curl` command shown at the top of the example file with that code.

Message you can send them:

> Please connect our accounting system to the LedgerFlow sync server. The instructions and a working example are in docs/DEVELOPER-API.md and examples/software-push-example.js in the repository. Server address: ______ . I will send you a one-time pairing code. We need: (1) push customers, invoices, bills and payments from our system to the server whenever they change, (2) every few minutes read what the phones created and save it in our system.

**B. CSV files (works today, no development).**
Export customers, invoices, bills and payments from your software as CSV, and import them in the app under **More → Sync Center** (column mapping once, then each import is reviewed before it changes anything). To send phone data back, use **Export for desktop software** on the same screen. This is manual: do it daily or weekly.

**C. The connector program** (`connector/`) automates option B on a PC or on the same server as your software. It is described in [LIVE-SYNC.md](LIVE-SYNC.md).

## Install the app on phones (PWA)

The server address opens the app in any phone browser. Installed, it opens full screen from the home screen, starts instantly and works with no internet (including reading receipt photos).

- **iPhone:** open the address in **Safari**, tap **Share**, then **Add to Home Screen**, then **Add**. (Chrome on iPhone cannot install apps.)
- **Android / Samsung:** open the address in **Chrome**, then tap **Install app** (or ⋮ menu, **Add to Home screen**). **More** in the app also shows an **Install app** button.
- When a new version is published the app shows **A new version is ready. Update**. Tap it once.
- Changes made offline wait on the phone and are sent when the phone is online again.

## What the server checks for you

Payments above the pending balance are refused. A payment can never be changed after it is saved. Duplicate invoice and receipt numbers are renumbered. When two devices change the same record, the admin picks which copy to keep (**Live Sync → Changes to review**).

## Back up

The server's data lives in `/data` on the host. Turn on the host's disk snapshots or copy `/data/ledgerflow.db` regularly.
