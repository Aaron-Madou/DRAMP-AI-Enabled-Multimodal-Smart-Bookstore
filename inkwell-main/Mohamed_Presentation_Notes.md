# Inkwell voice sign-up and sign-in by Mohamed Aboseria

## Task #2 — Voice sign-up and sign-in

The sign-up and sign-in screens now offer a microphone alongside the camera. During enrollment, the browser listens for three seconds and saves a numerical summary of the sound frequencies with the account. It discards the recording. During sign-in, the browser compares a fresh sample with enrolled profiles and requires a clear match before opening an active account. Silence, weak or ambiguous matches, microphone access errors, and suspended accounts have feedback.

The suggested phrase is “Inkwell is my smart bookstore.” Using the same phrase keeps the demo samples more comparable. The matcher compares sound features and does not transcribe the words. Matching and storage happen in the browser. This is a classroom prototype. The thresholds need testing with real speakers, and the feature does not provide replay protection.

**Files:** `index.html`, `js/voice.js`, `js/views-account.js`, `js/handlers.js`, `js/app.js`, `tests/voice.test.js`

## Live demo

1. Run `python3 -m http.server 8000` inside `inkwell-main` and open `http://localhost:8000`.
2. Open Register, enter a name and initial deposit, and select **Record voice sample**. Allow microphone access. Say the phrase once recording starts and create the account.
3. Sign out. Open Sign in, select **Record voice sample**, repeat the phrase at a similar distance, and show the signed-in account.
4. If time allows, try a silent recording to show the feedback.


On wider screens, **Create account** sits just below the name and deposit panel. On narrow screens, it follows the sample controls.

## Verification

Live microphone test by Mohamed Aboseria (@Maboseria1): I tested voice registration and sign-in in Chrome on macOS. I registered a test account by voice, signed out, and successfully signed back into the same account by voice.

Run `node --test tests/*.test.js`. The voice tests cover silence, matching, and ambiguous samples using synthetic audio. Test registration and sign-in with a real microphone on the presentation laptop.

## Short speaking script

> I added a microphone option for registration and sign-in. The browser captures a short sample, saves a numerical voice profile, and compares it with a fresh sample when you sign in. I’ll register an account, sign out, and sign back in using the microphone.
