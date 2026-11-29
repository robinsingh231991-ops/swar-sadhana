// Sanjay's voice: ElevenLabs text-to-speech with on-device caching, a device-voice fallback,
// and the pitch-corrected "singer" built from Sanjay's syllables.
import { analyseSyllable, psola } from './pitch.js?v=10';
import { SUNG, SUNG_KEYS } from './notation.js?v=10';

export const VOICES = [
  { id: 'PboFIQ6kckfADmG3UQYF', name: 'Sanjay – Mature Hindi Storyteller' },
  { id: 'r40PC1mN5qOc7I5z1txQ', name: 'Sanjay (deep narrator)' },
];

const CACHE = 'sanjay-voice-v1';
const API = 'https://api.elevenlabs.io/v1/text-to-speech/';
const STS_API = 'https://api.elevenlabs.io/v1/speech-to-speech/';
const STS_CLIP = 3.5; // seconds of sustained note per swara; shorter notes are trimmed with a fade

function encodeWav(buf) {
  const x = buf.getChannelData(0), sr = buf.sampleRate, n = x.length;
  const ab = new ArrayBuffer(44 + n * 2), dv = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  return ab;
}

async function hash(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
}

export class Voice {
  constructor(engine, getSettings) {
    this.engine = engine;
    this.get = getSettings; // () => { apiKey, voiceId, model }
    this.current = null;
    this.syll = new Map();   // syllable -> analysis
    this.sung = new Map();   // cache of tuned buffers
    this.ready = false;
  }

  hasKey() { return !!this.get().apiKey; }

  async _fetchMp3(text) {
    const { apiKey, voiceId, model } = this.get();
    const key = `https://voice.cache/${voiceId}/${model}/${await hash(text)}`;
    let cache = null;
    try { cache = await caches.open(CACHE); const hit = await cache.match(key); if (hit) return await hit.arrayBuffer(); } catch (e) {}
    if (!apiKey) throw new Error('no-key');
    const res = await fetch(API + voiceId + '?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: model, voice_settings: { stability: 0.55, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true } }),
    });
    if (!res.ok) {
      let msg = `ElevenLabs returned ${res.status}.`;
      if (res.status === 401) msg = 'ElevenLabs rejected the API key. Check it in Settings.';
      if (res.status === 429 || res.status === 402) msg = 'ElevenLabs credits or rate limit reached. Try again later.';
      throw new Error(msg);
    }
    const ab = await res.arrayBuffer();
    try { cache && (await cache.put(key, new Response(ab.slice(0), { headers: { 'Content-Type': 'audio/mpeg' } }))); } catch (e) {}
    return ab;
  }

  async _decode(ab) {
    const ctx = this.engine.ensure();
    return await new Promise((res, rej) => ctx.decodeAudioData(ab.slice(0), res, rej));
  }

  stop() {
    if (this.current) { try { this.current.stop(); } catch (e) {} this.current = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
  }

  // Speak text. Resolves when finished. Falls back to the phone's own voice without a key.
  async speak(text, { onStart } = {}) {
    this.stop();
    if (!this.hasKey()) return this._deviceSpeak(text, onStart);
    const ab = await this._fetchMp3(text);
    const buf = await this._decode(ab);
    return new Promise((resolve) => {
      const src = this.engine.playBuffer(buf);
      this.current = src;
      onStart && onStart();
      src.onended = () => { if (this.current === src) this.current = null; resolve(); };
    });
  }

  _deviceSpeak(text, onStart) {
    return new Promise((resolve) => {
      if (!window.speechSynthesis) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      const vs = speechSynthesis.getVoices();
      u.lang = 'hi-IN';
      u.voice = vs.find((v) => /hi-IN/i.test(v.lang)) || vs.find((v) => /en-IN/i.test(v.lang)) || null;
      u.rate = 0.95; u.pitch = 0.9;
      u.onstart = () => onStart && onStart();
      u.onend = u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  }

  // ---------- Singing ----------
  // Fetch and analyse Sanjay saying each sargam syllable (once; cached on device).
  async prepareSinging(onProgress) {
    if (!this.hasKey()) throw new Error('Add your ElevenLabs API key in Settings to hear Sanjay sing.');
    let done = 0;
    for (const s of SUNG_KEYS) {
      if (!this.syll.has(s)) {
        const ab = await this._fetchMp3(s);
        const buf = await this._decode(ab);
        const an = analyseSyllable(buf);
        if (!an) throw new Error(`Couldn't find a clear vowel in Sanjay's "${s}". Try the other Sanjay voice.`);
        this.syll.set(s, an);
      }
      onProgress && onProgress(++done / SUNG_KEYS.length);
    }
    // Sanjay's natural speaking pitch, averaged over all syllables
    const meds = [...this.syll.values()].map((a) => a.median).sort((a, b) => a - b);
    this.homeHz = meds[Math.floor(meds.length / 2)];
    this.ready = true;
  }

  resetSinging() { this.syll.clear(); this.sung.clear(); this.ready = false; }

  // The pitch Sanjay sings a swara at: same swara, but in the octave that suits his voice.
  _target(semi) {
    const idx = ((semi % 12) + 12) % 12;
    const syl = SUNG[idx];
    const sa = this.engine.saHz;
    const shift = Math.round(Math.log2((this.homeHz || 120) * 0.9 / sa));
    return { syl, hz: this.engine.freq(semi) * Math.pow(2, shift) };
  }

  // ---------- Voice Changer (speech-to-speech) ----------
  // For each swara: build a guide note at the exact pitch from Sanjay's syllable (PSOLA),
  // then ElevenLabs re-voices it as Sanjay, keeping the pitch. Results are cached on the phone.
  async prepareNotes(semis, onProgress) {
    await this.prepareSinging();
    const ctx = this.engine.ensure();
    const want = [...new Set(semis.filter((s) => s != null))].map((s) => ({ s, ...this._target(s) }));
    const todo = want.filter((w) => !this.sung.has(this._k(w)));
    let done = want.length - todo.length;
    onProgress && onProgress(done, want.length);
    const work = async (w) => {
      const guide = psola(this.syll.get(w.syl), w.hz, STS_CLIP, ctx);
      const ab = await this._sts(guide, this._cacheUrl(w));
      const buf = await this._decode(ab);
      // check the pitch that came back and correct small differences at playback
      const an = analyseSyllable(buf);
      let detune = an ? 1200 * Math.log2(w.hz / an.median) : 0;
      if (Math.abs(detune) > 150) detune = 0; // octave error in measurement: don't "correct" it
      this.sung.set(this._k(w), { buffer: buf, detune });
      onProgress && onProgress(++done, want.length);
    };
    for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(work));
  }

  _k(w) { return `${this.get().voiceId}|${w.syl}|${w.hz.toFixed(1)}`; }
  _cacheUrl(w) { return `https://voice.cache/sts-v1/${this.get().voiceId}/${encodeURIComponent(w.syl)}/${w.hz.toFixed(1)}`; }

  async _sts(guideBuffer, cacheUrl) {
    let cache = null;
    try { cache = await caches.open(CACHE); const hit = await cache.match(cacheUrl); if (hit) return await hit.arrayBuffer(); } catch (e) {}
    const { apiKey, voiceId } = this.get();
    const fd = new FormData();
    fd.append('audio', new Blob([encodeWav(guideBuffer)], { type: 'audio/wav' }), 'guide.wav');
    fd.append('model_id', 'eleven_multilingual_sts_v2');
    fd.append('voice_settings', JSON.stringify({ stability: 0.7, similarity_boost: 0.85, style: 0, use_speaker_boost: true }));
    fd.append('remove_background_noise', 'false');
    const res = await fetch(STS_API + voiceId + '?output_format=mp3_44100_128', { method: 'POST', headers: { 'xi-api-key': apiKey }, body: fd });
    if (!res.ok) {
      let msg = `ElevenLabs Voice Changer returned ${res.status}.`;
      if (res.status === 401 || res.status === 403) msg = 'Your ElevenLabs key needs the "Speech to Speech" (Voice Changer) permission. Edit the key at elevenlabs.io › Developers › API Keys and turn it on.';
      if (res.status === 429 || res.status === 402) msg = 'ElevenLabs credits or rate limit reached. Try again later.';
      throw new Error(msg);
    }
    const ab = await res.arrayBuffer();
    try { cache && (await cache.put(cacheUrl, new Response(ab.slice(0), { headers: { 'Content-Type': 'audio/mpeg' } }))); } catch (e) {}
    return ab;
  }

  // Returns {buffer, detune} of Sanjay singing that swara, or null if it hasn't been prepared.
  sing(semi) {
    if (!this.ready) return null;
    return this.sung.get(this._k(this._target(semi))) || null;
  }

  async clearCache() {
    try { await caches.delete(CACHE); } catch (e) {}
    this.resetSinging();
  }
}
