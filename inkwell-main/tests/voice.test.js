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
