# LedgerFlow

Mobile-first receivables, payables and expense manager with live two-way sync to desktop accounting software.

LedgerFlow is a Progressive Web App (installable on Android and iOS home screens) that runs alongside an existing desktop accounting package. Payments recorded on a phone immediately reduce the correct client's outstanding total, and changes made on either side flow to the other through a sync bridge.

## Core modules

- **Dashboard** — total receivable, total payable, net position, this month's expenses, aging buckets.
- **Receivables** — money owed to us by clients. Every receivable stores an original total; the pending balance is always computed as `total - sum(payments)`, never typed by hand.
- **Payables** — money we owe to suppliers. Same computed-balance rule, reversed sign.
- **Payments** — append-only. A partial payment deducts from the outstanding balance and cannot silently overwrite history.
- **Expenses** — daily expense entry for admin and team members, with categories and an approval workflow.
- **Receipts** — printable receipt per payment, with an optional invoice attachment.
- **Contacts** — one ledger per client or supplier showing every receivable, payable and payment on that account.
- **Reports** — aging, receivables vs payables, expense breakdown by category and member.
- **Sync Center** — manual Excel/CSV bridge: column mapping, staged import review (NEW / UPDATE / SKIP / ERROR), idempotent re-upload, export in the desktop software's own headers.
- **Live Sync** — direct database bridge with a Python connector installed on the office PC. Token-authenticated push/pull every 30 seconds, conflict detection, append-only payments, server-side money validation.
- **Installable app** — web manifest with maskable icons, service worker, offline fallback page.

## Worked example

Client owes 10,000. They pay 2,000. The receivable total stays 10,000, a payment row of 2,000 is appended, and the pending balance becomes 8,000 automatically. The WhatsApp reminder then quotes 8,000, not 10,000.

## Roles

- **Admin** — sees the whole company position, approves expenses, manages sync devices and conflicts.
- **Team member** — sees only their own expenses plus the receivables and payables they are assigned.

## Sync architecture

Both directions are supported without touching the desktop application's code:

1. **File bridge (available now, no vendor involved).** The desktop software exports Excel or CSV; the Sync Center maps its columns once and stages every row for review before anything reaches live balances. The export direction writes the desktop software's own headers, column order, UTF-8 BOM and CRLF line endings.
2. **Database bridge (available now).** A Python connector runs on an always-on office PC, connects to the accounting database with a dedicated read/write login restricted to the accounting tables, and calls the app's token-authenticated sync API every 30 seconds.
3. **Vendor endpoint (optional).** If the desktop vendor adds a sync endpoint, the same API can be driven from their side.

Rules that keep the bridge safe: a stable external key on both sides, payments posted against specific invoices, one owner per record type, and a conflict screen that never overwrites silently.

## Stack

- Frontend: web app, mobile-first, light and dark fintech theme (emerald / slate)
- Backend: serverless API routes
- Database: Neon Postgres with row-level security (team members restricted to their own expense rows)
- Auth: managed account system with admin role assignment
- Sync: token-authenticated REST endpoints (handshake / heartbeat / push / pull)

## Getting started

1. Open the published site on a phone and use "Add to Home Screen" to install it.
2. Sign up, then have an administrator grant your account admin access.
3. For Live Sync: More -> Live Sync -> Connect a computer, generate the one-time pairing token, install the connector on the office PC, fill in the database details, run once in test mode, then enable autostart.

Take a full database backup before the first live sync run.

## Build the Android APK

Requirements: Node, JDK 21, Android SDK (platform 37, build-tools 37). Set `JAVA_HOME` and `ANDROID_HOME`, and put `sdk.dir=<path>` in `android/local.properties`.

```
npm install
npm run icons        # regenerate app icons
npx cap sync android # copy www/ into the Android project
cd android && gradlew.bat assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Preview in a browser with `npm run serve`. The standalone app stores data on the device (backup/restore is under More → Settings); the Live Sync server is not included.

## Which server the app uses

- **Android app (APK) and the live website:** only the live server, `https://ledgerapi.mypaperlessoffice.org`. The address is fixed and cannot be changed in the app, and the APK does not allow plain `http`.
- **Development:** run `npm run server`, then open `http://localhost:8787` (or `http://<your computer's address>:8787` from a phone on the same Wi-Fi). When the app is opened from `localhost` or a private network address it talks to the server that served it, so nothing needs to be typed in.

## Live Sync (phones, server and desktop software)

The app can share data between phones and with your desktop accounting software. See [docs/LIVE-SYNC.md](docs/LIVE-SYNC.md) for the step-by-step setup.

- `server/` is the sync server (Node 22.13+, no packages): `npm run server`
- `connector/` runs on the office PC and syncs through CSV files or a SQLite database: `npm run connector`
- `npm test` runs the automated tests for both

## Automatic Excel import and export

Sync Center takes your files as they are, with no column matching. `www/js/importer.js` reads `.xlsx`, `.csv` (any separator, UTF-8 or old Arabic Windows encodings) and `.zip` files, finds the header row, and works out what each column means from header words in English, Arabic and Urdu and, when a header says nothing, from what is in the column. It decides whether a sheet holds invoices, bills, payments, expenses or contacts, creates missing contacts, and shows a review before anything changes. Re-importing the same file changes nothing. Old binary `.xls` files must first be saved as `.xlsx`.

Scanned invoices and slips (PDF or images, loose or in the ZIP) are attached to the matching record by the document number in the file name or in a "file" column.

Exports use the column names and order of the files the company imported, plus an "Attachment file" column; the "Everything + files (ZIP)" export holds the workbook and the files, and that column gives each file's path in the ZIP. `node test/importer.test.js` checks this against the sample files in `test/fixtures/` (made by `test/fixtures/make.py`).

## Photo clean-up and WhatsApp screenshots

Every photo (camera, library, file or shared) opens in a crop editor (`www/js/crop.js`) before it is attached. It finds the slip or invoice by itself, shows four corners to drag when it is not sure, straightens the perspective, removes shadows and sharpens the text (clear colour, black and white, or as photographed). "Keep original" skips all of it. `node test/crop.test.js` checks this on a synthetic photo.

WhatsApp does not let other apps take its pictures, so the WhatsApp button opens WhatsApp, the person takes a screenshot of the slip, and on returning LedgerFlow offers "Add my screenshot" at once (the newest picture in the library); it is then cropped and attached to the form that was open, or offered as an expense, slip or receivable if the app was restarted. On a computer the screen can be captured directly.

## Staying logged in and the face lock

The login page has a "Keep me logged in on this phone" tick (on by default). Ticked: the app opens straight in next time. Not ticked: a one-time login; after the app is closed the next fresh start asks for the mobile number and PIN again (the phone's records stay and unsent changes are sent first). Under My account, "Face / fingerprint lock" makes the app ask for the phone's Face ID or fingerprint (also after being away for a minute) instead of leaving it open; the PIN pad stays as the fallback. In the browser it uses WebAuthn (needs https); in the Android app it uses `@capgo/capacitor-native-biometric`, so run `npx cap sync android` after updating. `node test/keep.test.js` covers the rules.

## Help library and update notices

More → Help library lists short lessons (some with a video) and "What's new". `www/js/library.js` holds the lessons and the release notes; videos are in `www/videos/`. **To announce a new feature:** add a release at the top of `RELEASES` (and a lesson, and a video if it helps), add Urdu/Arabic rows in `tools/i18n-words-*.py`, bump the cache name in `www/sw.js`, and publish. After a person installs the update, a "New in LedgerFlow" notice opens once with a link to the lesson or video; new users are not shown history. `node test/library.test.js` checks that lessons are complete, videos exist and every sentence is translated.

The videos are recorded from the real app by `tools/guides/record.js` (see the file header), so they can be re-made whenever the screens change. Their captions are English. The server sends videos in pieces (Range requests), which iPhones need; `node server/test/static.test.js` covers it.

The update notice appears when the person opens the updated app; it is not a phone push notification (that would need a push service such as Firebase).

## Languages

The app works in English, Urdu (اردو) and Arabic (العربية). The login page asks for the language first; it is remembered, and can be changed any time from the 🌐 button at the top or under Settings. Urdu and Arabic run right to left.

All text is translated from `www/js/i18n-data.js`, which is generated from the word lists in `tools/i18n-words-*.py` (run `python3 tools/build-i18n.py` after editing them). Text that is not in the lists simply stays in English, so new screens never break; add their sentences to a word list to translate them. `{0}` in a sentence stands for a name or a number.

## Voice search and "Remind all on WhatsApp"

- A 🎤 button sits next to the search box on Receivable, Payable and Contacts. Say a name: the list shows matches (case, accents and Arabic/Urdu letter variants are ignored). It listens in the app language (English, Urdu, Arabic). Browsers with speech recognition (Chrome, iOS Safari) work as is; the Android app uses `@capacitor-community/speech-recognition`, so run `npm install && npx cap sync android` before building a new APK. The button is hidden where speech recognition does not exist.
- On Receivable, **Remind all on WhatsApp** groups pending invoices per client (everyone, or overdue only). WhatsApp cannot be driven automatically: each client opens in WhatsApp with the message ready, you press send, return to the app and tap the next one. Clients without a valid number are listed with an "Add number" button. Progress is remembered for the day.

## Free and Premium plans

- **Free:** the admin plus 1 employee (set `FREE_EMPLOYEES` to change), live sync for those people, exports, all reports.
- **Premium:** unlimited employees and admins, importing Excel/CSV/ZIP in the Sync Center, and the office-computer connection. The employee limit and the office-computer connection are enforced on the server; the import screen is hidden in the app.
- The plan is kept per company on the server. When Premium ends nothing is deleted or locked: everybody can still log in, see and export everything; only adding more people is blocked.
- **Switching a company to Premium:** open `https://YOUR-SERVER/owner.html`, enter the owner key (`OWNER_KEY` environment variable, or the one printed at server start as `OWNER KEY`), then press +30 days / +1 year next to the company. Set `UPGRADE_CONTACT` (for example your WhatsApp number) so customers know whom to ask.
- **Plans are OFF for now**: everyone gets everything free (no plan card, no limits, no Premium messages). To start charging after the app-store launch, set `PLANS=on` on the server and restart. Nothing else needs changing.
