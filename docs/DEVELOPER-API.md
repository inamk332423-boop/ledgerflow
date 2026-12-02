# Connecting your accounting system to LedgerFlow (for developers)

Two HTTP calls do almost everything. JSON in, JSON out. Any language works. A runnable example is in [../examples/software-push-example.js](../examples/software-push-example.js).

## 1. Get a token (once)

An admin makes a pairing code in the app: **More → Live Sync → Add a device → Office computer** (valid 15 minutes, works once). Then:

```
POST {SERVER}/api/pair
{"code":"ABCD-1234","name":"Accounting system"}
→ {"token":"...","deviceId":"...","role":"connector"}
```

Store the token like a password. Send it on every call as `Authorization: Bearer {token}`. Always use HTTPS on the internet. An admin can revoke it in the app (Live Sync → Devices → Remove).

## 2. Send records: `POST /api/push`

```
POST {SERVER}/api/push
{"changes":[ {"coll":"contacts","id":"x-CUST-1001","baseRev":0,"data":{...}}, ... ]}
→ {"results":[{"coll":"contacts","id":"x-CUST-1001","status":"ok","rev":1}, ...],"seq":42}
```

- `coll` is `contacts`, `receivables` (invoices), `payables` (bills) or `payments`.
- **`id` = `"x-"` + your own record id.** Sending the same id again updates that record, so the call is safe to repeat.
- `baseRev`: `0` for a new record; for an update send the `rev` you last received for that id (from a previous result or from `/api/state`).
- Up to about 100 changes per call.
- Each result has `status`: `ok`, `conflict` or `rejected`.
  - `conflict`: someone changed that record on a phone since your `baseRev`. The server keeps the phone's version, returns it in `data`, and the admin decides in the app. Take the returned `data` as the truth.
  - `rejected`: with a `reason` (see rules below). Show it to a person; do not retry unchanged.
  - Sometimes `ok` comes with a `data` field: the server adjusted the record (for example a duplicate number was renumbered). Store that version.

### Record shapes

| coll | fields |
|---|---|
| `contacts` | `id, name, phone, email, type ("client" or "supplier"), note, extId` |
| `receivables`, `payables` | `id, doc (invoice or bill number), contactId, total, date, due, note, assignee ("admin"), extId` |
| `payments` | `id, kind ("receivables" or "payables"), recordId (id of the invoice or bill), contactId, amount, date, method ("Cash" or "Bank"), ref (bank reference, optional), no (receipt number), note, by, extId` |

Dates are `YYYY-MM-DD`. Amounts are plain numbers. `contactId` and `recordId` are the `id` values you used (`x-...`). Send contacts and invoices before payments that refer to them. Keep any extra fields the server returns when you update a record (for example `note`, `follow`); send the full record back.

### Rules the server enforces

- `total` must be greater than zero, and an invoice's total cannot drop below the payments already recorded.
- A payment must refer to an existing invoice or bill, be greater than zero, and not exceed its pending balance.
- **Payments are append-only:** once saved they cannot be changed or removed. To correct one, record an opposite entry in your system and handle it as a new payment only if that is valid.
- Invoice, bill and receipt numbers (`doc`, `no`) stay unique; a clash is renumbered.

## 3. Read what phones changed: `GET /api/state`

```
GET {SERVER}/api/state?since=41&limit=200
→ {"seq":57,"more":false,"changes":[{"coll":"receivables","id":"a1b2...","rev":3,"by":"<deviceId>","data":{...}}, ...]}
```

Save `seq` and pass it as `since` next time (start at `0`). If `more` is true, call again with the new `seq`. Poll every 30 to 60 seconds. Records made on a phone have a random `id` (no `x-` prefix) and no `extId`: create them in your system and keep that `id` as the reference. To link it to your own id, send it back once with your `extId` set (use the same `id`).

Ignore other `coll` values (`team`, `settings`, `categories`, `expenses`) unless you need them.

## Other calls (admin devices only)

`POST /api/codes`, `GET /api/devices`, `DELETE /api/devices/{id}`, `GET /api/conflicts`, `POST /api/conflicts/{id}`. The app uses these on the Live Sync screen.

## Limits

Request bodies are limited to 12 MB. Failed pairing attempts are rate-limited. The token has the same access as any connected device: it can read every record.
