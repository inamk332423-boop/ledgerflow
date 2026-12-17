/* The help library (lessons, some with a short video) and the "what's new" notes shown once after an update.
   To announce a new feature: add a release at the TOP of RELEASES (and a lesson, and a video in www/videos/ if it helps).
   Everyone gets the notice the next time they open the updated app. */
(function (root) {
  'use strict';
  /* go: the screen the "Try it now" button opens. video: a file in www/videos/ (optional). */
  const LESSONS = [
    { id: 'start', icon: '🚀', title: 'Get started', go: 'home', steps: [
      'Open the app and choose your language: English, Urdu or Arabic.',
      'Tap "Create company account", fill in the company, your name, mobile number and a 6-digit PIN, and confirm with the SMS code.',
      'You are the admin. Add people under More → Team & access and give each one a mobile number and PIN.',
      'Next time, log in with your mobile number and PIN.'] },
    { id: 'record', icon: '🧾', title: 'Add a receivable or a payable', go: 'receivables', steps: [
      'Open Receivable (money clients owe you) or Payable (money you owe), then tap the + button.',
      'Choose the client or supplier, or pick "New" and type the name and mobile number.',
      'Type the total and the due date. Attach the invoice from the photo library, the camera, a file or WhatsApp if you want.',
      'Tap Save. The record shows what is paid and what is pending.'] },
    { id: 'payment', icon: '💵', title: 'Record a payment and keep the slip', go: 'receivables', steps: [
      'Open the receivable or payable and scroll to "Record payment".',
      'Type the amount and choose Cash or Bank. For Bank you can type the bank reference.',
      'Attach the slip (photo, file or WhatsApp screenshot). It is saved as a PDF.',
      'Tap Save payment. A receipt can be shared from the payment row.'] },
    { id: 'crop', icon: '📷', title: 'Photos: crop, straighten and clean', video: 'videos/crop.mp4', go: 'expenses', steps: [
      'Take a photo or choose one. The crop screen opens and finds the slip by itself.',
      'If the corners are not exact, touch near a corner and drag it. Use "Whole photo" to start again, or "Rotate".',
      'Tap Crop. Shadows are removed and the text is sharpened. Choose Clear colour or Black & white.',
      'Tap "Use this". "Keep original" skips all of this.'] },
    { id: 'whatsapp', icon: '💬', title: 'WhatsApp: reminders and slip screenshots', go: 'receivables', steps: [
      'To remind a client, tap the green WhatsApp button on a receivable. The message is ready to send.',
      'To keep a slip that a client sent you on WhatsApp, tap WhatsApp in the attach buttons, open the slip and take a screenshot.',
      'Come back to LedgerFlow and tap "Add my screenshot". Crop it and it is attached.'] },
    { id: 'import', icon: '📥', title: 'Bring in your Excel files automatically', video: 'videos/import.mp4', go: 'sync', steps: [
      'Open More → Sync Center and choose your files exactly as they are: Excel, CSV, or a ZIP with the sheets and scanned invoices together.',
      'LedgerFlow works out the columns by itself. You see what it found: new records, updates, and problems.',
      'Tap Import. Scanned files are attached to the invoice with the same number.',
      'Importing the same file again changes nothing.'] },
    { id: 'export', icon: '📤', title: 'Export in your own format', go: 'sync', steps: [
      'Open More → Sync Center → Export in your own format.',
      'Each list comes out with the same column names and order as the files you imported, plus an "Attachment file" column.',
      'Choose "Everything + files (ZIP)" to get the workbook and every invoice and slip in one file.'] },
    { id: 'contact', icon: '👥', title: 'Add a mobile number later', video: 'videos/contact.mp4', go: 'receivables', steps: [
      'Forgot the mobile number when you made a client? Open the receivable or payable.',
      'Under the name it says "No mobile number yet". Tap "Add mobile number".',
      'Type the number and Save. You come back to the same record, and the WhatsApp reminder works.'] },
    { id: 'login', icon: '🔐', title: 'Stay logged in and use your face', video: 'videos/login.mp4', go: 'settings', steps: [
      'On the login page keep the tick "Keep me logged in on this phone" to open straight in next time. Untick it for a one-time login.',
      'Under My account turn on "Face / fingerprint lock" to open the app with your face or fingerprint.',
      'If the face check does not work, the PIN pad is always there.'] },
    { id: 'voice', icon: '🎤', title: 'Find people by voice, and remind everyone', go: 'receivables', steps: [
      'On Receivable, Payable or Contacts tap the microphone next to the search box and say a name. The list shows the matches.',
      'The microphone listens in the language you chose for the app. Allow the microphone the first time you are asked.',
      'On Receivable tap "Remind all on WhatsApp". Choose everyone who owes, or only overdue clients.',
      'WhatsApp opens for one client at a time with the message ready. Press send in WhatsApp, come back, and tap Send for the next client.'] },
    { id: 'team', icon: '🛡️', title: 'Team and access (admin)', go: 'team', steps: [
      'Open More → Team & access and add a person with a mobile number and a PIN.',
      'Choose what each person can open under Access.',
      'A removed person can no longer log in, but their old entries stay in your records under their name.'] },
    { id: 'safe', icon: '💾', title: 'Your data is safe', go: 'settings', steps: [
      'Every change is sent to the server a moment after you save. The line under the title shows "Saved on the server".',
      'Admins can download a full copy and export everything to Excel at any time.',
      'The server also keeps automatic backups.'] },
    { id: 'lang', icon: '🌐', title: 'Change the language', go: 'settings', steps: [
      'Tap the globe button at the top, or open Settings.',
      'Choose English, اردو or العربية. The whole app changes, including right-to-left writing.'] }
  ];

  /* newest first. id must be unique; the notice is shown once per person for each new id. */
  const RELEASES = [
    { id: 'r2026-12-17', date: '2026-12-17', title: 'Free and Premium plans', text: 'Free: you plus one employee. Premium: unlimited employees, Excel import and the office computer connection. See More → Team & access.', lesson: 'team' },
    { id: 'r2026-12-16b', date: '2026-12-16', title: 'Voice search and Remind all', text: 'Say a name to find a client, and send WhatsApp reminders to every client who owes, one tap each.', lesson: 'voice' },
    { id: 'r2026-12-16', date: '2026-12-16', title: 'Help library and video guides', text: 'Short lessons and videos inside the app. Open More → Help library any time.', lesson: 'start' },
    { id: 'r2026-12-15b', date: '2026-12-15', title: 'Add a missing mobile number later', text: 'Forgot the number when you made a client? Add it from the receivable or payable.', lesson: 'contact' },
    { id: 'r2026-12-15a', date: '2026-12-15', title: 'Stay logged in, and open with your face', text: 'Keep me logged in on the login page, and a face or fingerprint lock under My account.', lesson: 'login' },
    { id: 'r2026-12-14b', date: '2026-12-14', title: 'Cleaner photos and WhatsApp screenshots', text: 'Crop, straighten and clean slips and invoices. Drag the corners if needed.', lesson: 'crop' },
    { id: 'r2026-12-14a', date: '2026-12-14', title: 'Excel files read automatically', text: 'Bring in your own Excel files without matching columns, and export in the same format.', lesson: 'import' }
  ];

  const KEY = 'lf_seen_release';
  const store = () => { try { return root.localStorage; } catch (e) { return null; } };
  const L = {
    LESSONS, RELEASES,
    lesson: (id) => LESSONS.find((x) => x.id === id) || null,
    latest: () => RELEASES[0].id,
    seen: () => { const s = store(); return s ? s.getItem(KEY) : null; },
    /* releases the person has not seen yet. A brand-new person (nothing seen, no records) is not shown history. */
    unseen() {
      const s = L.seen(); if (s === null) return [];
      const i = RELEASES.findIndex((r) => r.id === s); return i < 0 ? RELEASES.slice(0, 3) : RELEASES.slice(0, i);
    },
    markSeen() { const s = store(); if (s) s.setItem(KEY, RELEASES[0].id); },
    /* first start on this phone: remember the newest release without announcing it */
    firstRun() { const s = store(); if (s && s.getItem(KEY) === null) s.setItem(KEY, RELEASES[0].id); },
    /* for people who were using the app before this existed: announce the newest releases once */
    legacyStart(hadData) { const s = store(); if (s && s.getItem(KEY) === null && hadData) s.setItem(KEY, 'none'); }
  };
  root.Library = L; if (typeof module !== 'undefined' && module.exports) module.exports = L;
})(typeof window !== 'undefined' ? window : globalThis);
