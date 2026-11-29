import { Engine } from './audio.js?v=14';
import { MicTracker } from './pitch.js?v=14';
import { Voice, VOICES } from './voice.js?v=14';
import {
  parseToken, phraseHTML, tokenHTML, nearestSwara, swaraCents, saMidi, midiToFreq, WESTERN,
  FULL, SHORT, KOMAL, TIVRA, TAALS, westernName, swaraName, splitBol,
} from './notation.js?v=14';

// ---------------------------------------------------------------- state
const DEFAULTS = {
  saKey: 'C#', saOct: 3, fine: 0, tuning: 'equal', tanpuraFirst: 'P', tanpuraSpeed: 4.8,
  volHarm: 0.5, volTan: 0.35, volTabla: 0.6, coupler: false,
  voiceId: VOICES[0].id, model: 'eleven_multilingual_v2', autoplay: false,
  demoMode: 'harmonium', tolerance: 30, script: 'roman', unlockAll: false,
  progress: {}, riyazTaal: 'teentaal', riyazBpm: 80,
};
const S = Object.assign({}, DEFAULTS, safeJSON(localStorage.getItem('swar-state')) || {});
S.demoMode = 'harmonium';
function save() { try { localStorage.setItem('swar-state', JSON.stringify(S)); } catch (e) {} }
function safeJSON(s) { try { return JSON.parse(s); } catch (e) { return null; } }
const apiKey = () => localStorage.getItem('swar-el-key') || '';

const engine = new Engine();
const voice = new Voice(engine, () => ({ apiKey: apiKey(), voiceId: S.voiceId, model: S.model }));
const mic = new MicTracker();
{ const stop = mic.stop.bind(mic); mic.stop = () => { stop(); engine.duck(false); }; }
let DATA = { raagas: [], thaats: [], levels: [] };

function saHz() { return midiToFreq(saMidi(S.saKey, S.saOct)) * Math.pow(2, S.fine / 1200); }
function applyAudio() {
  engine.saHz = saHz(); engine.tuning = S.tuning; engine.coupler = S.coupler;
  engine.tanpuraFirst = S.tanpuraFirst; engine.tanpuraCycle = S.tanpuraSpeed;
  if (engine.ctx) engine.setVolumes({ harmonium: S.volHarm, tanpura: S.volTan, tabla: S.volTabla });
  voice.sung.clear();
  document.getElementById('saLabel').textContent = S.saKey + S.saOct + (S.fine ? (S.fine > 0 ? ' +' : ' ') + S.fine + '¢' : '');
}
function unlockAudio() {
  try {
    const fresh = !engine.ctx;
    engine.ensure();
    if (fresh) engine.setVolumes({ harmonium: S.volHarm, tanpura: S.volTan, tabla: S.volTabla });
  } catch (e) { showError('Audio could not start: ' + (e && e.message)); }
}
// Show any unexpected error on screen so it can be reported
function showError(msg) {
  let b = document.getElementById('errbar');
  if (!b) {
    b = document.createElement('div'); b.id = 'errbar';
    b.style.cssText = 'position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 70px);z-index:60;background:#D9553F;color:#fff;padding:10px 12px;border-radius:10px;font-size:14px;';
    b.onclick = () => b.remove();
    document.body.appendChild(b);
  }
  b.textContent = msg + ' (tap to close)';
}
window.addEventListener('error', (e) => showError('Error: ' + (e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => showError('Error: ' + ((e.reason && e.reason.message) || e.reason)));

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4Z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function semisOf(tokens) { return (tokens || []).map((t) => { const p = parseToken(t); return p ? p.semi : null; }); }
function notesSet(r) {
  const s = new Set();
  ['aroha', 'avaroha', 'pakad', 'chalan'].forEach((k) => (r[k] || []).forEach((t) => { const p = parseToken(t); if (p) s.add(p.idx); }));
  return s;
}
// Hindi swara names for Sanjay's speech
const FULL_HI = ['सा', 'कोमल रे', 'रे', 'कोमल ग', 'ग', 'म', 'तीव्र म', 'प', 'कोमल ध', 'ध', 'कोमल नि', 'नि'];
const THAAT_HI = { bilawal: 'बिलावल', kalyan: 'कल्याण', khamaj: 'खमाज', bhairav: 'भैरव', purvi: 'पूर्वी', marwa: 'मारवा', kafi: 'काफ़ी', asavari: 'आसावरी', bhairavi: 'भैरवी', todi: 'तोड़ी' };
function spoken(tokens) {
  return (tokens || []).filter((t) => t !== '-').map((t) => {
    const p = parseToken(t); if (!p) return t;
    return (p.oct < 0 ? 'मंद्र ' : p.oct > 0 ? 'तार ' : '') + FULL_HI[p.idx];
  }).join(', ');
}
function jatiHi(j) {
  return String(j || '').replace(/Sampurna/gi, 'सम्पूर्ण').replace(/Shadav/gi, 'षाडव').replace(/Audav/gi, 'औडव')
    .replace(/vakra/gi, 'वक्र').replace(/mishra/gi, 'मिश्र').replace(/[^ऀ-ॿ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const raagaById = (id) => DATA.raagas.find((r) => r.id === id);
const thaatName = (id) => (DATA.thaats.find((t) => t.id === id) || {}).name || id || '';

// ---------------------------------------------------------------- cleanup between views
let cleanups = [];
function onLeave(fn) { cleanups.push(fn); }
function leave() {
  cleanups.forEach((f) => { try { f(); } catch (e) {} }); cleanups = [];
  mic.stop(); voice.stop(); engine.stopTaal(); engine.allNotesOff();
}

// ---------------------------------------------------------------- pitch graph
class PitchGraph {
  constructor(wrap, { lo = -7, hi = 14, allowed = null } = {}) {
    this.wrap = wrap; this.lo = lo; this.hi = hi; this.allowed = allowed; this.target = null;
    wrap.innerHTML = '<canvas class="graph"></canvas><div class="readout"><div class="big"></div><div class="cents"></div></div>';
    this.cv = $('canvas', wrap); this.big = $('.big', wrap); this.cents = $('.cents', wrap);
    this.trail = []; this.span = 6000;
    const ro = new ResizeObserver(() => this.resize()); ro.observe(this.cv); onLeave(() => ro.disconnect());
    this.resize();
    const loop = () => { this.draw(); this.raf = requestAnimationFrame(loop); };
    loop(); onLeave(() => cancelAnimationFrame(this.raf));
  }
  resize() {
    const dpr = window.devicePixelRatio || 1, r = this.cv.getBoundingClientRect();
    this.cv.width = Math.max(1, r.width * dpr); this.cv.height = Math.max(1, r.height * dpr); this.dpr = dpr;
  }
  y(cents) {
    const top = swaraCents(this.hi, S.tuning) + 60, bot = swaraCents(this.lo, S.tuning) - 60;
    return ((top - cents) / (top - bot)) * this.cv.height;
  }
  push(p) {
    const now = performance.now();
    if (!p) { this.trail.push({ t: now, c: null }); this.big.textContent = ''; this.cents.textContent = ''; return null; }
    const n = nearestSwara(p.freq, saHz(), S.tuning);
    this.trail.push({ t: now, c: n.absCents, dev: n.cents });
    this.big.innerHTML = tokenHTML(tokenFromSemiLocal(n.semi), S.script === 'deva' ? 'deva' : 'roman');
    this.cents.textContent = (n.cents >= 0 ? '+' : '') + Math.round(n.cents) + ' cents · ' + p.freq.toFixed(1) + ' Hz';
    return n;
  }
  draw() {
    const g = this.cv.getContext('2d'), W = this.cv.width, H = this.cv.height, d = this.dpr;
    g.clearRect(0, 0, W, H);
    g.font = `${13 * d}px ${getComputedStyle(document.body).fontFamily}`;
    for (let s = this.lo; s <= this.hi; s++) {
      const idx = ((s % 12) + 12) % 12;
      const inRaaga = !this.allowed || this.allowed.has(idx);
      const y = this.y(swaraCents(s, S.tuning));
      if (this.target === s) {
        const band = this.y(swaraCents(s, S.tuning) - S.tolerance) - this.y(swaraCents(s, S.tuning) + S.tolerance);
        g.fillStyle = 'rgba(125,180,111,.22)'; g.fillRect(0, y - band / 2, W, band);
      }
      g.strokeStyle = idx === 0 ? 'rgba(240,168,48,.75)' : inRaaga ? 'rgba(184,146,90,.45)' : 'rgba(184,146,90,.1)';
      g.lineWidth = (idx === 0 ? 1.6 : 1) * d;
      g.beginPath(); g.moveTo(44 * d, y); g.lineTo(W, y); g.stroke();
      if (inRaaga) {
        g.fillStyle = idx === 0 ? '#F0A830' : 'rgba(243,234,215,.75)';
        const p = Math.floor(s / 12);
        // komal in lowercase (re, ga), tivra as Ma', octave as a dot above/below the first letter
        let nm = KOMAL.has(idx) ? SHORT[idx].toLowerCase() : SHORT[idx];
        nm = nm[0] + (p > 0 ? '̇' : p < 0 ? '̣' : '') + nm.slice(1) + (TIVRA.has(idx) ? "'" : '');
        const lab = nm;
        g.fillText(lab, 6 * d, y + 4 * d);
      }
    }
    const now = performance.now();
    this.trail = this.trail.filter((p) => now - p.t < this.span);
    let prev = null;
    for (const p of this.trail) {
      if (p.c == null) { prev = null; continue; }
      const x = 44 * d + ((p.t - (now - this.span)) / this.span) * (W - 60 * d);
      const y = this.y(p.c);
      const a = Math.abs(p.dev);
      g.strokeStyle = a < S.tolerance ? '#7DB46F' : a < S.tolerance * 2 ? '#F0A830' : '#D9553F';
      g.lineWidth = 3 * d; g.lineCap = 'round';
      if (prev) { g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(x, y); g.stroke(); }
      prev = { x, y };
    }
    if (prev) { g.fillStyle = '#F3EAD7'; g.beginPath(); g.arc(prev.x, prev.y, 5 * d, 0, 7); g.fill(); }
  }
}
function tokenFromSemiLocal(semi) {
  const oct = Math.floor(semi / 12), idx = ((semi % 12) + 12) % 12;
  const b = ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'][idx];
  return oct < 0 ? '.' + b : oct > 0 ? b + "'" : b;
}

async function startMic(cb) {
  unlockAudio();
  try { await mic.start(engine.ctx, cb); engine.duck(true); return true; }
  catch (e) {
    const n = (e && e.name) || '';
    let msg = 'The microphone could not start (' + (n || 'error') + ': ' + ((e && e.message) || '') + ').';
    if (n === 'NotAllowedError') msg = 'Microphone permission was refused. In Safari tap “aA” › Website Settings › Microphone › Allow, then reload.';
    if (n === 'NotReadableError') msg = 'Another app is using the microphone (a call, or screen recording with mic on). Stop it and try again.';
    toast(msg, 7000);
    return false;
  }
}

// ---------------------------------------------------------------- harmonium
function harmonium(container, { lo = -5, hi = 17, allowed = null } = {}) {
  const WHITE = new Set([0, 2, 4, 5, 7, 9, 11]);
  const keys = [];
  let x = 0; const ww = 46, bw = 30;
  for (let s = lo; s <= hi; s++) {
    const idx = ((s % 12) + 12) % 12;
    if (WHITE.has(idx)) { keys.push({ s, idx, white: true, x }); x += ww; }
    else keys.push({ s, idx, white: false, x: x - bw / 2 });
  }
  container.innerHTML = `<div class="harmonium"><div class="grille"></div><div class="keys-scroll"><div class="keys" style="width:${x}px"></div></div>
    <div class="h-controls"><div class="seg" role="group" aria-label="Reeds">
      <button data-c="0" aria-pressed="${!S.coupler}">Single reed</button><button data-c="1" aria-pressed="${S.coupler}">With lower octave</button></div></div></div>`;
  const wrap = $('.keys', container);
  const script = S.script === 'deva' ? 'deva' : 'roman';
  wrap.innerHTML = keys.map((k) => `<div class="key ${k.white ? 'white' : 'black'} ${k.idx === 0 ? 'sa' : ''} ${allowed && !allowed.has(k.idx) ? 'out' : ''}"
      data-s="${k.s}" style="left:${k.x}px;width:${k.white ? ww - 2 : bw}px">
      <span class="s">${tokenHTML(tokenFromSemiLocal(k.s), script)}</span><span class="w">${westernName(k.s, S.saKey, S.saOct)}</span></div>`).join('');
  $$('.h-controls button', container).forEach((b) => b.onclick = () => {
    S.coupler = b.dataset.c === '1'; save(); applyAudio();
    $$('.h-controls button', container).forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
  // scroll so Sa is in view
  requestAnimationFrame(() => { const sa = $('.key[data-s="0"]', wrap); if (sa) $('.keys-scroll', container).scrollLeft = sa.offsetLeft - 60; });
  const active = new Map(); // pointerId -> {el, id}
  const press = (pid, el) => {
    const cur = active.get(pid);
    if (cur && cur.el === el) return;
    if (cur) { engine.noteOff(cur.id); cur.el.classList.remove('on'); }
    if (!el) { active.delete(pid); return; }
    unlockAudio();
    const id = engine.noteOn(+el.dataset.s);
    el.classList.add('on'); active.set(pid, { el, id });
  };
  wrap.addEventListener('pointerdown', (e) => { const el = e.target.closest('.key'); if (!el) return; e.preventDefault(); wrap.setPointerCapture(e.pointerId); press(e.pointerId, el); });
  wrap.addEventListener('pointermove', (e) => {
    if (!active.has(e.pointerId)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.key');
    if (el && wrap.contains(el)) press(e.pointerId, el);
  });
  const up = (e) => press(e.pointerId, null);
  wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
  onLeave(() => active.forEach((v) => engine.noteOff(v.id)));
  return { highlight(semi) { $$('.key.on', wrap).forEach((k) => { if (![...active.values()].some((a) => a.el === k)) k.classList.remove('on'); }); if (semi != null) { const k = $(`.key[data-s="${semi}"]`, wrap); k && k.classList.add('on'); } } };
}

// ---------------------------------------------------------------- demo modes & singing
function demoSeg() {
  return ''; // singing demo removed: harmonium demonstrates every note
  // eslint-disable-next-line no-unreachable
  return `<div class="seg" role="group" aria-label="Who demonstrates">
    <button data-m="harmonium" aria-pressed="${S.demoMode === 'harmonium'}">Harmonium</button>
    <button data-m="voice" aria-pressed="${S.demoMode === 'voice'}">Sanjay sings</button>
    <button data-m="both" aria-pressed="${S.demoMode === 'both'}">Both</button></div>`;
}
function wireDemoSeg(root) {
  $$('[data-m]', root).forEach((b) => b.onclick = () => {
    S.demoMode = b.dataset.m; save();
    $$('[data-m]', root).forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
}
// Make sure Sanjay has sung every swara in this phrase (Voice Changer, cached after the first time).
async function ensureSinging(semis, mode = S.demoMode) {
  if (mode === 'harmonium') return true;
  if (!voice.hasKey()) { toast('Add your ElevenLabs key in Settings to hear Sanjay sing. Playing harmonium for now.', 4200); return false; }
  let shown = false;
  try {
    await voice.prepareNotes(semis, (done, total) => {
      if (done < total) { shown = true; toast(`Sanjay is learning the notes… ${done} of ${total}`, 20000); }
    });
    if (shown) toast('Sanjay is ready to sing.');
    return true;
  } catch (e) { toast(e.message, 7000); return false; }
}
async function playPhrase(tokens, { bpm = 70, notationEl = null, harm = null, onEnd = null } = {}) {
  unlockAudio();
  const semis = semisOf(tokens);
  const ok = await ensureSinging(semis);
  const mode = ok ? S.demoMode : 'harmonium';
  const marks = notationEl ? $$('.sw', notationEl) : [];
  return engine.playSequence(semis, {
    bpm, mode, singer: (semi, dur) => voice.sing(semi, dur),
    onStep: (i) => {
      marks.forEach((m, j) => m.classList.toggle('now', j === i));
      harm && harm.highlight(i >= 0 ? semis[i] : null);
    },
    onEnd,
  });
}

// Follow mode: student sings each note; advances when held in tune.
function follow({ tokens, graph, notationEl, statusEl, holdBar, holdMs = 450, onDone }) {
  const semis = semisOf(tokens);
  const order = semis.map((s, i) => [s, i]).filter(([s]) => s != null);
  const marks = notationEl ? $$('.sw', notationEl) : [];
  let k = 0, held = 0, last = performance.now(), hits = 0, startT = performance.now(), octaveHint = false;
  const show = () => {
    marks.forEach((m) => m.classList.remove('now'));
    if (k < order.length) {
      const [semi, i] = order[k]; marks[i] && marks[i].classList.add('now'); graph.target = semi;
      statusEl.className = 'status'; statusEl.textContent = 'Sing ' + swaraName(semi);
    }
  };
  show();
  startMic((p) => {
    const now = performance.now(), dt = now - last; last = now;
    const n = graph.push(p);
    if (k >= order.length) return;
    const [semi, i] = order[k];
    let good = false;
    if (n) {
      const sameIdx = ((n.semi % 12) + 12) % 12 === ((semi % 12) + 12) % 12;
      good = sameIdx && Math.abs(n.cents) < S.tolerance && n.semi === semi;
      if (sameIdx && n.semi !== semi && Math.abs(n.cents) < S.tolerance) { good = true; octaveHint = true; }
      if (!good && sameIdx) { statusEl.className = 'status bad'; statusEl.textContent = n.cents > 0 ? 'A little high. Come down gently.' : 'A little low. Lift slightly.'; }
      else if (!good) { statusEl.className = 'status'; statusEl.textContent = 'Sing ' + swaraName(semi) + ' (you’re on ' + swaraName(n.semi) + ')'; }
    }
    held = good ? held + dt : Math.max(0, held - dt * 0.5);
    if (good) { statusEl.className = 'status good'; statusEl.textContent = 'Yes, hold it…'; }
    holdBar.style.width = Math.min(100, (held / holdMs) * 100) + '%';
    if (held >= holdMs) {
      hits++; marks[i] && marks[i].classList.add('hit'); k++; held = 0;
      if (k >= order.length) {
        graph.target = null; mic.stop(); marks.forEach((m) => m.classList.remove('now'));
        const secs = Math.round((performance.now() - startT) / 1000);
        statusEl.className = 'status good';
        statusEl.textContent = `Shabash! All ${order.length} notes in ${secs} s.` + (octaveHint ? ' (Some notes were in a different octave. That’s fine for now.)' : '');
        onDone && onDone({ notes: order.length, secs });
      } else show();
    }
  });
  return { skip() { if (k < order.length) { k++; held = 0; show(); } }, stop() { mic.stop(); graph.target = null; } };
}

// ---------------------------------------------------------------- views
const routes = {
  learn: viewLearn, coach: viewCoach, lesson: viewLesson, riyaz: viewRiyaz, raagas: viewRaagas, raaga: viewRaaga, settings: viewSettings,
};
function route() {
  leave();
  const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'learn').split('/');
  const fn = routes[name] || viewLearn;
  $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === ({ lesson: 'learn', raaga: 'raagas' }[name] || name)));
  const v = $('#view'); v.innerHTML = ''; window.scrollTo(0, 0);
  fn(v, decodeURIComponent(arg || ''));
}

function levelStats(level) {
  const done = level.lessons.filter((l) => S.progress[l.id]?.done).length;
  return { done, total: level.lessons.length, pct: level.lessons.length ? done / level.lessons.length : 0 };
}
function levelUnlocked(i) {
  if (S.unlockAll || i === 0) return true;
  return levelStats(DATA.levels[i - 1]).pct >= 0.7;
}

function viewLearn(v) {
  const levels = DATA.levels;
  const current = levels.findIndex((l, i) => levelUnlocked(i) && levelStats(l).pct < 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  v.innerHTML = `
    <h1>Learn to sing, one swar at a time</h1>
    <a class="panel teacher" href="#/coach" style="display:flex;gap:12px;align-items:center;text-decoration:none;color:inherit"><div class="avatar" aria-hidden="true">स</div>
      <div><h3 style="margin:0">Learn Sa with Sanjay</h3><p class="muted small" style="margin:4px 0 0">Start here. Sanjay plays Sa, listens to you sing, and tells you what to fix. No typing, no guessing.</p></div></a>
    <p class="lede">Each level builds on the last. Finish most of a level and the next one opens. Put on headphones so the app hears only you.</p>
    ${!standalone && /iPhone|iPad/.test(navigator.userAgent) ? `<div class="panel install small">Install on your iPhone: tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>. It will open full screen and work offline.</div>` : ''}
    <ol class="path">${levels.map((l, i) => {
      const st = levelStats(l), un = levelUnlocked(i);
      const cls = st.pct === 1 ? 'done' : i === current ? 'current' : !un ? 'locked' : '';
      return `<li class="level ${cls}"><span class="num">${i + 1}</span>
        <details ${i === current ? 'open' : ''}><summary><h3>${esc(l.title)}</h3>
          <div class="muted small">${esc(l.goal)}</div>
          <div class="meter" aria-label="${st.done} of ${st.total} lessons done"><i style="width:${st.pct * 100}%"></i></div>
          <div class="muted small" style="margin-top:4px">${un ? `${st.done} of ${st.total} lessons done` : 'Finish most of the previous level to open this one'}</div></summary>
          ${un ? `<ul class="lessons">${l.lessons.map((x) => `<li class="${S.progress[x.id]?.done ? 'done' : ''}"><a href="#/lesson/${x.id}"><span class="tick"></span><span>${esc(x.title)}</span><span class="kind">${esc(kindLabel(x))}</span></a></li>`).join('')}</ul>` : ''}
        </details></li>`;
    }).join('')}</ol>`;
}
function kindLabel(l) {
  return { theory: 'Understand', listen: 'Listen', sing: 'Sing', alankar: 'Alankar', raaga: 'Raag', taal: 'Taal' }[l.type] || l.type;
}

function findLesson(id) {
  for (let li = 0; li < DATA.levels.length; li++) {
    const L = DATA.levels[li]; const i = L.lessons.findIndex((x) => x.id === id);
    if (i >= 0) return { L, li, lesson: L.lessons[i], i };
  }
  return null;
}
function nextLessonId(li, i) {
  const L = DATA.levels[li];
  if (i + 1 < L.lessons.length) return L.lessons[i + 1].id;
  const N = DATA.levels[li + 1]; return N ? N.lessons[0].id : null;
}
function markDone(id, extra = {}) {
  S.progress[id] = Object.assign({}, S.progress[id], { done: true, at: Date.now() }, extra); save();
}

function teacherCard(text, title = 'Sanjay explains') {
  return `<div class="panel teacher"><div class="avatar" aria-hidden="true">स</div>
    <div><div class="row spread" style="margin-bottom:6px"><h3 style="margin:0">${esc(title)}</h3>
      <button class="btn ghost" data-speak>${ICON.speak}<span>Listen</span></button></div>
      <p class="script" lang="hi">${esc(text)}</p></div></div>`;
}
function wireTeacher(root, text) {
  const btn = $('[data-speak]', root); if (!btn) return () => {};
  const av = $('.avatar', root); let playing = false;
  const go = async () => {
    unlockAudio();
    if (playing) { voice.stop(); return; }
    playing = true; btn.querySelector('span').textContent = 'Stop';
    try { await voice.speak(text, { onStart: () => av.classList.add('speaking') }); }
    catch (e) { toast(e.message === 'no-key' ? 'Add your ElevenLabs key in Settings.' : e.message, 4500); }
    playing = false; av.classList.remove('speaking'); btn.querySelector('span').textContent = 'Listen';
  };
  btn.onclick = go;
  return go;
}

function exerciseBlock(ex, bpmDefault = 70) {
  const notes = ex.notes || [];
  return `<div class="panel" data-ex>
    <h3>Your turn</h3>
    ${ex.instructions ? `<p class="muted">${esc(ex.instructions)}</p>` : ''}
    ${notes.length ? `<div class="notation ${S.script === 'deva' ? 'deva-script' : ''}" data-notation>${phraseHTML(notes, S.script)}</div>` : ''}
    <div class="row" style="margin:8px 0">${demoSeg()}</div>
    <div class="row">
      <button class="btn" data-hear>${ICON.play}<span>Hear it</span></button>
      ${ex.kind !== 'listen-identify' && ex.kind !== 'taal-count' ? `<button class="btn primary" data-sing>${ICON.mic}<span>Sing it</span></button>` : ''}
      <label class="muted small row" style="gap:6px">Tempo <input type="range" min="40" max="160" value="${ex.bpm || bpmDefault}" data-bpm style="width:110px"> <span data-bpmv>${ex.bpm || bpmDefault}</span></label>
    </div>
    <div class="graph-wrap" data-graph style="margin-top:12px"></div>
    <div class="hold-bar"><i data-hold></i></div>
    <p class="status" data-status>Press Hear it first, then Sing it. Tanpura helps you stay on Sa.</p>
    <div class="row" data-after></div>
  </div>`;
}

function wireExercise(root, ex, { lessonId, onPass, allowed = null }) {
  const notes = ex.notes || [];
  const nEl = $('[data-notation]', root), st = $('[data-status]', root), hb = $('[data-hold]', root);
  const bpmIn = $('[data-bpm]', root); bpmIn.oninput = () => $('[data-bpmv]', root).textContent = bpmIn.value;
  wireDemoSeg(root);
  const range = notes.length ? (() => { const s = semisOf(notes).filter((x) => x != null); return { lo: Math.min(...s, 0) - 3, hi: Math.max(...s, 12) + 2 }; })() : { lo: -5, hi: 14 };
  const graph = new PitchGraph($('[data-graph]', root), { ...range, allowed });
  let stopDemo = null, run = null;
  const hear = $('[data-hear]', root), sing = $('[data-sing]', root);
  const stopAll = () => { stopDemo && stopDemo(); stopDemo = null; run && run.stop(); run = null; hear.querySelector('span').textContent = 'Hear it'; if (sing) { sing.classList.remove('live'); sing.querySelector('span').textContent = 'Sing it'; } };
  onLeave(stopAll);
  const reps = Math.max(1, ex.repeat || 1);
  const seq = () => { let out = []; for (let i = 0; i < reps; i++) out = out.concat(notes, i < reps - 1 ? ['-'] : []); return out; };

  if (ex.kind === 'hold-note') {
    hear.onclick = async () => {
      if (stopDemo) return stopAll();
      hear.querySelector('span').textContent = 'Stop';
      const p = parseToken(notes[0]); const dur = Math.max(2, ex.holdSeconds || 3);
      stopDemo = await playPhrase([notes[0]], { bpm: 60 / dur, notationEl: nEl, onEnd: () => { stopDemo = null; hear.querySelector('span').textContent = 'Hear it'; } });
      void p;
    };
    sing.onclick = () => {
      if (run) return stopAll();
      stopAll(); sing.classList.add('live'); sing.querySelector('span').textContent = 'Stop';
      const target = parseToken(notes[0]).semi; graph.target = target;
      const need = (ex.holdSeconds || 4) * 1000; let held = 0, best = 0, last = performance.now(), gap = 0, wrong = 0;
      st.textContent = 'Sing ' + swaraName(target) + ' and hold it steady.';
      run = { stop: () => mic.stop() };
      startMic((p) => {
        const now = performance.now(), dt = now - last; last = now;
        const n = graph.push(p);
        const ok = n && ((n.semi - target) % 12 === 0) && Math.abs(n.cents) < S.tolerance;
        if (ok) { held += dt; gap = 0; wrong = 0; st.className = 'status good'; st.textContent = 'Steady… ' + (held / 1000).toFixed(1) + ' s'; }
        else if (!n) {
          // a short silence (breath, mic dropout) pauses the timer; only a long one resets it
          gap += dt;
          if (gap > 700) { if (held > best) best = held; held = 0; }
        } else {
          // off the note: forgive a brief wobble, reset only if it lasts
          wrong += dt;
          if (wrong > 350) { if (held > best) best = held; held = 0; }
          st.className = 'status bad';
          st.textContent = (n.semi - target) % 12 === 0 ? (n.cents > 0 ? 'Slightly sharp. Relax down.' : 'Slightly flat. Lift a little.') : 'That’s ' + swaraName(n.semi) + '. Find ' + swaraName(target) + '.';
        }
        hb.style.width = Math.min(100, (held / need) * 100) + '%';
        if (held >= need) { stopAll(); st.className = 'status good'; st.textContent = `Shabash! You held ${swaraName(target)} for ${(need / 1000)} seconds.`; onPass && onPass(); }
      });
    };
    return;
  }

  if (ex.kind === 'listen-identify') {
    const pool = [...new Set(semisOf(notes).filter((x) => x != null))];
    let round = 0, score = 0, answer = null;
    const after = $('[data-after]', root);
    after.innerHTML = pool.map((s) => `<button class="btn ghost" data-ans="${s}">${tokenHTML(tokenFromSemiLocal(s), S.script)}</button>`).join('');
    $('[data-graph]', root).style.display = 'none'; $('.hold-bar', root).style.display = 'none';
    st.textContent = 'Press Hear it. Then tap the swara you heard. 5 rounds.';
    hear.onclick = () => { unlockAudio(); if (answer == null) answer = pool[Math.floor(Math.random() * pool.length)]; engine.playNote(0, 0.7); setTimeout(() => engine.playNote(answer, 1.2), 800); st.className = 'status'; st.textContent = `Round ${round + 1} of 5: Sa, then the mystery note.`; };
    $$('[data-ans]', after).forEach((b) => b.onclick = () => {
      if (answer == null) return toast('Press Hear it first.');
      const ok = +b.dataset.ans === answer; round++; if (ok) score++;
      st.className = 'status ' + (ok ? 'good' : 'bad');
      st.textContent = (ok ? 'Correct, ' : 'It was ') + swaraName(answer) + `. Score ${score}/${round}.`;
      answer = null;
      if (round >= 5) { if (score >= 4) { st.textContent += ' Well done!'; onPass && onPass(); } else st.textContent += ' Try another 5 rounds.'; round = 0; score = 0; }
    });
    return;
  }

  // sing-sequence (default)
  hear.onclick = async () => {
    if (stopDemo) return stopAll();
    stopAll(); hear.querySelector('span').textContent = 'Stop';
    stopDemo = await playPhrase(seq(), { bpm: +bpmIn.value, notationEl: nEl, onEnd: () => { stopDemo = null; hear.querySelector('span').textContent = 'Hear it'; } });
  };
  if (sing) sing.onclick = () => {
    if (run) return stopAll();
    stopAll(); sing.classList.add('live'); sing.querySelector('span').textContent = 'Stop';
    $$('.sw', nEl || root).forEach((m) => m.classList.remove('hit'));
    run = follow({ tokens: notes, graph, notationEl: nEl, statusEl: st, holdBar: hb, holdMs: Math.max(250, 60000 / +bpmIn.value * 0.45),
      onDone: () => { run = null; sing.classList.remove('live'); sing.querySelector('span').textContent = 'Sing it'; onPass && onPass(); } });
    const after = $('[data-after]', root);
    after.innerHTML = '<button class="btn ghost" data-skip>Skip this note</button>';
    $('[data-skip]', after).onclick = () => run && run.skip();
  };
}

function taalBlock(t) {
  const key = String(t.name || '').toLowerCase().replace(/[^a-z]/g, '');
  const builtin = TAALS.find((x) => x.id === key || x.name.toLowerCase() === key || (key.startsWith('teen') && x.id === 'teentaal') || (key.startsWith('jhap') && x.id === 'jhaptaal') || (key.startsWith('ek') && x.id === 'ektaal') || (key.startsWith('kah') && x.id === 'keherwa'));
  const taal = t.bols && t.bols.length ? { ...(builtin || {}), ...t, marks: builtin && builtin.matras === t.bols.length ? builtin.marks : null } : (builtin || TAALS[0]);
  const vib = taal.vibhag && taal.vibhag.length ? taal.vibhag : [taal.bols.length];
  let i = 0;
  const marks = taal.marks || vib.map((_, j) => j === 0 ? 'X' : String(j + 1));
  const grid = vib.map((n, vi) => {
    const cells = []; for (let j = 0; j < n; j++, i++) cells.push(`<span class="matra" data-m="${i}">${esc(taal.bols[i] || '')}</span>`);
    return `<div class="vibhag"><span class="mark">${esc(marks[vi] || '')}</span>${cells.join('')}</div>`;
  }).join('');
  return { taal, html: `<div class="taal-grid">${grid}</div>` };
}
function wireTaal(root, taal, getBpm) {
  const btn = $('[data-taal-play]', root);
  let on = false;
  btn.onclick = () => {
    unlockAudio();
    if (on) { engine.stopTaal(); on = false; btn.querySelector('span').textContent = 'Play theka'; $$('.matra', root).forEach((m) => m.classList.remove('now')); return; }
    on = true; btn.querySelector('span').textContent = 'Stop';
    engine.startTaal({ ...taal, matras: taal.bols.length }, getBpm(), (m) => $$('.matra', root).forEach((x) => x.classList.toggle('now', +x.dataset.m === m)));
  };
}

function viewLesson(v, id) {
  const f = findLesson(id);
  if (!f) { v.innerHTML = '<p>That lesson isn’t here. <a href="#/learn">Back to the course</a></p>'; return; }
  const { L, li, lesson, i } = f;
  const next = nextLessonId(li, i);
  const r = lesson.raagaId ? raagaById(lesson.raagaId) : null;
  const tb = lesson.taal ? taalBlock(lesson.taal) : lesson.exercise?.kind === 'taal-count' ? taalBlock(TAALS[0]) : null;
  const done = !!S.progress[lesson.id]?.done;
  v.innerHTML = `
    <a class="crumb" href="#/learn">${ICON.back}Level ${li + 1}: ${esc(L.title)}</a>
    <h1>${esc(lesson.title)}</h1>
    <p class="muted small">${esc(kindLabel(lesson))} · lesson ${i + 1} of ${L.lessons.length}</p>
    ${teacherCard(lesson.script)}
    ${tb ? `<div class="panel" data-taalp><h3>${esc(tb.taal.name)} · ${tb.taal.bols.length} matras</h3>${tb.html}
      <div class="row"><button class="btn" data-taal-play>${ICON.play}<span>Play theka</span></button>
      <label class="muted small row" style="gap:6px">Tempo <input type="range" min="40" max="200" value="${lesson.exercise?.bpm || 70}" data-tbpm style="width:120px"></label></div>
      ${lesson.taal?.clap ? `<p class="muted small" style="margin-top:8px">${esc(lesson.taal.clap)}</p>` : ''}</div>` : ''}
    ${lesson.exercise && lesson.exercise.kind !== 'taal-count' ? exerciseBlock(lesson.exercise) : ''}
    ${r ? `<div class="panel"><h3>Raag ${esc(r.name)} <span class="deva muted">${esc(r.devanagari || '')}</span></h3>
      <p class="muted small">${esc(thaatName(r.thaat))} thaat · ${esc(r.time || '')}</p><a class="btn ghost" href="#/raaga/${r.id}">Open Raag ${esc(r.name)}</a></div>` : ''}
    <div class="panel"><p class="muted small" style="margin-bottom:10px">${esc(lesson.passTarget || 'Mark this lesson done when you feel ready.')}</p>
      <div class="row"><button class="btn ${done ? 'ghost' : 'primary'}" data-done>${done ? 'Done' : 'Mark as done'}</button>
      ${next ? `<a class="btn ghost" href="#/lesson/${next}">Next lesson</a>` : ''}</div></div>`;
  const play = wireTeacher(v, lesson.script);
  if (S.autoplay && voice.hasKey() && engine.ctx) play();
  if (tb) wireTaal($('[data-taalp]', v), tb.taal, () => +$('[data-tbpm]', v).value);
  const exRoot = $('[data-ex]', v);
  const pass = () => { markDone(lesson.id); $('[data-done]', v).textContent = 'Done'; $('[data-done]', v).classList.replace('primary', 'ghost'); toast('Lesson complete.'); };
  if (exRoot) wireExercise(exRoot, lesson.exercise, { lessonId: lesson.id, onPass: pass, allowed: r ? notesSet(r) : null });
  $('[data-done]', v).onclick = () => { pass(); if (next) location.hash = '#/lesson/' + next; };
}

function viewRiyaz(v) {
  v.innerHTML = `
    <h1>Riyaz</h1>
    <p class="lede">Turn on the tanpura, sing an “aa” on Sa and watch your voice. Green means you are on the note.</p>
    <div class="graph-wrap" data-graph></div>
    <div class="row" style="margin-top:10px"><button class="btn primary" data-mic>${ICON.mic}<span>Listen to me</span></button>
      <span class="muted small">Headphones give the cleanest reading.</span></div>
    <p class="muted small" data-meter style="font-variant-numeric:tabular-nums;margin-top:6px"></p>
    <div data-harm></div>
    <div class="panel" data-taalp>
      <div class="row spread"><h3 style="margin:0">Tabla</h3>
        <select data-taal aria-label="Taal">${TAALS.map((t) => `<option value="${t.id}" ${t.id === S.riyazTaal ? 'selected' : ''}>${t.name} (${t.matras})</option>`).join('')}</select></div>
      <div data-grid></div>
      <div class="row"><button class="btn" data-taal-play>${ICON.play}<span>Play theka</span></button>
        <label class="muted small row" style="gap:6px">Tempo <input type="range" min="40" max="240" value="${S.riyazBpm}" data-tbpm style="width:130px"> <span data-tbv>${S.riyazBpm}</span> bpm</label></div>
    </div>`;
  const graph = new PitchGraph($('[data-graph]', v), { lo: -7, hi: 14 });
  const harm = harmonium($('[data-harm]', v), { lo: -7, hi: 17 });
  void harm;
  const micBtn = $('[data-mic]', v); let on = false;
  micBtn.onclick = async () => {
    if (on) { mic.stop(); on = false; micBtn.classList.remove('live'); micBtn.querySelector('span').textContent = 'Listen to me'; return; }
    if (await startMic((p) => graph.push(p))) {
      on = true; micBtn.classList.add('live'); micBtn.querySelector('span').textContent = 'Stop listening';
      // live mic meter: shows what the phone is actually hearing
      const meter = $('[data-meter]', v);
      const iv = setInterval(() => {
        if (!mic.running) { clearInterval(iv); meter.textContent = ''; return; }
        const bars = Math.min(20, Math.round(Math.sqrt(mic.level) * 60));
        meter.textContent = `Mic ${'▮'.repeat(bars)}${'▯'.repeat(20 - bars)}  clarity ${Math.round(mic.clarity * 100)}%  · ${mic.settings || ''}`;
      }, 150);
      onLeave(() => clearInterval(iv));
    }
  };
  const tp = $('[data-taalp]', v);
  const renderTaal = () => { const t = TAALS.find((x) => x.id === S.riyazTaal); $('[data-grid]', tp).innerHTML = taalBlock(t).html; return t; };
  let taal = renderTaal();
  const tb = $('[data-tbpm]', v);
  tb.oninput = () => { $('[data-tbv]', v).textContent = tb.value; S.riyazBpm = +tb.value; save(); };
  tb.onchange = () => { if (engine._taal) { engine.stopTaal(); $('[data-taal-play]', tp).click(); $('[data-taal-play]', tp).click(); } };
  $('[data-taal]', v).onchange = (e) => { S.riyazTaal = e.target.value; save(); engine.stopTaal(); taal = renderTaal(); wire(); };
  const wire = () => { const btn = $('[data-taal-play]', tp); btn.querySelector('span').textContent = 'Play theka'; const nb = btn.cloneNode(true); btn.replaceWith(nb); wireTaal(tp, taal, () => +tb.value); };
  wire();
}

function viewRaagas(v) {
  const levelsF = [['all', 'All'], ['1', 'First raagas'], ['2', 'Intermediate'], ['3', 'Advanced']];
  let lvl = 'all', thaat = 'all', q = '';
  v.innerHTML = `<h1>Raagas</h1>
    <p class="lede">${DATA.raagas.length} raagas across the 10 thaats. Dots show which of the 12 swaras each raag uses.</p>
    <input class="search" type="search" placeholder="Search by name, thaat or time" data-q aria-label="Search raagas">
    <div class="chips" data-lv>${levelsF.map(([k, n]) => `<button class="chip" data-k="${k}" aria-pressed="${k === 'all'}">${n}</button>`).join('')}</div>
    <div class="chips" data-th><button class="chip" data-k="all" aria-pressed="true">All thaats</button>${DATA.thaats.map((t) => `<button class="chip" data-k="${t.id}" aria-pressed="false">${esc(t.name)}</button>`).join('')}</div>
    <ul class="raaga-list" data-list></ul>`;
  const draw = () => {
    const ql = q.toLowerCase();
    const list = DATA.raagas.filter((r) => (lvl === 'all' || String(r.level) === lvl) && (thaat === 'all' || r.thaat === thaat)
      && (!ql || [r.name, r.devanagari, thaatName(r.thaat), r.time, r.mood].join(' ').toLowerCase().includes(ql)))
      .sort((a, b) => (a.level - b.level) || a.name.localeCompare(b.name));
    $('[data-list]', v).innerHTML = list.map((r) => {
      const ns = notesSet(r);
      return `<li><a href="#/raaga/${r.id}"><span class="name">${esc(r.name)}<span class="deva">${esc(r.devanagari || '')}</span></span>
        <span class="dots" aria-label="Uses ${[...ns].sort((a, b) => a - b).map((i) => FULL[i]).join(', ')}">${Array.from({ length: 12 }, (_, i) => `<i class="${ns.has(i) ? 'on' : ''} ${i === 0 ? 'sa' : ''}"></i>`).join('')}</span>
        <span class="meta">${esc(thaatName(r.thaat))} · ${esc(r.time || '')}</span></a></li>`;
    }).join('') || '<li class="muted" style="padding:14px 0">No raag matches. Try a shorter search.</li>';
  };
  $('[data-q]', v).oninput = (e) => { q = e.target.value; draw(); };
  const chipset = (sel, set) => $$(sel + ' .chip', v).forEach((b) => b.onclick = () => { $$(sel + ' .chip', v).forEach((x) => x.setAttribute('aria-pressed', x === b)); set(b.dataset.k); draw(); });
  chipset('[data-lv]', (k) => lvl = k); chipset('[data-th]', (k) => thaat = k);
  draw();
}

// What Sanjay says about a raag (Hindi)
function raagaSpeech(r) {
  const name = r.devanagari || r.name;
  const parts = [`राग ${name}।`, `यह ${THAAT_HI[r.thaat] || ''} थाट का राग है।`];
  if (r.time_hi) parts.push(`इसके गाने का समय है, ${r.time_hi}।`);
  if (r.jati) parts.push(`इसकी जाति ${jatiHi(r.jati)} है।`);
  if (r.vadi) parts.push(`इसका वादी स्वर ${spoken([r.vadi])} है, और संवादी ${spoken([r.samvadi])}।`);
  if (r.varjit && r.varjit.length) parts.push(`इसमें ${spoken(r.varjit)} वर्जित है, कम से कम एक दिशा में।`);
  parts.push(`आरोह है, ${spoken(r.aroha)}।`, `अवरोह है, ${spoken(r.avaroha)}।`);
  if (r.notes_hi) parts.push(r.notes_hi);
  return parts.join(' ');
}

function viewRaaga(v, id) {
  const r = raagaById(id);
  if (!r) { v.innerHTML = '<p>That raag isn’t in the list yet. <a href="#/raagas">See all raagas</a></p>'; return; }
  const ns = notesSet(r);
  const phrases = [['Aroha', r.aroha], ['Avaroha', r.avaroha], ['Pakad', r.pakad], ['Chalan', r.chalan]].filter(([, t]) => t && t.length);
  const lessonRefs = DATA.levels.flatMap((L) => L.lessons.filter((x) => x.raagaId === r.id));
  v.innerHTML = `
    <a class="crumb" href="#/raagas">${ICON.back}All raagas</a>
    <h1>Raag ${esc(r.name)} <span class="deva muted" style="font-size:24px">${esc(r.devanagari || '')}</span></h1>
    <p class="lede">${esc(r.mood || '')}</p>
    <div class="panel"><dl class="facts">
      <dt>Thaat</dt><dd>${esc(thaatName(r.thaat))}</dd>
      <dt>Time</dt><dd>${esc(r.time || '')}</dd>
      <dt>Jati</dt><dd>${esc(r.jati || '')}</dd>
      <dt>Vadi · samvadi</dt><dd class="notation" style="font-size:18px;line-height:1.6">${tokenHTML(r.vadi, S.script)} · ${tokenHTML(r.samvadi, S.script)}</dd>
      ${r.varjit && r.varjit.length ? `<dt>Varjit</dt><dd class="notation" style="font-size:18px;line-height:1.6">${phraseHTML(r.varjit, S.script)}</dd>` : ''}
    </dl></div>
    ${teacherCard(raagaSpeech(r), 'About this raag')}
    <div class="panel"><div class="row spread"><h3 style="margin:0">Phrases</h3>${demoSeg()}</div>
      ${phrases.map(([n, t], pi) => `<div class="phrase" data-ph="${pi}"><div class="row"><span class="phrase-label">${n}</span>
        <button class="btn ghost" data-play="${pi}">${ICON.play}<span>Play</span></button></div>
        <div class="notation ${S.script === 'deva' ? 'deva-script' : ''}">${phraseHTML(t, S.script)}</div></div>`).join('')}
      <label class="muted small row" style="gap:6px;margin-top:8px">Tempo <input type="range" min="40" max="160" value="66" data-rbpm style="width:140px"></label>
    </div>
    <div data-practice></div>
    <div data-harm></div>
    ${lessonRefs.length ? `<div class="panel"><h3>In the course</h3>${lessonRefs.map((l) => `<a class="btn ghost" style="margin:4px 6px 0 0" href="#/lesson/${l.id}">${esc(l.title)}</a>`).join('')}</div>` : ''}`;
  wireTeacher(v, raagaSpeech(r));
  wireDemoSeg(v);
  // a tanpura that suits the raag
  const first = ns.has(7) ? 'P' : ns.has(5) ? 'm' : 'N';
  if (first !== S.tanpuraFirst) {
    const prev = engine.tanpuraFirst; engine.tanpuraFirst = first; engine.restartTanpuraIfOn();
    onLeave(() => { engine.tanpuraFirst = prev; engine.restartTanpuraIfOn(); });
  }
  const harm = harmonium($('[data-harm]', v), { lo: -7, hi: 17, allowed: ns });
  let stop = null, playingBtn = null;
  const reset = () => { stop && stop(); stop = null; if (playingBtn) playingBtn.querySelector('span').textContent = 'Play'; playingBtn = null; };
  onLeave(reset);
  $$('[data-play]', v).forEach((b) => b.onclick = async () => {
    const was = playingBtn === b; reset(); if (was) return;
    playingBtn = b; b.querySelector('span').textContent = 'Stop';
    const pi = +b.dataset.play;
    stop = await playPhrase(phrases[pi][1], { bpm: +$('[data-rbpm]', v).value, notationEl: $(`[data-ph="${pi}"] .notation`, v), harm, onEnd: () => { if (playingBtn === b) { b.querySelector('span').textContent = 'Play'; playingBtn = null; stop = null; } } });
  });
  // practice: aroha + avaroha
  const pr = $('[data-practice]', v);
  const ex = { kind: 'sing-sequence', notes: [...(r.aroha || []), '-', ...(r.avaroha || [])], bpm: 60, instructions: 'Sing the aroha and avaroha. The app moves on when you hold each note in tune.' };
  pr.innerHTML = exerciseBlock(ex);
  $('h3', pr).textContent = 'Practise the aroha and avaroha';
  wireExercise($('[data-ex]', pr), ex, { allowed: ns });
}

// ---------------------------------------------------------------- guided Sa coach
const HI_NAME = { Sa: 'सा', Re: 'रे', Ga: 'ग', Ma: 'म', Pa: 'प', Dha: 'ध', Ni: 'नि' };
const hiName = (semi) => { const n = swaraName(semi); const base = Object.keys(HI_NAME).find((k) => n.startsWith(k)); return base ? HI_NAME[base] : n; };
function viewCoach(v) {
  v.innerHTML = `<a class="crumb" href="#/learn">${ICON.back}Back to the course</a>
    <h1>Learn Sa with Sanjay</h1>
    <p class="lede">Sanjay plays Sa, you sing “saaa”, and he tells you how to fix it. Use wired earphones, or no earphones. Bluetooth earbuds make the mic poor.</p>
    <div class="panel teacher"><div class="avatar" data-av aria-hidden="true">स</div>
      <div style="flex:1"><p class="script" lang="hi" data-say style="min-height:3.2em">तैयार हों तो नीचे बटन दबाइए।</p>
      <p class="muted small" data-en></p></div></div>
    <div class="graph-wrap" data-graph></div>
    <div class="hold-bar"><i data-hold></i></div>
    <p class="status" data-status></p>
    <div class="row"><button class="btn primary" data-go>${ICON.mic}<span>Start</span></button></div>`;
  const graph = new PitchGraph($('[data-graph]', v), { lo: -7, hi: 14 });
  graph.target = 0;
  const sayEl = $('[data-say]', v), enEl = $('[data-en]', v), st = $('[data-status]', v), hb = $('[data-hold]', v), av = $('[data-av]', v), go = $('[data-go]', v);
  let token = 0, running = false, startedTan = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const say = async (hi, en) => {
    sayEl.textContent = hi; enEl.textContent = en || '';
    try { await Promise.race([voice.speak(hi, { onStart: () => av.classList.add('speaking') }), wait(22000)]); } catch (e) { toast('Voice problem: ' + (e && e.message || e), 5000); }
    av.classList.remove('speaking');
  };
  const stop = () => { token++; running = false; voice.stop(); mic.stop(); engine.duck(false); if (startedTan && engine.tanpuraOn) engine.stopTanpura(); startedTan = false; go.querySelector('span').textContent = 'Start'; go.classList.remove('live'); };
  onLeave(stop);

  // Listen for one attempt. Ends when she has sung and then gone quiet, or after maxWait.
  const listen = (my) => new Promise((resolve) => {
    const cents = [], names = []; let voiced = 0, silent = 0, started = false, last = performance.now(), t0 = last;
    let inTune = 0;
    startMic((p) => {
      if (my !== token) return;
      const now = performance.now(), dt = now - last; last = now;
      const n = graph.push(p);
      if (n) {
        started = true; silent = 0; voiced += dt;
        const toSa = ((n.semi % 12) + 12) % 12 === 0;
        names.push(n.semi);
        if (toSa) { cents.push(n.cents); if (Math.abs(n.cents) < S.tolerance) { inTune += dt; st.className = 'status good'; st.textContent = 'Sa. Hold it steady…'; } else { inTune = Math.max(0, inTune - dt); st.className = 'status bad'; st.textContent = n.cents > 0 ? 'A little high' : 'A little low'; } }
        else { st.className = 'status'; st.textContent = 'You are on ' + swaraName(n.semi) + '. Come to Sa.'; }
      } else { silent += dt; inTune = Math.max(0, inTune - dt * 0.5); }
      if (!started && !n) { st.textContent = 'Sing now. I am listening…'; }
      hb.style.width = Math.min(100, inTune / 40) + '%';
      const end = (started && silent > 900) || (!started && now - t0 > 12000) || (voiced > 9000);
      if (end) { mic.stop(); engine.duck(false); resolve({ voiced, cents, names, inTune, started }); }
    }).then((ok) => { if (!ok) resolve({ failed: true }); });
  });
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };

  go.onclick = async () => { try { await runCoach(); } catch (e) { st.className = 'status bad'; st.textContent = 'Problem: ' + (e && e.message || e); stop(); } };
  const runCoach = async () => {
    if (running) return stop();
    unlockAudio(); running = true; const my = ++token; go.querySelector('span').textContent = 'Stop'; go.classList.add('live');
    if (!engine.tanpuraOn) { engine.startTanpura(); startedTan = true; }
    await say('नमस्ते। आज हम सिर्फ़ एक सुर सीखेंगे: सा। यह सबसे ज़रूरी सुर है, बाक़ी सब इसी से बनते हैं।', 'Today we learn one note: Sa. Every other note is measured from it.');
    let good = 0, tries = 0;
    while (my === token && good < 3 && tries < 12) {
      tries++; hb.style.width = '0%'; st.className = 'status'; st.textContent = 'Listen…';
      await say(good === 0 && tries === 1 ? 'अब ध्यान से सुनिए। हारमोनियम पर जो पहला सुर बज रहा है, उसका नाम है सा।' : 'एक बार फिर ध्यान से सुनिए। यह सुर है सा, इसे याद कर लीजिए।', 'Listen. This is Sa.');
      if (my !== token) return;
      st.textContent = 'Playing Sa…'; unlockAudio(); engine.playNote(0, 2.2); await wait(2600);
      if (my !== token) return;
      await say(good === 0 && tries === 1 ? 'अब आपकी बारी है। गहरी सांस लीजिए, और इसी सुर में लंबा सा गाइए, चार सेकंड तक।' : 'अब आपकी बारी है। इसी सुर में लंबा सा गाइए, चार सेकंड तक।', 'Now you sing “saaa” for about four seconds.');
      if (my !== token) return;
      st.className = 'status'; st.textContent = 'Starting the microphone…';
      const r = await listen(my);
      if (my !== token) return;
      if (r.failed) { await say('माइक चालू नहीं हुआ। सेटिंग में माइक की अनुमति दीजिए।', 'The mic did not start. Allow the microphone in Safari settings.'); break; }
      let hi, en;
      if (!r.started) { hi = 'मुझे आवाज़ नहीं आई। फ़ोन को मुँह के पास रखिए और थोड़ा ज़ोर से गाइए।'; en = 'I did not hear you. Hold the phone closer and sing a bit louder.'; }
      else if (r.voiced < 1500) { hi = 'बहुत छोटा था। साँस भरकर, चार सेकंड तक एक ही आवाज़ में खींचिए।'; en = 'Too short. Take a breath and hold one steady sound for four seconds.'; }
      else {
        const onSa = r.names.filter((s) => ((s % 12) + 12) % 12 === 0).length / r.names.length;
        if (onSa < 0.5) {
          const m = med(r.names); hi = `आप ${hiName(m)} पर थे। मैं सा बजाता हूँ, उसे सुनकर वही आवाज़ निकालिए।`; en = `You were on ${swaraName(m)}. Match the Sa you hear.`;
        } else {
          const m = med(r.cents), spread = sd(r.cents);
          if (m > S.tolerance) { hi = 'थोड़ा ऊँचा गया। गले को ढीला करके हल्के से नीचे आइए।'; en = 'A little high. Relax your throat and come down slightly.'; }
          else if (m < -S.tolerance) { hi = 'थोड़ा नीचे रह गया। आवाज़ को हल्का सा ऊपर उठाइए।'; en = 'A little low. Lift the voice slightly.'; }
          else if (spread > 28) { hi = 'सुर सही है पर आवाज़ हिल रही है। पेट से धीरे-धीरे साँस छोड़ते हुए सीधा खींचिए।'; en = 'The pitch is right but it wobbles. Breathe out slowly from the belly and keep it straight.'; }
          else if (r.inTune < 2500) { hi = 'अच्छा है। अब इसे और देर तक, कम से कम तीन सेकंड, एक जगह टिकाइए।'; en = 'Good. Now hold it longer, at least three seconds.'; }
          else { good++; hi = good < 3 ? `बहुत बढ़िया! यह सही सा था। ${good} बार हो गया, ${3 - good} बार और।` : 'शाबाश! आपने तीन बार सही सा गाया।'; en = good < 3 ? `Correct Sa. ${good} of 3.` : 'Shabash! Three correct Sa.'; }
        }
      }
      st.className = 'status ' + (good && hi.startsWith('बहुत') ? 'good' : '');
      await say(hi, en);
      await wait(400);
    }
    if (my === token && good >= 3) {
      markDone('L1-1');
      await say('अब आपका सा पक्का हो रहा है। कल इसे और लंबा खींचिएगा। अगला पाठ खोलिए।', 'Your Sa is getting solid. Open the next lesson.');
      st.className = 'status good'; st.textContent = 'Sa lesson complete.';
    } else if (my === token) {
      await say('आज के लिए इतना काफ़ी है। थोड़ा पानी पीजिए और फिर कोशिश कीजिए।', 'That is enough for today. Have some water and try again.');
    }
    if (my === token) stop();
  };
}

// ---------------------------------------------------------------- settings & Sa
function saControls() {
  return `<div class="field"><span class="label">Sa (your tonic). Every swara, the tanpura and the harmonium follow it.</span>
      <div class="keygrid" data-keys>${WESTERN.map((k) => `<button data-k="${k}" aria-pressed="${k === S.saKey}">${k}</button>`).join('')}</div></div>
    <div class="field"><span class="label">Octave</span><div class="seg" data-octs>${[2, 3, 4].map((o) => `<button data-o="${o}" aria-pressed="${o === S.saOct}">${o}${o === 3 ? ' (most men)' : o === 4 ? ' (most women)' : ''}</button>`).join('')}</div></div>
    <div class="field"><label for="fine">Fine tune: <span data-finev>${S.fine > 0 ? '+' : ''}${S.fine} cents</span> · <span data-hz>${saHz().toFixed(2)}</span> Hz</label>
      <input id="fine" type="range" min="-50" max="50" step="1" value="${S.fine}" data-fine></div>
    <div class="row"><button class="btn ghost" data-hearsa>${ICON.play}<span>Hear Sa</span></button><button class="btn ghost" data-findsa>${ICON.mic}<span>Find my Sa</span></button></div>`;
}
function wireSa(root) {
  const refresh = () => { $('[data-hz]', root).textContent = saHz().toFixed(2); $('[data-finev]', root).textContent = (S.fine > 0 ? '+' : '') + S.fine + ' cents'; };
  const commit = () => { save(); applyAudio(); engine.restartTanpuraIfOn(); refresh(); };
  $$('[data-keys] button', root).forEach((b) => b.onclick = () => { S.saKey = b.dataset.k; $$('[data-keys] button', root).forEach((x) => x.setAttribute('aria-pressed', x === b)); commit(); unlockAudio(); engine.playNote(0, 0.8); });
  $$('[data-octs] button', root).forEach((b) => b.onclick = () => { S.saOct = +b.dataset.o; $$('[data-octs] button', root).forEach((x) => x.setAttribute('aria-pressed', x === b)); commit(); unlockAudio(); engine.playNote(0, 0.8); });
  const f = $('[data-fine]', root); f.oninput = () => { S.fine = +f.value; refresh(); }; f.onchange = commit;
  $('[data-hearsa]', root).onclick = () => { unlockAudio(); engine.playNote(0, 1.5); };
  $('[data-findsa]', root).onclick = findMySa;
}

function openSheet(html, wire) {
  const d = $('#sheet'); $('#sheetBody').innerHTML = html + '<div class="row" style="margin-top:16px"><button class="btn ghost" data-close>Close</button></div>';
  $('[data-close]', d).onclick = () => d.close();
  d.onclick = (e) => { if (e.target === d) d.close(); };
  wire && wire($('#sheetBody'));
  d.addEventListener('close', () => { mic.stop(); }, { once: true });
  if (!d.open) d.showModal();
}

function findMySa() {
  openSheet(`<h2 style="margin-top:0">Find my Sa</h2>
    <p>Sing two notes on “aa”. First the lowest note you can sing comfortably, then the highest. Don’t strain.</p>
    <div class="graph-wrap" data-graph></div>
    <p class="status" data-st>Step 1: press Record low, then sing your lowest comfortable note for 3 seconds.</p>
    <div class="row"><button class="btn primary" data-low>${ICON.mic}<span>Record low</span></button><button class="btn" data-high disabled>${ICON.mic}<span>Record high</span></button></div>
    <div data-res></div>`, (root) => {
    const graph = new PitchGraph($('[data-graph]', root), { lo: -12, hi: 24 });
    let low = null, high = null;
    const capture = (btn, done) => {
      const got = []; btn.disabled = true; let t0 = null;
      startMic((p) => {
        graph.push(p);
        if (p) { if (!t0) t0 = performance.now(); got.push(p.freq); }
        if (t0 && performance.now() - t0 > 3000) {
          mic.stop(); btn.disabled = false;
          const s = got.sort((a, b) => a - b); done(s[Math.floor(s.length / 2)]);
        }
      });
    };
    const midiOf = (f) => 69 + 12 * Math.log2(f / 440);
    $('[data-low]', root).onclick = () => capture($('[data-low]', root), (f) => { low = f; $('[data-st]', root).textContent = `Low note: ${f.toFixed(0)} Hz. Step 2: press Record high and sing your highest comfortable note.`; $('[data-high]', root).disabled = false; });
    $('[data-high]', root).onclick = () => capture($('[data-high]', root), (f) => {
      high = f;
      // Sa sits about a fourth above your lowest comfortable note (so mandra Pa is reachable)
      let m = Math.round(midiOf(low) + 5);
      const top = midiOf(high);
      if (m + 12 > top) m = Math.max(Math.round(midiOf(low) + 2), Math.round(top - 12));
      const key = WESTERN[((m % 12) + 12) % 12], oct = Math.floor(m / 12) - 1;
      $('[data-st]', root).textContent = `Your range: ${low.toFixed(0)}–${high.toFixed(0)} Hz.`;
      $('[data-res]', root).innerHTML = `<div class="panel"><h3>Suggested Sa: ${key}${oct}</h3><p class="muted small">This leaves room for mandra Pa below and taar Sa above.</p>
        <div class="row"><button class="btn ghost" data-try>${ICON.play}<span>Hear it</span></button><button class="btn primary" data-use>Use ${key}${oct}</button></div></div>`;
      $('[data-try]', root).onclick = () => { unlockAudio(); const f2 = midiToFreq(m); const prev = engine.saHz; engine.saHz = f2; engine.playNote(0, 1.4); engine.saHz = prev; };
      $('[data-use]', root).onclick = () => { S.saKey = key; S.saOct = oct; S.fine = 0; save(); applyAudio(); engine.restartTanpuraIfOn(); $('#sheet').close(); toast(`Sa is now ${key}${oct}.`); route(); };
    });
  });
}

function viewSettings(v) {
  const voiceOpts = VOICES.map((x) => `<option value="${x.id}" ${x.id === S.voiceId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')
    + (VOICES.some((x) => x.id === S.voiceId) ? '' : `<option value="${esc(S.voiceId)}" selected>Custom: ${esc(S.voiceId)}</option>`);
  v.innerHTML = `<h1>Settings</h1>
    <h2>Your Sa</h2><div class="panel" data-sa>${saControls()}</div>
    <h2>Tuning</h2><div class="panel">
      <div class="field"><span class="label">How the 12 swaras are tuned above Sa</span>
        <div class="seg" data-tuning><button data-t="equal" aria-pressed="${S.tuning === 'equal'}">Equal (like a harmonium)</button><button data-t="just" aria-pressed="${S.tuning === 'just'}">Just intonation (natural ratios)</button></div></div>
      <p class="muted small">Just intonation tunes Pa to 3/2 and Ga to 5/4 of Sa, closer to how a tanpura rings. Equal temperament matches a real harmonium.</p>
      <div class="field"><label for="tol">Pitch strictness: ±<span data-tolv>${S.tolerance}</span> cents</label><input id="tol" type="range" min="10" max="50" value="${S.tolerance}" data-tol></div>
    </div>
    <h2>Tanpura and sound</h2><div class="panel">
      <div class="field"><span class="label">First string</span><div class="seg" data-tfirst>${[['P', 'Pa'], ['m', 'Ma'], ['N', 'Ni']].map(([k, n]) => `<button data-k="${k}" aria-pressed="${S.tanpuraFirst === k}">${n}</button>`).join('')}</div></div>
      <div class="field"><label>Tanpura speed</label><input type="range" min="3" max="8" step=".2" value="${S.tanpuraSpeed}" data-tspeed></div>
      <div class="field"><label>Tanpura volume</label><input type="range" min="0" max="1" step=".05" value="${S.volTan}" data-vol="volTan"></div>
      <div class="field"><label>Harmonium volume</label><input type="range" min="0" max="1" step=".05" value="${S.volHarm}" data-vol="volHarm"></div>
      <div class="field"><label>Tabla volume</label><input type="range" min="0" max="1" step=".05" value="${S.volTabla}" data-vol="volTabla"></div>
      <div class="field"><span class="label">Swara names</span><div class="seg" data-script><button data-k="roman" aria-pressed="${S.script !== 'deva'}">Sa Re Ga</button><button data-k="deva" aria-pressed="${S.script === 'deva'}">सा रे ग</button></div></div>
    </div>
    <h2>Sound check</h2><div class="panel">
      <p class="muted small">Tap this if you hear nothing. It plays three short beeps in different ways and shows what your phone reports.</p>
      <button class="btn primary" data-diag>${ICON.play}<span>Run sound check</span></button>
      <pre data-diagout style="white-space:pre-wrap;font-size:13px;margin:10px 0 0;color:var(--ivory-dim)"></pre>
    </div>
    <h2>Sanjay’s voice</h2><div class="panel">
      <div class="field"><label for="key">ElevenLabs API key</label><input id="key" type="password" autocomplete="off" placeholder="Paste your key" value="${esc(apiKey())}" data-key>
        <p class="muted small" style="margin-top:6px">Stored only on this phone and sent only to ElevenLabs. Find it at elevenlabs.io under Developers › API keys.</p></div>
      <div class="field"><label for="vsel">Voice</label><select id="vsel" data-voice>${voiceOpts}</select></div>
      <div class="field"><label for="msel">Model</label><select id="msel" data-model>
        <option value="eleven_multilingual_v2" ${S.model === 'eleven_multilingual_v2' ? 'selected' : ''}>Multilingual v2 (best for Hindi words)</option>
        <option value="eleven_flash_v2_5" ${S.model === 'eleven_flash_v2_5' ? 'selected' : ''}>Flash v2.5 (faster, cheaper)</option></select></div>
      <label class="toggle"><span>Read each lesson aloud when it opens</span><input type="checkbox" data-auto ${S.autoplay ? 'checked' : ''}></label>
      <div class="row" style="margin-top:8px"><button class="btn ghost" data-test>${ICON.speak}<span>Test voice</span></button></div>
      <p class="muted small" style="margin-top:10px">Every sentence Sanjay speaks is saved on your phone after the first time, so replaying costs no credits.</p>
      <button class="btn danger" data-clear style="margin-top:6px">Delete saved voice audio</button>
    </div>
    <h2>Progress</h2><div class="panel">
      <label class="toggle"><span>Open all levels (skip the unlock rule)</span><input type="checkbox" data-unlock ${S.unlockAll ? 'checked' : ''}></label>
      <button class="btn danger" data-reset style="margin-top:8px">Reset my progress</button>
    </div>
    <h2>Install on iPhone</h2><div class="panel small">
      <p>Open this page in Safari, tap the Share button, then choose <b>Add to Home Screen</b>. Swar Sadhana then opens full screen and works without internet, except for new Sanjay recordings.</p>
    </div>`;
  wireSa($('[data-sa]', v));
  $$('[data-tuning] button', v).forEach((b) => b.onclick = () => { S.tuning = b.dataset.t; save(); applyAudio(); $$('[data-tuning] button', v).forEach((x) => x.setAttribute('aria-pressed', x === b)); });
  $('[data-tol]', v).oninput = (e) => { S.tolerance = +e.target.value; $('[data-tolv]', v).textContent = S.tolerance; save(); };
  $$('[data-tfirst] button', v).forEach((b) => b.onclick = () => { S.tanpuraFirst = b.dataset.k; save(); applyAudio(); engine.restartTanpuraIfOn(); $$('[data-tfirst] button', v).forEach((x) => x.setAttribute('aria-pressed', x === b)); });
  $('[data-tspeed]', v).onchange = (e) => { S.tanpuraSpeed = +e.target.value; save(); applyAudio(); engine.restartTanpuraIfOn(); };
  $$('[data-vol]', v).forEach((r) => r.oninput = () => { S[r.dataset.vol] = +r.value; save(); unlockAudio(); applyAudio(); });
  $$('[data-script] button', v).forEach((b) => b.onclick = () => { S.script = b.dataset.k; save(); $$('[data-script] button', v).forEach((x) => x.setAttribute('aria-pressed', x === b)); });
  $('[data-key]', v).onchange = (e) => { const k = e.target.value.trim(); if (k) localStorage.setItem('swar-el-key', k); else localStorage.removeItem('swar-el-key'); voice.resetSinging(); toast(k ? 'Key saved on this phone.' : 'Key removed.'); };
  $('[data-voice]', v).onchange = (e) => { S.voiceId = e.target.value; save(); voice.resetSinging(); };
  $('[data-model]', v).onchange = (e) => { S.model = e.target.value; save(); voice.resetSinging(); };
  $('[data-auto]', v).onchange = (e) => { S.autoplay = e.target.checked; save(); };
  $('[data-unlock]', v).onchange = (e) => { S.unlockAll = e.target.checked; save(); };
  $('[data-diag]', v).onclick = async () => {
    const out = $('[data-diagout]', v); const log = (s) => { out.textContent += s + '\n'; };
    out.textContent = '';
    log('Version: swar-v12 · ' + navigator.userAgent.replace(/^.*?\(/, '(').slice(0, 60));
    log('audioSession API: ' + (navigator.audioSession ? 'yes (' + navigator.audioSession.type + ')' : 'no'));
    try {
      unlockAudio();
      const c = engine.ctx;
      log('Audio engine: ' + (c ? c.state + ', ' + c.sampleRate + ' Hz' : 'not created'));
      if (c && c.state !== 'running') { await c.resume().catch((e) => log('resume failed: ' + e.message)); log('After resume: ' + c.state); }
      // 1) plain beep straight to the speaker
      const o = c.createOscillator(), g = c.createGain(); g.gain.value = 0.3; o.frequency.value = 660;
      o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.4);
      log('Beep 1 (web audio) played.');
      await new Promise((r) => setTimeout(r, 700));
      // 2) harmonium Sa
      engine.playNote(0, 0.6); log('Beep 2 (harmonium Sa) played.');
      await new Promise((r) => setTimeout(r, 900));
      // 3) a normal audio element (not affected by web-audio rules)
      const sr = 22050, n = sr * 0.4, buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf);
      const w = (o2, s) => [...s].forEach((ch, i) => dv.setUint8(o2 + i, ch.charCodeAt(0)));
      w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
      dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.sin(2 * Math.PI * 880 * i / sr) * 8000, true);
      const a = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })));
      await a.play().then(() => log('Beep 3 (audio element) played.')).catch((e) => log('Beep 3 failed: ' + e.message));
      log('ElevenLabs key saved: ' + (apiKey() ? 'yes (' + apiKey().length + ' characters)' : 'no'));
      log('Which beeps did you hear? 1, 2, 3 or none?');
    } catch (e) { log('Failed: ' + (e && e.message)); }
  };
  $('[data-test]', v).onclick = async () => {
    unlockAudio();
    const k = $('[data-key]', v).value.trim();
    if (k && k !== apiKey()) { localStorage.setItem('swar-el-key', k); voice.resetSinging(); }
    toast(voice.hasKey() ? 'Asking ElevenLabs for Sanjay’s voice…' : 'No key saved, using the phone’s voice.', 6000);
    try {
      await voice.speak('नमस्ते। मैं संजय हूँ। आइए, सा से अपना रियाज़ शुरू करते हैं।', { onStart: () => toast('Playing Sanjay. If you hear nothing, turn up the volume.', 5000) });
    } catch (e) {
      toast(e.message === 'no-key' ? 'Paste your ElevenLabs key first.' : (e.message || 'Could not reach ElevenLabs. Check your internet connection.'), 6000);
    }
  };
  const prepBtn = $('[data-prep]', v); if (prepBtn) prepBtn.onclick = async () => {
    unlockAudio();
    const semis = semisOf(['S', 'R', 'G', 'm', 'P', 'D', 'N', "S'", "S'", 'N', 'D', 'P', 'm', 'G', 'R', 'S']);
    const ok = await ensureSinging(semis, 'voice');
    if (ok) engine.playSequence(semis, { bpm: 60, mode: 'voice', singer: (s, d) => voice.sing(s, d) });
  };
  $('[data-clear]', v).onclick = async () => { await voice.clearCache(); toast('Saved voice audio deleted.'); };
  $('[data-reset]', v).onclick = () => {
    const b = $('[data-reset]', v);
    if (b.dataset.armed) { S.progress = {}; save(); toast('Progress reset.'); b.textContent = 'Reset my progress'; delete b.dataset.armed; }
    else { b.dataset.armed = '1'; b.textContent = 'Tap again to erase all progress'; setTimeout(() => { if (b.isConnected) { b.textContent = 'Reset my progress'; delete b.dataset.armed; } }, 4000); }
  };
}

// ---------------------------------------------------------------- boot
async function boot() {
  applyAudio();
  $('#saChip').onclick = () => openSheet(`<h2 style="margin-top:0">Your Sa</h2>${saControls()}`, wireSa);
  const tan = $('#tanBtn');
  tan.onclick = () => {
    unlockAudio();
    if (engine.tanpuraOn) engine.stopTanpura(); else engine.startTanpura();
    tan.setAttribute('aria-pressed', engine.tanpuraOn);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { mic.stop(); } });
  try {
    const [r, c] = await Promise.all([fetch('raagas.json').then((x) => x.json()), fetch('curriculum.json').then((x) => x.json())]);
    DATA = { raagas: r.raagas || [], thaats: r.thaats || [], levels: c.levels || [] };
  } catch (e) {
    $('#view').innerHTML = '<p>Couldn’t load the course files. Check your connection and reload.</p>'; return;
  }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
