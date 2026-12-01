# LedgerFlow — Project Guide

Technical reference for whoever maintains or extends this system.

## 1. What LedgerFlow is

A mobile-first receivables, payables and expense manager for a small business. It runs as a website and installs to a phone home screen as an app. It is designed to run alongside an existing desktop accounting package, not to replace it.

## 2. Roles

- Admin — sees every contact, receivable, payable, expense and report, plus the two sync modules.
- Team member — can log their own expenses and sees only their own records.

Row-level security is enforced in the database, not only in the interface, so a team member cannot read another member's rows even by calling the API directly.

## 3. Core money rule

Pending amounts are never stored as typed values. They are always computed:

    pending = total_amount - sum(payments for that record)

A payment is appended, never edited over a prior one. This means a partial payment reduces the outstanding balance immediately and the history stays auditable. Example: a 10,000 invoice with a 2,000 payment shows 8,000 pending, and the status moves from open to partial on its own.

## 4. Modules

- Dashboard — total receivable, total payable, net position, current-month expenses, aging summary.
- Receivables — client invoices with partial payments and automatic status.
- Payables — supplier bills, same model in reverse.
- Payments — receipts and outgoing payments from the phone; printable receipt; optional invoice attachment.
- Expenses — daily expenses by admin and team members, categories, optional receipt photo, admin approval flow.
- Contacts — per-contact ledger, balance and statement, plus a WhatsApp reminder deep link that pre-fills the client's number, the pending amount and a message.
- Reports — receivable and payable aging buckets, expense breakdown by category and by member, monthly trend.
- Settings — company details, currency, numbering, team members.

## 5. Data model

Core tables:

    company_settings, contacts, accounts, receivables, payables,
    payments, expenses, expense_categories, reminder_log,
    activity_log, team_members

Sync tables:

    import_profiles, sync_batches, sync_rows, sync_state,
    sync_devices, sync_events, sync_conflicts

The five syncable business tables (contacts, receivables, payables, payments, expenses) carry external-id columns so a row can be matched back to its counterpart in the desktop software.

## 6. Sync route A — Sync Center (files)

For when there is no developer access to the desktop software.

- Import: upload an Excel or CSV export, map columns once, save the profile, and every later import reuses it.
- Staging: each row is classified as NEW, UPDATE, SKIP or ERROR before it reaches real balances. Duplicates are matched on the external id / document number.
- Idempotency: re-uploading the same file changes nothing.
- Export: writes the desktop software's own headers and column order, with an option for only the rows changed since the last export, UTF-8 BOM and CRLF line endings so Excel opens it cleanly.
- Log: every run is recorded with per-row detail and error rows can be downloaded.

## 7. Sync route B — Live Sync (direct database bridge)

For when the desktop software's database is reachable from an always-on office PC.

- Supported engines: SQL Server, MySQL, PostgreSQL, SQLite.
- Pairing: an admin generates a one-time token in the app; the token identifies one device and can be revoked.
- The connector installed on the office PC calls the app's sync API. The API exposes handshake, heartbeat, push and pull endpoints, all token-authenticated.
- Cycle: push local changes to the app, pull app changes back to the desktop database, repeat on an interval.
- Conflict detection: when both sides changed the same record, neither wins silently. The conflict is recorded and shown in the app, where an admin chooses keep-web or keep-desktop.
- Money validation happens on the server before any write.
- Payments are append-only across the bridge, so a payment recorded on a phone cannot overwrite one in the desktop ledger.

### Setup on the office PC

1. Ask the database administrator to create a dedicated login limited to the accounting tables. Do not use the vendor's own account.
2. Take a full backup of the desktop database before the first live run.
3. Generate the pairing token in the app and store it in the connector config.
4. Run the connector once in test mode — it logs what it would send and writes nothing.
5. Run it normally and register it to start at logon so it survives a reboot.

## 8. Installable app

The site ships a web manifest, app icons, a service worker with an offline fallback page, and an install prompt. Android shows an install prompt; iPhone uses Share, then Add to Home Screen. Once installed it opens full screen and remembers the session.

## 9. Source code

The application source is distributed as an archive from the project workspace, not in this repository. To bring it in:

    unzip source.zip -d ledgerflow-src
    cd ledgerflow-src
    git init
    git remote add origin git@github.com:inamk332423-boop/ledgerflow.git
    git add .
    git commit -m "feat: initial application source"
    git push -u origin main

Use a branch other than main for the first push if you want to review it as a pull request.

## 10. Open items

- Map the real export columns of the desktop software into a saved import profile.
- Verify a full push/pull cycle against the live desktop database on a staging copy before production.
- Confirm whether the desktop tables carry a modified-date column; if not, the connector needs a different change-detection strategy.
- Decide which side owns which record type to keep conflicts near zero.
