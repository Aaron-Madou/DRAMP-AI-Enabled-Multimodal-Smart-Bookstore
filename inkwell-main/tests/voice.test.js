'use strict';
// Voice sign-up and sign-in (Task #2) submitted and live-tested by Mohamed Aboseria (@Maboseria1).
const test = require('node:test');
const assert = require('node:assert/strict');
const Voice = require('../js/voice.js');

const sampleRate = 48000;
const fftSize = 2048;
function frames(peak, gain = 0, rms = 0.05) {
  const spectrum = Float32Array.from({ length: fftSize / 2 }, (_, bin) =>
    -75 + gain + 30 * Math.exp(-((bin * sampleRate / fftSize - peak) ** 2) / 40000));
  return Array.from({ length: 12 }, () => ({ rms, spectrum }));
}

test('voice signature ignores silence and requires enough audible frames', () => {
  assert.equal(Voice.signature(frames(400, 0, 0), sampleRate, fftSize), null);
  assert.equal(Voice.signature(frames(400).slice(0, 7), sampleRate, fftSize), null);
});

test('voice matching tolerates a gain change and rejects a different spectrum', () => {
  const enrolled = Voice.signature(frames(400), sampleRate, fftSize);
  const match = Voice.signature(frames(400, 8), sampleRate, fftSize);
  const other = Voice.signature(frames(1600), sampleRate, fftSize);
  const users = [{ id: 'voice', voiceSample: enrolled }, { id: 'face', sample: [1] }];
  assert.equal(Voice.nearest(match, users).id, 'voice');
  assert.equal(Voice.nearest(other, users), null);
  assert.equal(Voice.nearest(match, [...users, { id: 'duplicate', voiceSample: enrolled }]), null);
});

function recordingBrowser(getUserMedia) {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const module = { exports: {} };
  let now = 0;
  let closed = 0;
  class AudioContext {
    sampleRate = 48000;
    async resume() {}
    async close() { closed++; }
    createAnalyser() {
      return {
        frequencyBinCount: 1024,
        getFloatTimeDomainData: data => data.fill(0.05),
        getFloatFrequencyData: data => data.fill(-40),
      };
    }
    createMediaStreamSource() { return { connect() {} }; }
  }
  runInNewContext(readFileSync(require.resolve('../js/voice.js'), 'utf8'), {
    module,
    window: { AudioContext },
    navigator: { mediaDevices: { getUserMedia } },
    performance: { now: () => now },
    setTimeout: (callback, delay) => { now += delay; callback(); },
  });
  return { record: module.exports.record, closed: () => closed };
}

test('recording reports 3, 2, 1 and releases the microphone on completion', async () => {
  let stopped = 0;
  const browser = recordingBrowser(async () => ({
    getTracks: () => [{ stop: () => stopped++ }],
  }));
  const progress = [];
  const sample = await browser.record(new AbortController().signal, seconds => progress.push(seconds));
  assert.ok(sample.length > 0);
  assert.deepEqual(progress, [3, 2, 1]);
  assert.equal(stopped, 1);
  assert.equal(browser.closed(), 1);
});

test('recording closes the audio context when permission is denied', async () => {
  const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  const browser = recordingBrowser(async () => { throw denied; });
  await assert.rejects(browser.record(new AbortController().signal, () => assert.fail()), denied);
  assert.equal(browser.closed(), 1);
});

test('cancelling a recording releases the microphone and returns no sample', async () => {
  let stopped = 0;
  const browser = recordingBrowser(async () => ({
    getTracks: () => [{ stop: () => stopped++ }],
  }));
  const controller = new AbortController();
  assert.equal(await browser.record(controller.signal, () => controller.abort()), null);
  assert.equal(stopped, 1);
  assert.equal(browser.closed(), 1);
});
