# Company accounts

Anyone can install LedgerFlow and create a company. Each company only ever sees its own data.

## For users

1. **Create the company:** open the app, tap **Create company account**, enter the company name, your name, mobile number, e-mail and a 6-digit PIN. You are the admin.
2. **Add people:** More, then **Team & access**, then **Add a person**. Then tap **Send by WhatsApp** to give them their mobile number and PIN.
3. **Staff log in:** tap **Log in**, enter mobile number and PIN. Afterwards the app is unlocked with the PIN, also without internet.
4. **Control:** the admin can change access, block a person (their phone is logged out) or reset a PIN.
5. **Forgot PIN:** the admin resets it. If the only admin forgets their PIN, there is no self-service reset yet.

"Use on this phone only" still works without any account.

## Updating the server

Phones need a server that has company accounts. On the server machine, get the new code and restart it:

```
git pull
node server/server.js
```

(With Docker: rebuild the image and start the container again with the same environment variables.) Old data is kept: it stays in the original "setup code" company, which new accounts cannot see.

## How data is kept apart

Every record, device, conflict and history line carries a company id. The server takes that id from the signed-in device, never from what a phone sends. PINs are stored as salted scrypt hashes. After 5 wrong PINs, or 10 tries in 15 minutes, a mobile number waits 15 minutes. `node server/test/accounts.test.js` checks all of this.

## Confirming mobile numbers with an SMS code (OTP)

When the server has an SMS service set up, a mobile number must be confirmed before a company or a person is created: the form has **Send a code by SMS**, and the 6-digit code from the SMS goes in the box. For a new team member, the code goes to that person's phone; they read it to the admin. A code is valid for 10 minutes, works once, only for the number it was sent to, and is cancelled after 5 wrong guesses. A number can get 3 codes an hour; the server sends at most 300 a day (`OTP_DAILY_CAP`).

Set these environment variables on the server (Twilio) and restart it. Keep them on the server only, never in the app:

```
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM=+1...            # or TWILIO_MESSAGING_SERVICE_SID=...
```

`/api/health` then shows `"otp": true`. With none of them set, no code is asked for and everything works as before. For tests only, `SMS_DRIVER=file` and `SMS_FILE=/path` write the messages to a file instead of sending them; never use this on a live server.

## Not done yet (needed before a public release)

- **https.** Over plain `http` PINs and data travel unencrypted, and iPhones and web browsers on https pages cannot connect.
- **Verification of e-mail addresses** by a code. (Mobile numbers are confirmed by SMS once an SMS service is set up; see above.)
- **Forgot-PIN for admins**, **delete account** inside the app, privacy policy (needed by both app stores).
- **Limits on sign-ups** beyond a simple per-address rate limit.
- Inside one company, staff phones receive all company records; the app only hides what they have no permission for.

## Keeping the data safe

- **Saved before going anywhere.** The app sends every change to the server within about a second, and again when the app is hidden or closed. Under the title it shows "✓ Saved on the server", or how many changes are still waiting. Logging out sends everything first and warns if something could not be sent; before anything is thrown away, a backup file of the phone's records is saved.
- **Logging in on a phone that already holds records.** An admin can add those records to the company, so nothing is lost. Otherwise they are replaced, after a backup file is saved.
- **Removing a person.** Their login and phones stop working, but everything they entered stays in the company's records, still shown under their name ("Omar (removed)"). Their open receivables and payables go back to the admin.
- **Server copies.** The SQLite server copies its database into `DATA_DIR/backups/` at start and every 6 hours (`BACKUP_EVERY_HOURS`), keeping the newest 60 (`BACKUP_KEEP`; `BACKUP_DIR` and `BACKUPS=off` also exist). `/api/health` shows `backedUp`. With MongoDB, use Atlas backups.
- **Admin download.** Settings > "Full copy from the server" saves one JSON file with every record of the company, also of removed people.
