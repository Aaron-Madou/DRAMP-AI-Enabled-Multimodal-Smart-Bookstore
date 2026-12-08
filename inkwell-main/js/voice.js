/* Local voice matching for the classroom demo. Only the feature vector is saved. */
// Voice sign-up and sign-in (Task #2) submitted and live-tested by Mohamed Aboseria (@Maboseria1).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.Inkwell = root.Inkwell || {}).Voice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EDGES = [100, 180, 270, 380, 530, 720, 960, 1280, 1700, 2250, 3000, 4000];
  const MAX_DISTANCE = 5;
  const MATCH_MARGIN = 0.8;

  function signature(frames, sampleRate, fftSize) {
    const bands = EDGES.slice(1).map((high, index) => {
      const start = Math.ceil(EDGES[index] * fftSize / sampleRate);
      const end = Math.ceil(high * fftSize / sampleRate);
      return [start, end];
    });
    const totals = bands.map(() => 0);
    let count = 0;
    for (const frame of frames) {
      if (frame.rms < 0.008) continue;
      const levels = bands.map(([start, end]) => {
        let power = 0;
        for (let bin = start; bin < end; bin++) power += 10 ** (frame.spectrum[bin] / 10);
        return 10 * Math.log10(Math.max(power / (end - start), 1e-10));
      });
      const mean = levels.reduce((sum, value) => sum + value, 0) / levels.length;
      levels.forEach((value, i) => { totals[i] += value - mean; });
      count++;
    }
    return count < 8 ? null : totals.map(value => value / count);
  }

  function nearest(sample, users) {
    const matches = users.filter(user => user.voiceSample?.length === sample.length).map(user => ({
      id: user.id,
      distance: Math.sqrt(sample.reduce((sum, value, i) => sum + (value - user.voiceSample[i]) ** 2, 0) / sample.length),
    })).filter(match => Number.isFinite(match.distance)).sort((a, b) => a.distance - b.distance);
    const [best, runnerUp] = matches;
    if (!best || best.distance > MAX_DISTANCE || (runnerUp && runnerUp.distance - best.distance < MATCH_MARGIN)) return null;
    return best;
  }

  async function record(signal, onProgress) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone recording needs a supported browser on localhost or HTTPS.');
    }
    const context = new Audio();
    let stream;
    try {
      await context.resume();
      if (signal.aborted) return null;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (signal.aborted) return null;
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      context.createMediaStreamSource(stream).connect(analyser);
      const frames = [];
      const waveform = new Float32Array(analyser.fftSize);
      const deadline = performance.now() + 3000;
      let lastSeconds = 0;
      while (!signal.aborted) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        const seconds = Math.ceil(remaining / 1000);
        if (seconds !== lastSeconds) {
          onProgress(seconds);
          lastSeconds = seconds;
        }
        if (signal.aborted) break;
        analyser.getFloatTimeDomainData(waveform);
        const rms = Math.sqrt(waveform.reduce((sum, value) => sum + value * value, 0) / waveform.length);
        const spectrum = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(spectrum);
        frames.push({ rms, spectrum });
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return signal.aborted ? null : signature(frames, context.sampleRate, analyser.fftSize);
    } finally {
      stream?.getTracks().forEach(track => track.stop());
      await context.close();
    }
  }

  return { signature, nearest, record };
});
