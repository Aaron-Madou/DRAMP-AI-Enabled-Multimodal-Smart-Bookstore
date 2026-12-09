'use strict';
// Blink liveness check (Task #10).
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/liveness.js');

const { BlinkChecker, CONFIG } = L;
const OPEN = [0.05, 0.08];   // both eyes open
const SHUT = [0.8, 0.85];    // both eyes shut
const WINK = [0.8, 0.05];    // one eye shut

/** Feeds frames [left, right] (or null = no face) to a checker, 100 ms apart, starting at t0. */
function feed(checker, frames, t0 = 0, step = 100) {
  let status = checker.status();
  frames.forEach((f, i) => {
    const t = t0 + i * step;
    status = f === null
      ? checker.update({ t, faces: 0, left: NaN, right: NaN })
      : checker.update({ t, faces: 1, left: f[0], right: f[1] });
  });
  return status;
}
const repeat = (frame, n) => Array.from({ length: n }, () => frame);

test('settings make sense: the open line sits below the closed line', () => {
  assert.ok(CONFIG.OPEN_BELOW < CONFIG.CLOSE_ABOVE);
  assert.ok(Object.isFrozen(CONFIG));
});

// ---- reading MediaPipe results -----------------------------------------

test('sampleFromResult reads the face count and both eye-blink scores', () => {
  const result = {
    faceLandmarks: [[{}]],
    faceBlendshapes: [{ categories: [
      { categoryName: 'browDownLeft', score: 0.9 },
      { categoryName: 'eyeBlinkLeft', score: 0.7 },
      { categoryName: 'eyeBlinkRight', score: 0.6 },
    ] }],
  };
  assert.deepEqual(L.sampleFromResult(result, 5), { t: 5, faces: 1, left: 0.7, right: 0.6 });
});

test('sampleFromResult copes with no face, no blendshapes and junk', () => {
  for (const r of [undefined, null, {}, { faceLandmarks: [] }, { faceLandmarks: [[{}]] }, { faceLandmarks: [[{}]], faceBlendshapes: [{ categories: [] }] }]) {
    const s = L.sampleFromResult(r, 1);
    assert.equal(Number.isNaN(s.left), true);
    assert.equal(Number.isNaN(s.right), true);
  }
  assert.equal(L.sampleFromResult({ faceLandmarks: [[{}], [{}]], faceBlendshapes: [] }, 1).faces, 2);
});

// ---- the blink itself ----------------------------------------------------

test('open eyes, a blink, open eyes again: passes', () => {
  const c = new BlinkChecker();
  const status = feed(c, [...repeat(OPEN, 4), SHUT, SHUT, OPEN]);
  assert.equal(status.passed, true);
  assert.equal(status.done, true);
  assert.equal(status.blinks, 1);
});

test('the phases go waiting -> ready -> closed -> passed', () => {
  const c = new BlinkChecker();
  const seen = [];
  [...repeat(OPEN, 4), SHUT, OPEN].forEach((f, i) => {
    const phase = c.update({ t: i * 100, faces: 1, left: f[0], right: f[1] }).phase;
    if (seen[seen.length - 1] !== phase) seen.push(phase);
  });
  assert.deepEqual(seen, ['waiting', 'ready', 'closed', 'passed']);
});

test('a single frame of closed eyes is enough, because real blinks are fast', () => {
  assert.equal(feed(new BlinkChecker(), [...repeat(OPEN, 3), SHUT, OPEN]).passed, true);
});

// ---- things that must NOT pass ------------------------------------------

test('a photo (eyes open and perfectly still) never passes and times out', () => {
  const c = new BlinkChecker();
  const status = feed(c, repeat(OPEN, 200)); // 200 frames x 100 ms = 20 s
  assert.equal(status.passed, false);
  assert.equal(status.done, true);
  assert.equal(status.reason, 'timeout');
});

test('a photo with a little sensor noise still does not pass', () => {
  const c = new BlinkChecker();
  const noisy = Array.from({ length: 200 }, (_, i) => [0.05 + (i % 7) * 0.03, 0.06 + (i % 5) * 0.03]); // never above 0.3
  const status = feed(c, noisy);
  assert.equal(status.passed, false);
  assert.equal(status.reason, 'timeout');
});

test('eyes that start closed and stay closed never pass', () => {
  const status = feed(new BlinkChecker(), repeat(SHUT, 200));
  assert.equal(status.passed, false);
  assert.equal(status.reason, 'timeout');
});

test('a blink before open eyes were seen long enough does not count', () => {
  // only 2 open frames (needs 3), then a blink
  const status = feed(new BlinkChecker(), [OPEN, OPEN, SHUT, OPEN]);
  assert.equal(status.passed, false);
  assert.equal(status.phase, 'waiting');
});

test('a wink (one eye) is not a blink', () => {
  const status = feed(new BlinkChecker(), [...repeat(OPEN, 4), WINK, WINK, OPEN, OPEN]);
  assert.equal(status.passed, false);
  assert.equal(status.phase, 'ready');
});

test('scores that hover between the open and closed lines do not flicker into a blink', () => {
  const middle = [0.45, 0.45]; // above the open line, below the closed line
  const status = feed(new BlinkChecker(), [...repeat(OPEN, 4), middle, OPEN, middle, OPEN, middle, OPEN]);
  assert.equal(status.passed, false);
});

test('eyes held shut for too long are not a blink, even if they reopen afterwards', () => {
  const frames = [...repeat(OPEN, 4), ...repeat(SHUT, 20), ...repeat(OPEN, 5)]; // 2 s shut at 100 ms steps
  const status = feed(new BlinkChecker(), frames);
  assert.equal(status.passed, false);
  assert.equal(status.phase, 'ready'); // started over, then saw open eyes again, but no blink
});

test('after eyes held shut, a normal blink still works', () => {
  const frames = [...repeat(OPEN, 4), ...repeat(SHUT, 20), ...repeat(OPEN, 5), SHUT, OPEN];
  assert.equal(feed(new BlinkChecker(), frames).passed, true);
});

test('two faces in view fail straight away', () => {
  const c = new BlinkChecker();
  feed(c, repeat(OPEN, 4));
  const status = c.update({ t: 500, faces: 2, left: 0.8, right: 0.8 });
  assert.equal(status.passed, false);
  assert.equal(status.reason, 'multiple-faces');
});

test('losing the face for a while throws away progress', () => {
  const c = new BlinkChecker();
  feed(c, repeat(OPEN, 4)); // ready
  const status = feed(c, [...repeat(null, 20), SHUT, OPEN], 400); // 2 s with nobody there, then a lone blink
  assert.equal(status.passed, false);
  assert.equal(status.phase, 'waiting');
});

test('a short dropout does not reset the check', () => {
  const c = new BlinkChecker();
  feed(c, repeat(OPEN, 4));
  const status = feed(c, [null, null, SHUT, OPEN], 400);
  assert.equal(status.passed, true);
});

test('missing face breaks the open-eyes streak', () => {
  const status = feed(new BlinkChecker(), [OPEN, OPEN, null, OPEN, SHUT, OPEN]);
  assert.equal(status.passed, false);
});

test('a frozen camera still times out because tick() keeps the clock moving', () => {
  const c = new BlinkChecker();
  c.update({ t: 0, faces: 1, left: 0.05, right: 0.05 });
  assert.equal(c.tick(5000).done, false);
  const status = c.tick(10001);
  assert.equal(status.reason, 'timeout');
});

test('a finished check stays finished', () => {
  const c = new BlinkChecker();
  feed(c, [...repeat(OPEN, 4), SHUT, OPEN]);
  assert.equal(c.update({ t: 99999, faces: 2, left: 0, right: 0 }).passed, true);
  const f = new BlinkChecker();
  feed(f, repeat(OPEN, 200));
  assert.equal(f.update({ t: 99999, faces: 1, left: 0.9, right: 0.9 }).reason, 'timeout');
});

test('BLINKS can ask for more than one blink', () => {
  const c = new BlinkChecker({ BLINKS: 2 });
  let s = feed(c, [...repeat(OPEN, 4), SHUT, OPEN]);
  assert.equal(s.passed, false);
  assert.equal(s.blinks, 1);
  s = feed(c, [SHUT, OPEN], 1000);
  assert.equal(s.passed, true);
});

// ---- the browser loop, with a pretend camera and model -------------------

function pretend(frames) {
  const video = { isConnected: true, readyState: 4, currentTime: 0 };
  let i = 0;
  const detector = {
    detectForVideo() {
      const f = frames[Math.min(i, frames.length - 1)];
      i += 1;
      video.currentTime += 0.04; // a new camera frame has arrived
      return f === null
        ? { faceLandmarks: [], faceBlendshapes: [] }
        : { faceLandmarks: [[{}]], faceBlendshapes: [{ categories: [
          { categoryName: 'eyeBlinkLeft', score: f[0] }, { categoryName: 'eyeBlinkRight', score: f[1] }] }] };
    },
  };
  let clock = 0;
  return { video, detector, now: () => (clock += 100), pollMs: 0 };
}

test('runBlinkCheck: a blink on the pretend camera passes', async () => {
  const rig = pretend([...repeat(OPEN, 4), SHUT, SHUT, OPEN, OPEN]);
  const phases = [];
  const out = await L.runBlinkCheck(rig.video, { ...rig, onPhase: s => phases.push(s.phase) });
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(phases, ['waiting', 'ready', 'closed', 'passed']);
});

test('runBlinkCheck: a photo on the pretend camera times out', async () => {
  const rig = pretend(repeat(OPEN, 10));
  assert.deepEqual(await L.runBlinkCheck(rig.video, rig), { ok: false, reason: 'timeout' });
});

test('runBlinkCheck: a camera that stops sending frames times out too', async () => {
  const rig = pretend([]);
  rig.video.currentTime = 0;
  rig.detector.detectForVideo = () => { throw new Error('should not be called when readyState is low'); };
  rig.video.readyState = 0;
  assert.deepEqual(await L.runBlinkCheck(rig.video, rig), { ok: false, reason: 'timeout' });
});

test('runBlinkCheck: stops quietly when the page moves on', async () => {
  const rig = pretend(repeat(OPEN, 10));
  let calls = 0;
  const out = await L.runBlinkCheck(rig.video, { ...rig, isActive: () => ++calls < 3 });
  assert.deepEqual(out, { ok: false, reason: 'stopped' });
});

test('runBlinkCheck: two faces are refused', async () => {
  const rig = pretend([...repeat(OPEN, 3)]);
  rig.detector.detectForVideo = () => { rig.video.currentTime += 0.04; return { faceLandmarks: [[{}], [{}]], faceBlendshapes: [] }; };
  assert.deepEqual(await L.runBlinkCheck(rig.video, rig), { ok: false, reason: 'multiple-faces' });
});

test('runBlinkCheck: a model error reaches the caller', async () => {
  const rig = pretend([OPEN]);
  rig.detector.detectForVideo = () => { throw new Error('model crashed'); };
  await assert.rejects(L.runBlinkCheck(rig.video, rig), /model crashed/);
});

test('getDetector outside a browser fails with a clear LivenessError and can be retried', async () => {
  for (let i = 0; i < 2; i++) {
    await assert.rejects(L.getDetector(), e => e instanceof L.LivenessError && e.code === 'unavailable');
  }
});
