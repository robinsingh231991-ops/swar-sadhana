// Swara notation, Sa/scale handling and tuning systems.
// Tokens: S R G m P D N (shuddha), r g d n (komal), M (tivra Ma).
// Mandra octave: prefix "."  (".N")   Taar octave: suffix "'"  ("S'")   Rest: "-"

export const SWARA_INDEX = { S: 0, r: 1, R: 2, g: 3, G: 4, m: 5, M: 6, P: 7, d: 8, D: 9, n: 10, N: 11 };
export const INDEX_TOKEN = ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'];
export const SHORT = ['Sa', 'Re', 'Re', 'Ga', 'Ga', 'Ma', 'Ma', 'Pa', 'Dha', 'Dha', 'Ni', 'Ni'];
export const FULL = ['Sa', 'komal Re', 'Re', 'komal Ga', 'Ga', 'Ma', 'tivra Ma', 'Pa', 'komal Dha', 'Dha', 'komal Ni', 'Ni'];
export const DEVA = ['सा', 'रे', 'रे', 'ग', 'ग', 'म', 'म', 'प', 'ध', 'ध', 'नि', 'नि'];
// Syllable Sanjay sings for each swara (komal/tivra are sung with the same name)
export const SUNG = ['सा', 'रे', 'रे', 'गा', 'गा', 'मा', 'मा', 'पा', 'धा', 'धा', 'नी', 'नी'];
export const SUNG_KEYS = ['सा', 'रे', 'गा', 'मा', 'पा', 'धा', 'नी'];
export const KOMAL = new Set([1, 3, 8, 10]);
export const TIVRA = new Set([6]);

export const WESTERN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Just-intonation ratios commonly used for the 12 Hindustani swaras
export const JUST = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8];

const TOKEN_RE = /^(\.?)([SrRgGmMPdDnN])('?)$/;

export function parseToken(tok) {
  if (tok === '-' || tok == null) return null;
  const m = TOKEN_RE.exec(String(tok).trim());
  if (!m) return null;
  const idx = SWARA_INDEX[m[2]];
  const oct = m[1] ? -1 : m[3] ? 1 : 0;
  return { idx, oct, semi: idx + 12 * oct, token: tok };
}

export function tokenFromSemi(semi) {
  const oct = Math.floor(semi / 12);
  const idx = ((semi % 12) + 12) % 12;
  const base = INDEX_TOKEN[idx];
  if (oct < 0) return '.' + base;
  if (oct > 0) return base + "'";
  return base;
}

export function midiToFreq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
export function saMidi(key, octave) { return 12 * (octave + 1) + WESTERN.indexOf(key); }

// Ratio of a swara (semitones from Sa, may be negative / > 11) for the tuning system
export function ratio(semi, tuning) {
  const oct = Math.floor(semi / 12);
  const idx = ((semi % 12) + 12) % 12;
  const r = tuning === 'just' ? JUST[idx] : Math.pow(2, idx / 12);
  return r * Math.pow(2, oct);
}

export function swaraFreq(semi, saHz, tuning) { return saHz * ratio(semi, tuning); }

// Map a sung frequency to the nearest swara. Returns semitone (from Sa), deviation in cents.
export function nearestSwara(freq, saHz, tuning, allowed) {
  const cents = 1200 * Math.log2(freq / saHz);
  const oct = Math.floor(cents / 1200);
  let best = null;
  for (let o = oct - 1; o <= oct + 1; o++) {
    for (let i = 0; i < 12; i++) {
      if (allowed && !allowed.has(i)) continue;
      const target = 1200 * Math.log2(ratio(i + 12 * o, tuning));
      const dev = cents - target;
      if (!best || Math.abs(dev) < Math.abs(best.dev)) best = { semi: i + 12 * o, dev };
    }
  }
  return { semi: best.semi, cents: best.dev, absCents: cents };
}

// Cents of a swara above Sa under the tuning (used to place lines on the pitch graph)
export function swaraCents(semi, tuning) { return 1200 * Math.log2(ratio(semi, tuning)); }

// HTML for a token in Bhatkhande-style marks: komal underlined, tivra tick, octave dots.
export function tokenHTML(tok, script = 'roman') {
  if (tok === '-') return '<span class="sw rest">,</span>';
  const p = parseToken(tok);
  if (!p) return `<span class="sw">${tok}</span>`;
  const label = script === 'deva' ? DEVA[p.idx] : SHORT[p.idx];
  const cls = ['sw'];
  if (KOMAL.has(p.idx)) cls.push('komal');
  if (TIVRA.has(p.idx)) cls.push('tivra');
  if (p.oct < 0) cls.push('mandra');
  if (p.oct > 0) cls.push('taar');
  return `<span class="${cls.join(' ')}" title="${FULL[p.idx]}${p.oct < 0 ? ' (mandra)' : p.oct > 0 ? ' (taar)' : ''}">${label}</span>`;
}

export function phraseHTML(tokens, script) {
  return (tokens || []).map((t) => tokenHTML(t, script)).join(' ');
}

export function swaraName(semi) {
  const idx = ((semi % 12) + 12) % 12;
  const oct = Math.floor(semi / 12);
  return FULL[idx] + (oct < 0 ? ' (mandra)' : oct > 0 ? ' (taar)' : '');
}

// Western note name of a swara for the chosen Sa
export function westernName(semi, saKey, saOct) {
  const midi = saMidi(saKey, saOct) + semi;
  return WESTERN[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

// Split a compound tabla bol such as "TiRaKiTa" or "DhaGe" into strokes
export function splitBol(bol) {
  const parts = String(bol).match(/[A-Z][a-z]*/g);
  return parts && parts.length ? parts : [bol];
}

export const TAALS = [
  { id: 'teentaal', name: 'Teentaal', matras: 16, vibhag: [4, 4, 4, 4], marks: ['X', '2', '0', '3'],
    bols: ['Dha', 'Dhin', 'Dhin', 'Dha', 'Dha', 'Dhin', 'Dhin', 'Dha', 'Dha', 'Tin', 'Tin', 'Ta', 'Ta', 'Dhin', 'Dhin', 'Dha'] },
  { id: 'ektaal', name: 'Ektaal', matras: 12, vibhag: [2, 2, 2, 2, 2, 2], marks: ['X', '0', '2', '0', '3', '4'],
    bols: ['Dhin', 'Dhin', 'DhaGe', 'TiRaKiTa', 'Tu', 'Na', 'Kat', 'Ta', 'DhaGe', 'TiRaKiTa', 'Dhi', 'Na'] },
  { id: 'jhaptaal', name: 'Jhaptaal', matras: 10, vibhag: [2, 3, 2, 3], marks: ['X', '2', '0', '3'],
    bols: ['Dhi', 'Na', 'Dhi', 'Dhi', 'Na', 'Ti', 'Na', 'Dhi', 'Dhi', 'Na'] },
  { id: 'rupak', name: 'Rupak', matras: 7, vibhag: [3, 2, 2], marks: ['X 0', '1', '2'],
    bols: ['Tin', 'Tin', 'Na', 'Dhi', 'Na', 'Dhi', 'Na'] },
  { id: 'dadra', name: 'Dadra', matras: 6, vibhag: [3, 3], marks: ['X', '0'],
    bols: ['Dha', 'Dhi', 'Na', 'Dha', 'Ti', 'Na'] },
  { id: 'keherwa', name: 'Keherwa', matras: 8, vibhag: [4, 4], marks: ['X', '0'],
    bols: ['Dha', 'Ge', 'Na', 'Ti', 'Na', 'Ka', 'Dhi', 'Na'] },
];
