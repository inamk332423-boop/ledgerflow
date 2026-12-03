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

## Not done yet (needed before a public release)

- **https.** Over plain `http` PINs and data travel unencrypted, and iPhones and web browsers on https pages cannot connect.
- **Verification** of mobile numbers or e-mail by a code. Anyone can type any number today.
- **Forgot-PIN for admins**, **delete account** inside the app, privacy policy (needed by both app stores).
- **Limits on sign-ups** beyond a simple per-address rate limit.
- Inside one company, staff phones receive all company records; the app only hides what they have no permission for.
