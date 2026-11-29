// Pitch detection (YIN) for the microphone, and PSOLA pitch-shifting for Sanjay's sung syllables.

export function yin(buf, sr, { minHz = 65, maxHz = 1100, threshold = 0.12 } = {}) {
  const half = Math.floor(buf.length / 2);
  const tauMin = Math.max(2, Math.floor(sr / maxHz));
  const tauMax = Math.min(half - 1, Math.floor(sr / minHz));
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let i = 0; i < half; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
    d[tau] = s;
  }
  // cumulative mean normalised difference
  let run = 0; d[0] = 1;
  for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; d[tau] = run ? (d[tau] * tau) / run : 1; }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) { while (t + 1 <= tauMax && d[t + 1] < d[t]) t++; tau = t; break; }
  }
  if (tau < 0) {
    // fall back to global minimum if it is reasonably clear
    let best = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    if (d[best] > 0.3) return null;
    tau = best;
  }
  // parabolic interpolation
  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a + c - 2 * b;
    if (den) better = tau + (a - c) / (2 * den);
  }
  return { freq: sr / better, clarity: 1 - d[tau] };
}

function rms(buf) { let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.sqrt(s / buf.length); }

// Microphone pitch tracker. onPitch({freq, clarity, level}) or onPitch(null) when silent.
export class MicTracker {
  constructor() { this.running = false; this.stream = null; }

  async start(ctx, onPitch) {
    if (this.running) { this.onPitch = onPitch; return; }
    // iPhone: the "playback" audio session forbids the microphone. "auto" lets Safari pick a recording
    // mode without forcing voice-call processing (which fades out a steady sung note after a second).
    try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch (e) {}
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: { ideal: false }, noiseSuppression: { ideal: false }, autoGainControl: { ideal: false }, channelCount: 1 },
    });
    try {
      const s = this.stream.getAudioTracks()[0].getSettings();
      this.settings = `echo ${s.echoCancellation ? 'on' : 'off'}, noise ${s.noiseSuppression ? 'on' : 'off'}, gain ${s.autoGainControl ? 'on' : 'off'}`;
    } catch (e) { this.settings = ''; }
    this.ctx = ctx;
    this.src = ctx.createMediaStreamSource(this.stream);
    this.an = ctx.createAnalyser();
    this.an.fftSize = 2048;
    this.src.connect(this.an);
    this.buf = new Float32Array(this.an.fftSize);
    this.onPitch = onPitch;
    this.running = true;
    this.hist = [];
    this.lastGood = null; this.lastGoodT = 0; this.level = 0; this.clarity = 0;
    const loop = () => {
      if (!this.running) return;
      this.an.getFloatTimeDomainData(this.buf);
      const level = rms(this.buf);
      this.level = level;
      let out = null;
      const now = performance.now();
      if (level > 0.0025) {
        const r = yin(this.buf, ctx.sampleRate, { threshold: 0.18 });
        this.clarity = r ? r.clarity : 0;
        if (r && r.clarity > 0.6) {
          this.hist.push(r.freq); if (this.hist.length > 5) this.hist.shift();
          const sorted = [...this.hist].sort((a, b) => a - b);
          out = { freq: sorted[Math.floor(sorted.length / 2)], clarity: r.clarity, level };
          this.lastGood = out; this.lastGoodT = now;
        }
      } else { this.clarity = 0; }
      // bridge very short dropouts so one unclear frame doesn't break a held note
      if (!out && this.lastGood && now - this.lastGoodT < 250) out = this.lastGood;
      if (!out && now - this.lastGoodT >= 250) this.hist = [];
      this.onPitch && this.onPitch(out);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    try { this.src && this.src.disconnect(); } catch (e) {}
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    const had = !!this.stream;
    this.stream = null;
    if (had) { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} }
  }
}

// ---------- PSOLA ----------
// Analyse a spoken syllable: find voiced region, its pitch, and pitch marks (one per glottal period).
export function analyseSyllable(buffer) {
  const sr = buffer.sampleRate;
  const x = buffer.getChannelData(0);
  const frame = 2048, hop = Math.floor(sr * 0.005);
  const f0 = [];
  for (let i = 0; i + frame < x.length; i += hop) {
    const seg = x.subarray(i, i + frame);
    const lvl = rms(seg);
    const r = lvl > 0.01 ? yin(seg, sr, { minHz: 70, maxHz: 400, threshold: 0.15 }) : null;
    f0.push(r && r.clarity > 0.7 ? r.freq : 0);
  }
  // longest voiced run
  let bestS = -1, bestL = 0, s = -1;
  for (let i = 0; i <= f0.length; i++) {
    if (i < f0.length && f0[i] > 0) { if (s < 0) s = i; }
    else if (s >= 0) { if (i - s > bestL) { bestL = i - s; bestS = s; } s = -1; }
  }
  if (bestS < 0 || bestL < 6) return null;
  const voicedF0 = f0.slice(bestS, bestS + bestL);
  const sorted = [...voicedF0].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // frame i covers samples [i*hop, i*hop+frame]; use frame centres
  const vStart = bestS * hop + Math.floor(frame / 4);
  const vEnd = Math.min(x.length - 1, (bestS + bestL - 1) * hop + Math.floor((frame * 3) / 4));
  const f0At = (pos) => {
    const k = Math.min(f0.length - 1, Math.max(0, Math.round((pos - frame / 2) / hop)));
    return f0[k] > 0 ? f0[k] : median;
  };
  // pitch marks aligned to waveform peaks
  const marks = [];
  let p = Math.round(sr / f0At(vStart));
  let m = vStart;
  let mx = -1;
  for (let i = vStart; i < Math.min(vEnd, vStart + p); i++) if (Math.abs(x[i]) > mx) { mx = Math.abs(x[i]); m = i; }
  while (m < vEnd) {
    marks.push(m);
    p = sr / f0At(m);
    const lo = Math.round(m + 0.8 * p), hi = Math.round(m + 1.2 * p);
    let best = Math.round(m + p), bv = -1;
    const sign = Math.sign(x[m]) || 1;
    for (let i = lo; i <= hi && i < x.length; i++) { const v = x[i] * sign; if (v > bv) { bv = v; best = i; } }
    m = best;
  }
  return { sr, x, marks, median, vStart, vEnd };
}

// Resynthesise the syllable at targetHz for durSec (consonant kept, vowel sustained).
export function psola(an, targetHz, durSec, ctx) {
  const { sr, x, marks } = an;
  if (!marks || marks.length < 4) return null;
  const outLen = Math.floor(durSec * sr);
  const out = new Float32Array(outLen + sr);
  // 1) copy the consonant onset (before the first mark) as-is
  const onset = Math.max(0, marks[0] - Math.floor(sr * 0.045)); // keep only a short consonant (long "s" hiss sounds like static)
  const head = Math.min(marks[0] - onset, Math.floor(outLen * 0.25));
  for (let i = 0; i < head; i++) out[i] = x[onset + i] * Math.min(1, i / 64);
  // 2) overlap-add grains at the target period, with the small irregularities a human voice has
  const P0 = sr / targetHz;
  const n = marks.length;
  const loopFrom = Math.floor(n * 0.3), loopTo = Math.max(loopFrom + 3, Math.floor(n * 0.85));
  let tOut = head;
  let k = 0, looping = false, kf = 0;
  const natural = marks[Math.min(n - 1, loopFrom)] - marks[0];
  let rnd = 12345; const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  let drift = 0, ampDrift = 0;
  while (tOut < outLen) {
    const tSec = (tOut - head) / sr;
    const elapsed = tOut - head;
    if (elapsed < natural) {
      const target = marks[0] + elapsed;
      while (k < n - 1 && marks[k + 1] <= target) k++;
    } else {
      // move back and forth through the steady part of the vowel, one period at a time (smooth, no jumps)
      if (!looping) { looping = true; kf = 1; }
      k += kf;
      if (k >= loopTo) { k = loopTo; kf = -1; }
      if (k <= loopFrom) { k = loopFrom; kf = 1; }
    }
    // pitch: slight scoop into the note, slow random drift, faint natural waver after the attack
    const scoop = tSec < 0.08 ? -25 * (1 - tSec / 0.08) : 0;              // cents
    drift = drift * 0.985 + rand() * 0.6;                                  // random walk, about ±5 cents
    const waver = tSec > 0.35 ? 4 * Math.sin(2 * Math.PI * 5.2 * tSec) : 0;
    const P = P0 / Math.pow(2, (scoop + drift + waver) / 1200);
    ampDrift = ampDrift * 0.97 + rand() * 0.012;
    const gainG = 1 + ampDrift;
    const mk = marks[k];
    const pa = k + 1 < n ? marks[k + 1] - mk : mk - marks[k - 1];
    const L = Math.round(Math.min(pa, P * 1.5)); // classic PSOLA: two analysis periods per grain
    const c = Math.round(tOut);
    for (let j = -L; j <= L; j++) {
      const si = mk + j, di = c + j;
      if (si < 0 || si >= x.length || di < 0 || di >= out.length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * j) / L);
      out[di] += x[si] * w * gainG;
    }
    tOut += P;
  }
  // 3) fade out and normalise
  const fade = Math.floor(sr * 0.06);
  let peak = 0;
  for (let i = 0; i < outLen; i++) peak = Math.max(peak, Math.abs(out[i]));
  const gain = peak > 0 ? 0.8 / peak : 1;
  const buf = ctx.createBuffer(1, outLen, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < outLen; i++) {
    let g = gain;
    if (i > outLen - fade) g *= (outLen - i) / fade;
    d[i] = out[i] * g;
  }
  return buf;
}
