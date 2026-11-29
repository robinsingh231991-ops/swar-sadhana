// Audio engine: harmonium, tanpura, tabla theka, and buffer playback.
import { swaraFreq, splitBol } from './notation.js?v=13';

export class Engine {
  constructor() {
    this.ctx = null;
    this.saHz = 138.59;
    this.tuning = 'equal';
    this.coupler = false;        // harmonium octave-below reed
    this.tanpuraFirst = 'P';     // P, m or N
    this.tanpuraOn = false;
    this.tanpuraCycle = 4.8;     // seconds for 4 plucks
    this.voices = new Map();
    this._tanTimer = null;
    this._taal = null;
  }

  ensure() {
    if (!this.ctx) {
      // iPhone: play through the silent/ring switch like a music app (iOS 17+)
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const c = this.ctx;
      this.out = c.createDynamicsCompressor();
      this.out.threshold.value = -14; this.out.ratio.value = 4;
      this.out.connect(c.destination);
      this.harmBus = c.createGain(); this.harmBus.gain.value = 0.5; this.harmBus.connect(this.out);
      this.tanBus = c.createGain(); this.tanBus.gain.value = 0.35; this.tanBus.connect(this.out);
      this._tanChain();
      this.tablaBus = c.createGain(); this.tablaBus.gain.value = 0.6; this.tablaBus.connect(this.out);
      this.voiceBus = c.createGain(); this.voiceBus.gain.value = 1.0; this.voiceBus.connect(this.out);
      this.reedWave = this._makeReedWave();
      this.tanWave = this._makeTanpuraWave();
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.ctx;
  }

  setVolumes({ harmonium, tanpura, tabla, voice }) {
    this.ensure();
    if (harmonium != null) this.harmBus.gain.value = harmonium;
    if (tanpura != null) { this.tanVol = tanpura; this.tanBus.gain.value = this._ducked ? tanpura * 0.3 : tanpura; }
    if (tabla != null) this.tablaBus.gain.value = tabla;
    if (voice != null) this.voiceBus.gain.value = voice;
  }

  freq(semi) { return swaraFreq(semi, this.saHz, this.tuning); }

  // Turn the tanpura down while the microphone listens, so the app hears the singer, not the drone.
  duck(on) {
    this._ducked = on;
    if (!this.ctx) return;
    const v = this.tanVol ?? this.tanBus.gain.value;
    this.tanBus.gain.setTargetAtTime(on ? v * 0.3 : v, this.ctx.currentTime, 0.15);
  }

  _makeReedWave() {
    // Free-reed spectrum: strong low harmonics, slow roll-off, a little odd-harmonic bite
    const n = 40, real = new Float32Array(n), imag = new Float32Array(n);
    for (let h = 1; h < n; h++) {
      let a = 1 / Math.pow(h, 0.85);
      if (h % 2 === 1) a *= 1.15;
      if (h > 12) a *= 0.6;
      imag[h] = a;
    }
    return this.ctx.createPeriodicWave(real, imag);
  }

  _makeTanpuraWave() {
    // A real tanpura's jawari bridge moves energy away from the fundamental into a bright band of
    // upper harmonics (roughly the 4th to the 16th). Keep the fundamental present but not dominant.
    const n = 64, real = new Float32Array(n), imag = new Float32Array(n);
    for (let h = 1; h < n; h++) {
      const band = Math.exp(-Math.pow((h - 9) / 5.5, 2));          // jawari band
      const tail = 0.35 / Math.pow(h, 0.7);                          // gentle overall slope
      let a = tail + 0.55 * band;
      if (h === 1) a = 0.32;
      if (h === 2) a = 0.42;
      imag[h] = a * (h % 2 ? 1 : 0.85);
    }
    return this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  // Tanpura signal path: a high-pass removes sub-bass rumble before the tanpura bus.
  _tanChain() {
    const c = this.ctx;
    const hp1 = c.createBiquadFilter(); hp1.type = 'highpass'; hp1.frequency.value = 62; hp1.Q.value = 0.7;
    const hp2 = c.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 62; hp2.Q.value = 0.7;
    // a gentle presence lift where the jawari buzz lives
    const pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1800; pk.Q.value = 0.8; pk.gain.value = 4;
    hp1.connect(hp2); hp2.connect(pk); pk.connect(this.tanBus);
    this.tanIn = hp1;
  }

  // The four strings relative to Sa: first string (Pa/Ma/Ni below), Sa, Sa, and kharaj (low Sa).
  // If Sa is very low, the whole tanpura moves up an octave so the kharaj string stays above ~65 Hz.
  tanpuraStrings() {
    const firstSemi = { P: -5, m: -7, N: -1 }[this.tanpuraFirst] ?? -5;
    let shift = 0;
    while (this.saHz * Math.pow(2, shift - 1) < 65) shift++;
    const o = 12 * shift;
    return [
      { semi: firstSemi + o, amp: 0.42 },
      { semi: 0 + o, amp: 0.40 },
      { semi: 0 + o, amp: 0.40 },
      { semi: -12 + o, amp: 0.38 },
    ];
  }

  // ---------- Harmonium ----------
  noteOn(semi, when = 0, velocity = 1) {
    const c = this.ensure();
    const t = Math.max(c.currentTime, when || c.currentTime);
    const f = this.freq(semi);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.32 * velocity, t + 0.05);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = Math.min(5200, f * 14); lp.Q.value = 0.6;
    const oscs = [];
    const mk = (freq, gain) => {
      const o = c.createOscillator(); o.setPeriodicWave(this.reedWave); o.frequency.value = freq;
      const og = c.createGain(); og.gain.value = gain; o.connect(og); og.connect(lp); o.start(t); oscs.push(o);
    };
    mk(f, 0.6);
    mk(f * Math.pow(2, 4 / 1200), 0.4); // second reed slightly sharp: gives the harmonium beat
    if (this.coupler) mk(f / 2, 0.35);
    lp.connect(g); g.connect(this.harmBus);
    const id = Symbol('note');
    this.voices.set(id, { g, oscs, level: 0.32 * velocity, timer: null });
    return id;
  }

  // Release a note now or at a scheduled time. A later call (e.g. stop) overrides a scheduled release.
  noteOff(id, when = 0) {
    const v = this.voices.get(id);
    if (!v) return;
    const c = this.ctx;
    const now = c.currentTime;
    const t = Math.max(now, when || now);
    clearTimeout(v.timer);
    if (t > now + 0.01) {
      v.g.gain.setValueAtTime(v.level, t);           // scheduled release: keep the attack intact
    } else {
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setValueAtTime(Math.min(v.g.gain.value, v.level), now);
    }
    v.g.gain.linearRampToValueAtTime(0, t + 0.12);
    v.timer = setTimeout(() => {
      v.oscs.forEach((o) => { try { o.stop(); } catch (e) {} });
      v.g.disconnect();
      this.voices.delete(id);
    }, (t - now) * 1000 + 200);
  }

  allNotesOff() { for (const id of [...this.voices.keys()]) this.noteOff(id); }

  playNote(semi, dur = 1) {
    const c = this.ensure();
    const id = this.noteOn(semi, c.currentTime);
    this.noteOff(id, c.currentTime + dur);
  }

  // ---------- Tanpura ----------
  _pluck(semi, t, amp = 0.5) {
    const c = this.ctx;
    const f = this.freq(semi);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.015);
    g.gain.exponentialRampToValueAtTime(amp * 0.5, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 4.6);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 3;
    // Jawari bloom: filter opens after the pluck, then slowly closes
    lp.frequency.setValueAtTime(Math.min(16000, f * 5), t);
    lp.frequency.linearRampToValueAtTime(Math.min(16000, f * 26), t + 0.45);
    lp.frequency.exponentialRampToValueAtTime(Math.min(16000, f * 10), t + 4);
    [0, 2.5, -1.8].forEach((cents, i) => {
      const o = c.createOscillator(); o.setPeriodicWave(this.tanWave);
      o.frequency.value = f * Math.pow(2, cents / 1200);
      const og = c.createGain(); og.gain.value = i === 0 ? 0.5 : 0.25;
      o.connect(og); og.connect(lp); o.start(t); o.stop(t + 4.7);
    });
    lp.connect(g); g.connect(this.tanIn || this.tanBus);
  }

  startTanpura() {
    this.ensure();
    if (this._tanTimer) return;
    this.tanpuraOn = true;
    const strings = this.tanpuraStrings();
    let next = this.ctx.currentTime + 0.05, i = 0;
    const tick = () => {
      const step = this.tanpuraCycle / 4;
      while (next < this.ctx.currentTime + 0.3) {
        const s = strings[i % 4];
        this._pluck(s.semi, next, s.amp);
        next += step * (i % 4 === 3 ? 1.35 : 1); i++;
      }
    };
    tick();
    this._tanTimer = setInterval(tick, 80);
  }

  stopTanpura() {
    clearInterval(this._tanTimer); this._tanTimer = null; this.tanpuraOn = false;
  }

  restartTanpuraIfOn() { if (this.tanpuraOn) { this.stopTanpura(); this.startTanpura(); } }

  // ---------- Tabla ----------
  _stroke(kind, t, accent = 1) {
    const c = this.ctx;
    if (kind === 'bass') {
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(95, t + 0.12);
      o.frequency.exponentialRampToValueAtTime(80, t + 0.5);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9 * accent, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      o.connect(g); g.connect(this.tablaBus); o.start(t); o.stop(t + 0.65);
    }
    if (kind === 'treble' || kind === 'ring') {
      const f0 = this.saHz * 2; // dayan is tuned to Sa
      const dur = kind === 'ring' ? 0.7 : 0.28;
      [1, 2, 3, 4.1].forEach((m, i) => {
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f0 * m;
        const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime((0.35 / (i + 1)) * accent, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0008, t + dur / (i * 0.5 + 1));
        o.connect(g); g.connect(this.tablaBus); o.start(t); o.stop(t + dur + 0.05);
      });
    }
    if (kind === 'click') {
      const len = Math.floor(c.sampleRate * 0.05);
      const buf = c.createBuffer(1, len, c.sampleRate); const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      const s = c.createBufferSource(); s.buffer = buf;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 1.2;
      const g = c.createGain(); g.gain.value = 0.5 * accent;
      s.connect(bp); bp.connect(g); g.connect(this.tablaBus); s.start(t);
    }
  }

  _bolStrokes(bol) {
    const b = bol.toLowerCase();
    const k = [];
    if (/^(dha|dhin|dhi|ge|ghe|gi)$/.test(b)) k.push('bass');
    if (/^(dha|na|ta|ti|te|ra|tu)$/.test(b)) k.push('treble');
    if (/^(dhin|dhi|tin|tun)$/.test(b)) k.push('ring');
    if (/^(ka|ke|ki|kat|kit)$/.test(b)) k.push('click');
    if (!k.length) k.push('treble');
    return k;
  }

  // Play a taal theka; onBeat(matraIndex) is called in time with each matra.
  startTaal(taal, bpm, onBeat) {
    this.ensure();
    this.stopTaal();
    const beat = 60 / bpm;
    let next = this.ctx.currentTime + 0.1, i = 0;
    const timers = [];
    const tick = () => {
      while (next < this.ctx.currentTime + 0.25) {
        const m = i % taal.matras;
        const strokes = splitBol(taal.bols[m]);
        strokes.forEach((s, j) => {
          const t = next + (beat / strokes.length) * j;
          this._bolStrokes(s).forEach((kind) => this._stroke(kind, t, m === 0 && j === 0 ? 1.3 : 0.9));
        });
        const delay = Math.max(0, (next - this.ctx.currentTime) * 1000);
        timers.push(setTimeout(() => onBeat && onBeat(m), delay));
        next += beat; i++;
      }
    };
    tick();
    const iv = setInterval(tick, 60);
    this._taal = { iv, timers };
  }

  stopTaal() {
    if (!this._taal) return;
    clearInterval(this._taal.iv);
    this._taal.timers.forEach(clearTimeout);
    this._taal = null;
  }

  // ---------- Buffers (Sanjay's voice) ----------
  // Play a buffer. Optional: detune (cents, via playback rate) and dur (seconds, trimmed with a soft fade).
  playBuffer(buffer, when = 0, gain = 1, { detune = 0, dur = null } = {}) {
    const c = this.ensure();
    const t = Math.max(c.currentTime, when || c.currentTime);
    const s = c.createBufferSource(); s.buffer = buffer;
    if (detune) s.playbackRate.value = Math.pow(2, detune / 1200);
    const g = c.createGain();
    s.connect(g); g.connect(this.voiceBus);
    if (dur) {
      const fade = Math.min(0.12, dur * 0.25);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.015);
      g.gain.setValueAtTime(gain, t + Math.max(0.02, dur - fade));
      g.gain.linearRampToValueAtTime(0, t + dur);
      s.start(t); s.stop(t + dur + 0.02);
    } else { g.gain.value = gain; s.start(t); }
    return s;
  }

  // ---------- Sequence playback ----------
  // tokens parsed to semis (null for rest). mode: 'harmonium' | 'voice' | 'both'.
  // singer(semi, dur) -> AudioBuffer|null for voice mode.
  playSequence(semis, { bpm = 70, mode = 'harmonium', singer = null, onStep = null, onEnd = null } = {}) {
    const c = this.ensure();
    const beat = 60 / bpm;
    let t = c.currentTime + 0.15;
    const handles = [], timers = [];
    semis.forEach((semi, i) => {
      const start = t;
      timers.push(setTimeout(() => onStep && onStep(i), (start - c.currentTime) * 1000));
      if (semi != null) {
        if (mode !== 'voice' || !singer) {
          const id = this.noteOn(semi, start, mode === 'both' ? 0.55 : 1);
          this.noteOff(id, start + beat * 0.92);
          handles.push({ id });
        }
        if (mode !== 'harmonium' && singer) {
          const sung = singer(semi, beat * 0.95);
          if (sung) handles.push({ src: this.playBuffer(sung.buffer, start, 1, { detune: sung.detune || 0, dur: beat * 0.95 }) });
        }
      }
      t += beat;
    });
    timers.push(setTimeout(() => { onStep && onStep(-1); onEnd && onEnd(); }, (t - c.currentTime) * 1000));
    return () => {
      timers.forEach(clearTimeout);
      handles.forEach((h) => { if (h.id) this.noteOff(h.id); if (h.src) try { h.src.stop(); } catch (e) {} });
      this.allNotesOff();
      onStep && onStep(-1);
    };
  }
}
