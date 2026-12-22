# Family App — project notes for Claude

A family organizer for two users (the user and his wife): events, tasks, birthdays and shared lists, with Hebrew voice input. Spec agreed with the user on 2026-12-09.

## Working with the user
- Explain everything in simple Hebrew, step by step. The user is not a programmer.
- Show a plan before writing significant new code.
- Free tools only. Never suggest paid services (no Claude API / paid AI for parsing, no Google Workspace features).
- Build in stages; each stage ends with something the user can try on the phone.

## Platform
- Installable web app (PWA), Hebrew UI, right-to-left. Both users have Android phones (Chrome).
- Hosting: GitHub Pages (free). Database: Firebase Firestore, Spark (free) plan. Sign-in: Firebase Auth with Google.
- Google APIs (same Google Cloud project as Firebase): Google Calendar API only. Browser-side OAuth (Google Identity Services token client), no backend server. OAuth consent screen stays in "Testing" with both users' emails as test users.
- **Privacy (user requirement, 2026-12-14):** NO access to Gmail at all, so never request any `gmail.*` or other mail scope. The only OAuth scope is `https://www.googleapis.com/auth/calendar.events`, plus the basic sign-in profile (name, email address, photo). Gmail invitations are sent by Google Calendar itself (`sendUpdates=all`), not by the app.
- Firebase web config may be public; protect data with Firestore security rules (only the two family accounts).

## Features
1. **Events → Google Calendar.** Each user has a separate personal Google Calendar; there is NO shared calendar. When creating an item the user picks who it is for: me / spouse / both.
   - The event is created in the creator's calendar. If the spouse is included, they are added as an attendee with `sendUpdates=all`, so they get a Gmail invitation with Yes/No/Maybe.
   - The creator gets no email (accepted by the user); the in-app confirmation screen is the creator's approval step.
   - No phone push notifications needed.
2. **Item types** (the app asks "what type?", answer by voice or tap):
   - Event: a regular Calendar event.
   - Task: a Calendar event titled "✔️ ...", marked free. With an hour it gets a popup alert at that hour; otherwise it is an all-day item. Google Tasks is NOT used (user decision, 2026-12-22; its API also can't store an hour, a repeat or another person).
   - Birthday: an all-day event that recurs yearly.
   - "Out of office" and "focus time" are NOT available (Workspace only), so tell the user if asked.
3. **Voice input.** A mic button uses the browser's speech recognition (he-IL), and typing/dictation is also supported. Free text, parsed by our own rules (no AI). The result always goes to a confirmation screen ("אישור אירוע") where fields can be fixed before saving. Missing fields are left empty for the user to fill in.
   - Dates: היום, מחר, מחרתיים, weekdays (ביום שלישי), בעוד שבוע / בעוד X ימים, "15 בינואר", "15/1".
   - Times: digits ("16:30", "10:30") and Hebrew number words ("בארבע", "בשש עשרה שלושים").
   - Default AM/PM rule when no qualifier is given: 1–7 → PM (13:00–19:00), 8–11 → AM, 12 → noon. Keep the rule easy to change.
   - Explicit qualifiers override the default: בבוקר, בצהריים, אחר הצהריים / אחה"צ, בערב, בלילה.
4. **Lists (instead of Google Keep).** The Keep API is not available for personal Gmail accounts, so lists live inside the app (Firestore), shared by both users. They support check off and delete. Voice commands, for example: "צור רשימה חדשה בשם קניות לסופר", "תוסיף ברוקולי לקניות".

## Releasing a new version
- Bump `APP_VERSION` in `app.js` (the screens show "גרסה N") and `CACHE` in `sw.js` on every release.
- GitHub Pages sends `Cache-Control: max-age=600`, so the service worker fetches with `cache: "no-cache"`, and the app reloads once when a new service worker takes control.
- When the user reports that "nothing changed", first ask which version number the screen shows.

## Build stages
1. Setup: GitHub repo, Firebase project (Auth with Google + Firestore), enable the Calendar and Tasks APIs, OAuth consent screen with test users.
2. App skeleton: Google sign-in, Hebrew RTL layout, installable PWA.
3. Create an event via a form → Calendar, plus the spouse invitation.
4. Mic + Hebrew parsing + type question + confirmation screen.
5. Tasks and birthdays.
6. In-app lists with voice commands.
7. Test on both phones.

## Status
- 2026-12-09: folder and spec created.
- 2026-12-14: stage 1 mostly done. Firebase project `family-app-6a7c3` (Spark) with a web app registered; config, OAuth client ID and scopes are in `firebase-config.js`. Google Auth Platform: app name "Family App", External, **Testing**, 2 test users (the user and his wife). Authorized domains: `family-app-6a7c3.firebaseapp.com`, `asaf9175.github.io`. OAuth client "Family App Web" with JS origins `https://asaf9175.github.io` and `http://localhost:8000`.
- The privacy policy URL registered with Google is `https://asaf9175.github.io/family-app/privacy.html`, so a short Hebrew privacy page must be created there.
- The repo will be public (GitHub Pages), so never commit the family's email addresses. Put them only in the Firestore security rules in the Firebase console.
- 2026-12-14: stage 2 skeleton written: `index.html`, `style.css`, `app.js` (Firebase JS SDK 10.12.2 from gstatic CDN, no build step), `manifest.webmanifest`, `sw.js` (network-first), `privacy.html`, `icons/`. The family-only check reads `family/access-check` and treats `permission-denied` as "not a family member". Local test: `python -m http.server 8000` in this folder, then open http://localhost:8000. The built-in browser pane refuses service workers, so check install support in real Chrome.
- 2026-12-14: stage 2 DONE and live at https://asaf9175.github.io/family-app/ (GitHub Pages from `main`, root). Sign-in works on the user's Android phone after `asaf9175.github.io` was added to the Firebase Auth authorized domains. Firestore rules (in the console only) allow the two family emails.
- 2026-12-14: stage 3 built and live (commit 2314c34): `google-api.js` (token + event insert), `event-form.js` (the form), and `members/{uid}` in Firestore. Option A (user decision): an event only for the spouse is created in the creator's calendar, marked transparent ("free"), and the spouse is invited. Tested locally with a fake token and a stubbed fetch. Real Google save not yet confirmed by the user.
- 2026-12-14: version 4 fixed the form being wider than the phone screen (the hidden radio inputs were full width) and stale caching on phones.
- 2026-12-14: stages 4 and 5 built (version 5). `hebrew-parser.js` is the rule-based parser (test it with `parseHebrew(text, { now, spouseNames })`). `voice.js` wraps Chrome SpeechRecognition he-IL and speechSynthesis. `voice-screen.js` is the voice screen: listen, parse, ask the type by voice or buttons when it's unknown, then open the form as the confirmation screen. The form now has types: event / task (Google Tasks `@default` list, creator only) / birthday (all-day, `RRULE:FREQ=YEARLY`). Tested locally with typed input and a stubbed fetch. The real microphone, Tasks and Calendar saves are not yet confirmed on the phone.
- 2026-12-15: version 6, a fully spoken flow (user request). After the first sentence the app asks by voice, one question at a time and only for what wasn't already said: "מה סוג האירוע המבוקש?" (event/task/birthday), then "למי מיועד האירוע?" (me/spouse/both; skipped for tasks, and when the spouse hasn't signed in it defaults to "me"). Each unclear answer is asked once more, then buttons are offered. On the form it reads a summary aloud and asks "לשמור?"; "כן" saves and "לא" or touching the form stops it. A voice "yes" saves only if a Google token is already cached, because the first permission window needs a tap. Parsers: `parseWhoAnswer`, `parseYesNo`. Tested locally with fake speech and a stubbed fetch.
- 2026-12-15: version 7. The user's phone kept "listening" for about 30 s after the sentence ended, so `listen()` in `voice.js` now decides by itself when the person is done. Quiet after the last word: 1.6 s for the first sentence, 1.0 s for answers, or 0.5 s once the answer already parses (`isComplete`). It also stops after 8 s with no speech and after 30 s at most. If the phone ignores `stop()`, it aborts after 0.6 s and uses the words heard so far.
- 2026-12-22: version 8 (user request). The first recording is only the name, kept as said. Then one question at a time: type → date → time (or "יום שלם" / "בלי שעה") → length (timed events only) → "חד פעמי?" and, if not, "מה התדירות?" → for whom → "לשמור?". Birthdays skip time, length and repeat. `listen()` has `minMs`, counted from the first word (name 4 s, date 3 s, time 2 s, length 3 s, frequency 3 s); it reopens the microphone if the phone closes it earlier. Answer parsers are in `hebrew-parser.js`; repeat rules and their Hebrew text are in `repeat.js` (no end date; the first date moves to the first matching day). The typed box still accepts a full sentence. Tested locally with fake speech and a stubbed fetch, not yet on the phone.
- 2026-12-22: version 9 (user decision). Google Tasks removed completely, including its OAuth scope. Tasks are saved only in Google Calendar, always with a date. "בלי שעה" was merged into "יום שלם" (saying it is still understood).
- 2026-12-22: version 10. The user wants a 7:00 alert on the day for all-day items. The Calendar API only allows reminders at or before the start (0-40320 minutes), so this is set once per person in the Google Calendar app (default notifications for all-day events); the app sends `useDefault: true`. The user has set it on their phone.
- 2026-12-22: version 11 (user request). Repeats on several weekdays ("בימים ראשון, שלישי, חמישי ושבת"), by voice (also letters, ranges and "כל יום חוץ מ..."), by day buttons in the frequency question, and in the form (`DAYS` option). The frequency question now listens at least 4 s, with 2 s of quiet at the end.
- Next: stage 6, in-app shared lists with voice commands.
- Stage 3 design notes: store each member's profile in Firestore on sign-in, so the spouse's email for invitations never sits in the code. New-event form; Calendar token via Google Identity Services; insert with `sendUpdates=all`.
- Confirmed by the user on 2026-12-14: Firebase Auth Google provider enabled, `asaf9175.github.io` added to Firebase Auth authorized domains, Firestore created, Calendar API and Tasks API enabled, GitHub repo `family-app` created.
