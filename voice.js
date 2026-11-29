// Sanjay's voice: ElevenLabs text-to-speech with on-device caching, a device-voice fallback,
// and the pitch-corrected "singer" built from Sanjay's syllables.
import { analyseSyllable, psola } from './pitch.js';
import { SUNG, SUNG_KEYS } from './notation.js';

export const VOICES = [
  { id: 'PboFIQ6kckfADmG3UQYF', name: 'Sanjay – Mature Hindi Storyteller' },
  { id: 'r40PC1mN5qOc7I5z1txQ', name: 'Sanjay (deep narrator)' },
];

const CACHE = 'sanjay-voice-v1';
const API = 'https://api.elevenlabs.io/v1/text-to-speech/';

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

  // Returns an AudioBuffer of Sanjay singing that swara at its exact pitch, or null if not ready.
  sing(semi, durSec) {
    if (!this.ready) return null;
    const idx = ((semi % 12) + 12) % 12;
    const syl = SUNG[idx];
    const an = this.syll.get(syl);
    if (!an) return null;
    // Sing in the octave closest to Sanjay's natural voice: a big shift is what makes PSOLA sound robotic.
    // One octave shift for the whole phrase (based on Sa), so the melody keeps its shape.
    const sa = this.engine.saHz;
    const shift = Math.round(Math.log2((this.homeHz || an.median) * 0.9 / sa));
    const hz = this.engine.freq(semi) * Math.pow(2, shift);
    const key = `${syl}|${hz.toFixed(2)}|${Math.round(durSec * 20)}`;
    if (this.sung.has(key)) return this.sung.get(key);
    const buf = psola(an, hz, Math.max(0.25, durSec), this.engine.ctx);
    if (this.sung.size > 300) this.sung.clear();
    this.sung.set(key, buf);
    return buf;
  }

  async clearCache() {
    try { await caches.delete(CACHE); } catch (e) {}
    this.resetSinging();
  }
}
