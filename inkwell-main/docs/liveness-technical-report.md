# Technical report: Blink liveness check (Task #10)

Branch: `feature/liveness-check`  |  Live-tested by: ________ (not yet tested with a real face)

## 1. What was done
Face sign-in and face registration now ask the person to **blink once** before the face is read. If no real blink is seen within 10 seconds, nothing happens.

## 2. Why
The old face login compared a tiny picture of the camera frame to saved ones. Holding up a photo of someone would work. A photo cannot blink, so asking for a blink blocks that trick. Analogy: a bouncer who asks you to wave, not only to show your ID photo.

## 3. How, in simple terms
1. The camera preview is watched by MediaPipe Face Landmarker, a free face model that runs in the browser. For each frame it gives a score for each eye, from 0 (open) to 1 (shut).
2. A small "referee" (`BlinkChecker`) follows the scores: first it needs open eyes for a few frames, then it asks for a blink, then it needs both eyes shut and then open again.
3. Only after the referee says "passed" does the old face matcher run. So the blink is tied to the same moment as the match.
4. Safety rules: a wink does not count, eyes held shut too long do not count, two faces fail, a lost face restarts the check, and the whole check times out after 10 s.
5. The library loads only when someone uses face sign-in, so other pages are not slowed.

## 4. New files
| File | Purpose |
|---|---|
| `js/liveness.js` | All the blink logic (attached as `Inkwell.Liveness`) |
| `tests/liveness.test.js` | 28 automatic tests |
| `vendor/mediapipe/*` | MediaPipe 1.3.0 library files (Apache-2.0) + README |
| `vendor/mediapipe/face_landmarker.task` | Model file, downloaded by hand (see vendor README) |
| `docs/liveness-technical-report.md` | This report |

## 5. Names used in `js/liveness.js`
**Constants**
- `CONFIG` (frozen): `CLOSE_ABOVE 0.5` eyes count as shut above this; `OPEN_BELOW 0.35` eyes count as open below this (the gap stops flicker); `OPEN_FRAMES 3` open frames needed first; `MAX_CLOSED_MS 1500` longest allowed shut time; `NO_FACE_MS 1500` face missing this long restarts; `TIMEOUT_MS 10000` total time; `BLINKS 1` blinks needed; `POLL_MS 40` how often to look for a new frame.
- `BASE`, `MODEL`: folder and model file paths.

**Class `LivenessError`**: an Error with a `code`: `unavailable` or `model-missing`.

**Class `BlinkChecker`**: fields `cfg`, `phase` (waiting, ready, closed, passed, failed), `reason`, `blinks`, `startedAt`, `lastFaceAt`, `closedAt`, `openStreak`. Methods: `status()`, `fail(reason)`, `restart()`, `tick(t)` (time-only checks), `update(sample)` (feed one frame).

**Functions**
- `sampleFromResult(result, t)`: turns a MediaPipe result into `{ t, faces, left, right }`.
- `getDetector()`: loads MediaPipe once and caches it (GPU first, CPU fallback). Retry is possible after a failure.
- `runBlinkCheck(video, options)`: the loop. Returns `{ ok: true }` or `{ ok: false, reason }` (`timeout`, `multiple-faces`, `stopped`), or throws `LivenessError`.
- Helpers: `isNum`, `sleep`, `loadScript`, `createDetector`.

## 6. Original code that was changed
**`js/handlers.js`**
- Added: `LIVENESS_PROMPTS`, `LIVENESS_FAILURES`, `liveBusy`, and `async function confirmLive()`. It shows prompts in `#cam-status`, disables `#scan-btn` while running, and returns true only after a blink.
- `faceLogin()` is now `async` and has this new line before matching: `if (!(await confirmLive())) return;`
- `faceCapture()` is now `async` and has: `if (!(await confirmLive())) return say('#sample-state', 'No sample saved. Blink once when asked.');`
- Nothing else in the file changed (voice, cart, cards untouched).

**`js/views-account.js`**: camera hint text changed from `Face data stays on this computer.` to `You will be asked to blink once. Face data stays on this computer.`

**`index.html`**
- Added `<script src="js/liveness.js"></script>` after `biometric.js`.
- Security policy: `script-src 'self'` became `script-src 'self' 'wasm-unsafe-eval'`. MediaPipe needs this to run WebAssembly. It does **not** allow inline scripts or other websites.

## 7. How to test
1. `node --test tests/*.test.js` (all should pass).
2. Serve with `python3 -m http.server 8000`, open the site, turn the camera on.
3. Manual checklist: blink once, sign-in proceeds. Keep eyes open, message says it could not see a blink after about 10 s. Hold up a phone photo, same failure. Wink only, fails. Two people in frame, refused. Remove the model file, clear "not set up" message.

## 8. Honest limits
- Stops photos and still images. A **video replay** of a blinking person could still pass.
- Thresholds 0.5 / 0.35 were chosen from the model's documented range and are untested on real faces. Tune `CONFIG` if blinks are missed.
- The face matcher itself (16x16 signature) is still demo-grade.
