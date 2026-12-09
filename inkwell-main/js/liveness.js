/* Blink liveness check (Task #10). A still photo cannot blink, so asking for a blink before the
   face match stops "hold a photo up to the camera" logins.
   Two halves in one file, like biometric.js:
   - BlinkChecker and sampleFromResult are pure logic, tested in Node (tests/liveness.test.js).
   - getDetector and runBlinkCheck run only in the browser. They load MediaPipe from vendor/mediapipe/
     the first time someone uses face sign-in, so pages that never need it pay nothing.
   Limit: this stops photos and still images. A video replay of a blinking person could still pass. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else (root.Inkwell = root.Inkwell || {}).Liveness = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  /** Tunable numbers. Eye scores run from 0 (wide open) to 1 (fully shut). */
  const CONFIG = Object.freeze({
    CLOSE_ABOVE: 0.5,    // both eyes above this = closed
    OPEN_BELOW: 0.35,    // both eyes below this = open (the gap to CLOSE_ABOVE stops flicker)
    OPEN_FRAMES: 3,      // open eyes needed this many frames in a row before we ask for the blink
    MAX_CLOSED_MS: 1500, // eyes shut longer than this is not a blink
    NO_FACE_MS: 1500,    // face missing this long restarts the check
    TIMEOUT_MS: 10000,   // total time allowed for the whole check
    BLINKS: 1,           // blinks required
    POLL_MS: 40,         // how often the browser loop looks for a new camera frame
  });

  const BASE = 'vendor/mediapipe';
  const MODEL = `${BASE}/face_landmarker.task`;

  /** code: 'unavailable' (library could not load) or 'model-missing' (face_landmarker.task not installed). */
  class LivenessError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  const isNum = n => typeof n === 'number' && Number.isFinite(n);

  /** Turns one MediaPipe result into the small sample the checker understands. */
  function sampleFromResult(result, t) {
    const faces = result && Array.isArray(result.faceLandmarks) ? result.faceLandmarks.length : 0;
    const first = faces && Array.isArray(result.faceBlendshapes) ? result.faceBlendshapes[0] : null;
    const cats = first && Array.isArray(first.categories) ? first.categories : [];
    const score = name => { const c = cats.find(x => x.categoryName === name); return c ? c.score : NaN; };
    return { t, faces, left: score('eyeBlinkLeft'), right: score('eyeBlinkRight') };
  }

  /**
   * Watches eye scores over time and decides whether a real blink happened.
   * phase: waiting (looking for open eyes) -> ready (asks for the blink) -> closed -> passed | failed.
   * Feed it samples { t, faces, left, right } with update(); call tick(t) when no new frame arrived.
   */
  class BlinkChecker {
    constructor(options = {}) {
      this.cfg = { ...CONFIG, ...options };
      this.phase = 'waiting';
      this.reason = null;
      this.blinks = 0;
      this.startedAt = null;
      this.lastFaceAt = null;
      this.closedAt = null;
      this.openStreak = 0;
    }

    status() {
      return { phase: this.phase, blinks: this.blinks, passed: this.phase === 'passed', done: this.phase === 'passed' || this.phase === 'failed', reason: this.reason };
    }

    fail(reason) { this.phase = 'failed'; this.reason = reason; return this.status(); }

    restart() { this.phase = 'waiting'; this.openStreak = 0; this.closedAt = null; this.blinks = 0; }

    /** Time-only checks: the overall timeout, and a face that stays missing. */
    tick(t) {
      if (this.phase === 'passed' || this.phase === 'failed') return this.status();
      if (this.startedAt === null) { this.startedAt = t; this.lastFaceAt = t; }
      if (t - this.startedAt > this.cfg.TIMEOUT_MS) return this.fail('timeout');
      if (t - this.lastFaceAt > this.cfg.NO_FACE_MS && this.phase !== 'waiting') this.restart();
      return this.status();
    }

    update(sample) {
      if (this.phase === 'passed' || this.phase === 'failed') return this.status();
      const { t, faces, left, right } = sample;
      if (this.startedAt === null) { this.startedAt = t; this.lastFaceAt = t; }
      if (t - this.startedAt > this.cfg.TIMEOUT_MS) return this.fail('timeout');
      if (faces > 1) return this.fail('multiple-faces');
      if (faces < 1 || !isNum(left) || !isNum(right)) { // nobody there: the open-eyes streak is broken, only the clock matters
        if (this.phase === 'waiting') this.openStreak = 0;
        return this.tick(t);
      }

      this.lastFaceAt = t;
      const closed = Math.min(left, right) > this.cfg.CLOSE_ABOVE;  // both eyes shut (a wink does not count)
      const open = Math.max(left, right) < this.cfg.OPEN_BELOW;      // both eyes clearly open

      if (this.phase === 'waiting') {
        this.openStreak = open ? this.openStreak + 1 : 0;
        if (this.openStreak >= this.cfg.OPEN_FRAMES) this.phase = 'ready';
      } else if (this.phase === 'ready') {
        if (closed) { this.phase = 'closed'; this.closedAt = t; }
      } else if (this.phase === 'closed') {
        if (open) {
          this.blinks += 1;
          if (this.blinks >= this.cfg.BLINKS) { this.phase = 'passed'; return this.status(); }
          this.phase = 'ready';
        } else if (t - this.closedAt > this.cfg.MAX_CLOSED_MS) {
          this.restart(); // eyes held shut: that is not a blink, so start over
        }
      }
      return this.status();
    }
  }

  // ---- browser only ----------------------------------------------------

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = root.document.createElement('script');
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new LivenessError('unavailable', `Could not load ${src}`));
      root.document.head.appendChild(el);
    });
  }

  async function createDetector() {
    if (!root.document) throw new LivenessError('unavailable', 'The blink check needs a browser.');
    let probe;
    try { probe = await root.fetch(MODEL, { method: 'HEAD' }); }
    catch { throw new LivenessError('unavailable', 'Could not reach the face model.'); }
    if (!probe.ok) throw new LivenessError('model-missing', `Missing ${MODEL}`);

    if (!root.Vision) await loadScript(`${BASE}/vision_bundle.js`);
    const { FilesetResolver, FaceLandmarker } = root.Vision || {};
    if (!FilesetResolver || !FaceLandmarker) throw new LivenessError('unavailable', 'MediaPipe did not load.');
    const fileset = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
    const make = delegate => FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true, // 2 faces so we can refuse a crowd
    });
    try { return await make('GPU'); } catch { return make('CPU'); }
  }

  let detectorPromise = null;
  /** Loads MediaPipe once and reuses it. A failed load can be retried. */
  function getDetector() {
    if (!detectorPromise) {
      detectorPromise = createDetector().catch(e => {
        detectorPromise = null;
        throw e instanceof LivenessError ? e : new LivenessError('unavailable', e && e.message);
      });
    }
    return detectorPromise;
  }

  /**
   * Looks at the camera until a blink is seen, time runs out, or the page moves on.
   * Resolves { ok: true } or { ok: false, reason: 'timeout' | 'multiple-faces' | 'stopped' }.
   * Rejects with a LivenessError when the library or model is not available.
   * detector, now, pollMs and blinks can be replaced so the loop can be tested without a camera.
   */
  async function runBlinkCheck(video, { isActive = () => true, onPhase = () => {}, detector, now, pollMs = CONFIG.POLL_MS, blinks } = {}) {
    const det = detector || await getDetector();
    const clock = now || (() => root.performance.now());
    const checker = new BlinkChecker(blinks ? { BLINKS: blinks } : {});
    let lastTime = -1;
    let lastPhase = null;
    for (;;) {
      if (!isActive()) return { ok: false, reason: 'stopped' };
      const t = clock();
      let status;
      if (video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        status = checker.update(sampleFromResult(det.detectForVideo(video, t), t));
      } else {
        status = checker.tick(t); // no new frame yet: keep the clock honest
      }
      if (status.phase !== lastPhase) { lastPhase = status.phase; onPhase(status); }
      if (status.done) return status.passed ? { ok: true } : { ok: false, reason: status.reason };
      await sleep(pollMs);
    }
  }

  return { CONFIG, LivenessError, sampleFromResult, BlinkChecker, getDetector, runBlinkCheck };
});
