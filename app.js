// TOEFL Prep v2 — offline PWA aligned to the TOEFL iBT format from Jan 2026.
'use strict';
const G = window.Grading;

/* ---------- Helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const DAY = 86400000;
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(new Date(iso).getTime() + n * DAY).toISOString().slice(0, 10);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const words = t => (t.trim().match(/\S+/g) || []).length;
const SECTIONS = ['reading', 'listening', 'writing', 'speaking'];

const DEFAULT_SETTINGS = { dailyNew: 20, testDate: '', targetScore: 'Band 6 (highest)', ttsRate: 0.95 };
let timerHandle = null;
const cleanups = [];
function stopAll() {
  if (timerHandle) clearInterval(timerHandle); timerHandle = null;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  while (cleanups.length) { try { cleanups.pop()(); } catch (e) { /* ignore */ } }
}
function countdown(seconds, el, onEnd) {
  let left = seconds; el.textContent = fmtTime(left);
  timerHandle = setInterval(() => {
    left--; el.textContent = left >= 0 ? fmtTime(left) : '+' + fmtTime(-left);
    if (left === 0) { el.style.color = 'var(--bad)'; navigator.vibrate?.(200); onEnd?.(); }
  }, 1000);
  return () => left;
}
const backBtn = (label, route) => { const b = $('#back'); if (b) b.onclick = () => go(route); };

/* ---------- Settings ---------- */
async function getSettings() {
  const row = await DB.get('settings', 'main');
  return { ...DEFAULT_SETTINGS, ...(row ? row.value : {}) };
}
const saveSettings = v => DB.put('settings', { key: 'main', value: v });

/* ---------- Content: bundled packs + imported packs, merged by id ---------- */
const content = { vocab: [], reading: [], writing: [], cwords: [], build: [], listening: [], speaking: [] };
async function loadContent() {
  for (const kind of Object.keys(content)) {
    let bundled = [];
    try { bundled = await (await fetch(`content/${kind}.json`)).json(); } catch (e) { console.warn('bundle missing', kind); }
    const imported = (await DB.get('content', kind))?.items || [];
    const map = new Map();
    [...bundled, ...imported].forEach(it => map.set(it.id, it));
    content[kind] = [...map.values()];
  }
}

/* ---------- Attempts ---------- */
// One row per graded item. section: reading|listening|writing|speaking|vocab; task: sub-type; score 0..1.
async function logAttempts(rows) {
  await DB.putMany('attempts', rows.map(r => ({ id: uid(), date: today(), ts: Date.now(), ...r, score: r.score ?? (r.correct ? 1 : 0) })));
}
async function attemptsBy(section) {
  return (await DB.all('attempts')).filter(a => (a.section || 'reading') === section).sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
async function setScore(prefix) {
  const a = (await DB.all('attempts')).filter(x => x.setId === prefix);
  return a.length ? Math.round(100 * a.reduce((s, x) => s + x.score, 0) / a.length) + '%' : null;
}

/* ---------- SM-2 spaced repetition ---------- */
function sm2(card, q) {
  let { ease = 2.5, interval = 0, reps = 0 } = card;
  if (q < 3) { reps = 0; interval = 0; }
  else {
    reps += 1;
    interval = reps === 1 ? 1 : reps === 2 ? (q === 3 ? 3 : 6) : Math.round(interval * ease * (q === 3 ? 0.8 : 1));
    if (q === 5) interval = Math.round(interval * 1.3);
  }
  ease = Math.max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  return { ...card, ease, interval, reps, dueDate: addDays(today(), interval), lastReview: today() };
}
async function buildVocabQueue() {
  const settings = await getSettings();
  const srs = new Map((await DB.all('srs')).map(c => [c.wordId, c]));
  const t = today();
  const due = content.vocab.filter(w => srs.has(w.id) && srs.get(w.id).dueDate <= t);
  const introducedToday = [...srs.values()].filter(c => c.introduced === t).length;
  const fresh = content.vocab.filter(w => !srs.has(w.id)).slice(0, Math.max(0, settings.dailyNew - introducedToday));
  return { queue: [...due, ...fresh], srs, dueCount: due.length, newCount: fresh.length };
}

/* ---------- Streak ---------- */
async function streak() {
  const days = new Set();
  (await DB.all('attempts')).forEach(a => days.add(a.date));
  (await DB.all('srs')).forEach(c => c.lastReview && days.add(c.lastReview));
  (await DB.all('drafts')).forEach(d => days.add(d.date));
  let n = 0, d = today();
  if (!days.has(d)) d = addDays(d, -1);
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- Text-to-speech (offline device voices) ---------- */
let voices = [];
function loadVoices() { voices = ('speechSynthesis' in window) ? speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)) : []; }
if ('speechSynthesis' in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
// Speakers get different voices/pitch so conversations are distinguishable.
function voiceFor(speaker) {
  const prefLocal = voices.filter(v => v.localService);
  const pool = prefLocal.length ? prefLocal : voices;
  const idx = { W: 0, M: 1, N: 2, P: 3 }[speaker] ?? 0;
  return { voice: pool.length ? pool[idx % pool.length] : null, pitch: speaker === 'W' ? 1.15 : speaker === 'M' ? 0.85 : 1 };
}
async function speakLines(lines) {
  if (!('speechSynthesis' in window)) throw new Error('Text-to-speech not supported on this device');
  const { ttsRate } = await getSettings();
  for (const line of lines) {
    await new Promise((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(line.t);
      const { voice, pitch } = voiceFor(line.s);
      if (voice) u.voice = voice;
      u.lang = voice?.lang || 'en-US'; u.pitch = pitch; u.rate = ttsRate;
      u.onend = resolve; u.onerror = e => (e.error === 'interrupted' || e.error === 'canceled') ? reject(new Error('stopped')) : resolve();
      speechSynthesis.speak(u);
    });
    await new Promise(r => setTimeout(r, 350));
  }
}

/* ---------- Audio recording ---------- */
async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording not supported in this browser');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream); const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(res => rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); res(new Blob(chunks, { type: rec.mimeType || 'audio/webm' })); });
  rec.start();
  const stop = () => { if (rec.state !== 'inactive') rec.stop(); return done; };
  cleanups.push(() => stop());
  return stop;
}
const audioEl = blob => { const url = URL.createObjectURL(blob); cleanups.push(() => URL.revokeObjectURL(url)); return `<audio controls src="${url}" style="width:100%"></audio>`; };

/* ---------- Router ---------- */
const routes = { home, vocab, reading, listening, writing, speaking, progress, settings };
const titles = { home: 'TOEFL Prep', vocab: 'Vocabulary', reading: 'Reading', listening: 'Listening', writing: 'Writing', speaking: 'Speaking', progress: 'Progress', settings: 'Settings' };
// Hash routing (#reading/set/d001) so Android's back button returns to the previous screen.
const RM = matchMedia('(prefers-reduced-motion: reduce)');
const vt = fn => (!document.startViewTransition || RM.matches) ? fn() : document.startViewTransition(fn);
function go(route, ...args) {
  const hash = '#' + [route, ...args].join('/');
  if (location.hash === hash) render(); else location.hash = hash;
}
function render() {
  const [r, ...args] = decodeURIComponent(location.hash.slice(1)).split('/');
  const route = routes[r] ? r : 'home';
  stopAll();
  vt(() => {
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.route === route));
    document.body.dataset.section = SECTIONS.includes(route) ? route : '';
    $('#screenTitle').textContent = titles[route];
    window.scrollTo(0, 0);
    return routes[route](...args.filter(Boolean));
  });
}
addEventListener('hashchange', render);
document.querySelectorAll('[data-route]').forEach(b => b.addEventListener('click', () => go(b.dataset.route)));

/* Theme: auto -> light -> dark, stored per device, follows the OS while on auto */
const mqLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme(mode) {
  const h = document.documentElement;
  h.dataset.theme = mode === 'auto' ? (mqLight.matches ? 'light' : 'dark') : mode; h.dataset.themeMode = mode;
  $('#themeBtn').textContent = { auto: '🌓', light: '☀️', dark: '🌙' }[mode];
  $('#themeBtn').setAttribute('aria-label', 'Theme: ' + mode);
  $('meta[name=theme-color]').content = h.dataset.theme === 'dark' ? '#0B1622' : '#EEF2F6';
  try { localStorage.setItem('toefl-theme', mode); } catch (e) { /* storage blocked */ }
}
let themeMode = document.documentElement.dataset.themeMode || 'auto';   // tracked synchronously: fast taps never skip a step
$('#themeBtn').addEventListener('click', () => {
  themeMode = { auto: 'light', light: 'dark', dark: 'auto' }[themeMode];
  applyTheme(themeMode);                             // no view transition: its overlay swallows quick second taps
});
mqLight.addEventListener('change', () => { if (document.documentElement.dataset.themeMode === 'auto') applyTheme('auto'); });

const listItem = (attrs, title, sub, pill, ok) =>
  `<div class="list-item" ${attrs} role="button" tabindex="0"><span class="grow"><b>${esc(title)}</b><br><span class="muted">${esc(sub)}</span></span><span class="pill ${ok ? 'ok' : ''}">${esc(pill)}</span></div>`;
function bindList(route) {
  view.querySelectorAll('[data-open]').forEach(el => {
    const open = () => go(route, ...el.dataset.open.split(':'));
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
}

/* ---------- Home ---------- */
async function home() {
  const s = await getSettings();
  const { dueCount, newCount } = await buildVocabQueue();
  const st = await streak();
  const daysLeft = s.testDate ? Math.ceil((new Date(s.testDate) - new Date(today())) / DAY) : null;
  const ungraded = (await DB.all('drafts')).filter(d => d.status === 'ungraded').length;
  const bands = await sectionBands();
  // A section counts as done today once at least one item was practiced in it.
  const todays = (await DB.all('attempts')).filter(a => a.date === today());
  const doneSec = sec => todays.some(a => (a.section || 'reading') === sec);
  const vocabDone = dueCount + newCount === 0;
  const plan = [
    { go: 'vocab', sec: '', ico: '🃏', t: 'Vocabulary', sub: vocabDone ? 'All reviews done' : `${dueCount} due · ${newCount} new`, done: vocabDone },
    { go: 'reading', sec: 'reading', ico: '📖', t: 'Reading', sub: 'Complete the Words + 1 passage', done: doneSec('reading') },
    { go: 'listening', sec: 'listening', ico: '🎧', t: 'Listening', sub: '1 set · audio plays once', done: doneSec('listening') },
    { go: 'writing', sec: 'writing', ico: '✍️', t: 'Writing', sub: 'Build a Sentence or 1 timed task', done: doneSec('writing') },
    { go: 'speaking', sec: 'speaking', ico: '🎤', t: 'Speaking', sub: 'Listen and Repeat', done: doneSec('speaking') }
  ];
  const doneCount = plan.filter(p => p.done).length;
  view.innerHTML = `
    <div class="card hero">
      <div class="hero-row">
        <div><div class="sub">${daysLeft === null ? 'Set your test date in ⚙️' : daysLeft >= 0 ? 'Days to test' : 'Test date passed'}</div>
          <div class="big">${daysLeft === null ? '—' : Math.abs(daysLeft)}</div></div>
        <div class="streak"><div class="sub">Streak</div><div class="big">${st}🔥</div></div>
      </div>
      <div class="meter" role="progressbar" aria-label="Today's plan" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${doneCount}"><i style="width:${doneCount * 20}%"></i></div>
      <div class="sub" style="margin-top:6px">Today: ${doneCount} of 5 done</div>
    </div>
    <div class="card"><h2>Today's plan</h2>
      ${plan.map(p => `<div class="list-item ${p.done ? 'done' : ''}" data-go="${p.go}" ${p.sec ? `data-sec="${p.sec}"` : ''} role="button" tabindex="0">
        <span class="ico" aria-hidden="true">${p.ico}</span><span class="grow"><b>${p.t}</b><br><span class="muted">${p.sub}</span></span>
        <span class="pill ${p.done ? 'ok' : ''}">${p.done ? '✓ Done' : 'Start'}</span></div>`).join('')}
      ${ungraded ? `<div class="list-item" data-go="settings" role="button" tabindex="0"><span class="ico" aria-hidden="true">📤</span><span class="grow"><b>${ungraded} essay(s) to grade</b><br><span class="muted">Send to Claude when online</span></span><span class="pill">Export</span></div>` : ''}
    </div>
    <div class="card"><h2>Estimated bands</h2><p class="muted">1–6 scale · practice estimate</p>
      <div class="rings">${SECTIONS.map(sec => `<div data-sec="${sec}"><div class="ring" style="--v:${bands[sec] ? Math.round(bands[sec] / 6 * 100) : 0}"><b>${bands[sec] ?? '—'}</b></div>${sec}</div>`).join('')}</div></div>
    <p class="muted" style="text-align:center">Target: ${esc(s.targetScore)}</p>`;
  view.querySelectorAll('[data-go]').forEach(el => {
    el.addEventListener('click', () => go(el.dataset.go));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(el.dataset.go); } });
  });
}

/* ---------- Vocab ---------- */
async function vocab() {
  const { queue, srs } = await buildVocabQueue();
  let i = 0;
  const show = (flipped = false) => {
    if (i >= queue.length) {
      view.innerHTML = `<div class="card flash"><div class="word">🎉 Done for today</div><p class="muted">Come back tomorrow for your next reviews.</p></div>`;
      return;
    }
    const w = queue[i];
    view.innerHTML = `
      <p class="muted">${i + 1} / ${queue.length} · ${srs.has(w.id) ? 'review' : 'new'} · ${esc(w.topic || '')}</p>
      <div class="card flash" id="flash">
        <div class="word">${esc(w.word)} <button class="secondary icon" id="say" aria-label="Pronounce">🔊</button></div>
        <div class="pos">${esc(w.pos)}</div>
        ${flipped ? `<p><b>${esc(w.definition)}</b></p><p class="muted">“${esc(w.example)}”</p>
          ${w.synonyms ? `<p class="muted">Synonyms: ${esc(w.synonyms.join(', '))}</p>` : ''}` : `<p class="muted">Tap to reveal</p>`}
      </div>
      ${flipped ? `<div class="rate"><button data-q="1">Again</button><button data-q="3">Hard</button><button data-q="4">Good</button><button data-q="5">Easy</button></div>` : ''}`;
    $('#say').addEventListener('click', e => { e.stopPropagation(); speechSynthesis.cancel(); speakLines([{ s: 'N', t: w.word }]).catch(() => {}); });
    $('#flash').addEventListener('click', () => !flipped && show(true));
    view.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', async () => {
      const q = +b.dataset.q;
      const next = sm2(srs.get(w.id) || { wordId: w.id, introduced: today() }, q);
      await DB.put('srs', next); srs.set(w.id, next);
      if (q < 3) queue.push(w);
      i++; show();
    }));
  };
  show();
}

/* ---------- Shared MCQ block (reading + listening) ---------- */
function mcqHtml(questions) {
  return questions.map((q, qi) => `
    <div class="q" data-q="${q.id}"><b>${qi + 1}. ${esc(q.stem)}</b>
      ${q.options.map((o, oi) => `<button class="opt" data-oi="${oi}"><span class="letter">${'ABCD'[oi]}</span><span>${esc(o)}</span></button>`).join('')}
      <div class="explain hidden">${esc(q.explanation)}</div></div>`).join('');
}
function bindMcq(questions, onSubmit) {
  const answers = {}; let submitted = false, warned = false;
  view.querySelectorAll('.q').forEach(qe => qe.querySelectorAll('.opt').forEach(b => b.addEventListener('click', () => {
    if (submitted) return;
    qe.querySelectorAll('.opt').forEach(x => x.classList.remove('sel'));
    b.classList.add('sel'); answers[qe.dataset.q] = +b.dataset.oi;
  })));
  $('#submit').onclick = async () => {
    if (submitted) return;
    if (Object.keys(answers).length < questions.length && !warned) { warned = true; $('#submit').textContent = 'Some unanswered. Tap again to submit'; return; }
    submitted = true; stopAll();
    let correct = 0;
    const results = questions.map(q => {
      const ok = answers[q.id] === q.answer; if (ok) correct++;
      const qe = view.querySelector(`[data-q="${q.id}"]`);
      qe.querySelectorAll('.opt').forEach((b, oi) => { if (oi === q.answer) b.classList.add('right'); else if (oi === answers[q.id]) b.classList.add('wrong'); });
      qe.querySelector('.explain').classList.remove('hidden');
      return { q, ok };
    });
    await onSubmit(results);
    const btn = $('#submit'); btn.disabled = true; btn.textContent = `Score: ${correct}/${questions.length}`;
    btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
}

/* ---------- Reading ---------- */
async function reading(kind, id) {
  if (!kind) {
    const rows = async (items, k, sub) => (await Promise.all(items.map(async it => {
      const sc = await setScore(it.id); return listItem(`data-open="${k}:${it.id}"`, it.title, sub(it), sc || 'new', sc);
    }))).join('');
    view.innerHTML = `
      <div class="card"><h2>Complete the Words</h2><p class="muted">Fill in the missing letters. Tests vocabulary and spelling in context.</p>
        ${await rows(content.cwords, 'cwords', it => `Level ${it.level} · ${G.parseCompleteWords(it.text).blanks.length} blanks · 3 min`)}</div>
      <div class="card"><h2>Read in Daily Life</h2><p class="muted">Short notices, emails and schedules.</p>
        ${await rows(content.reading.filter(r => r.task === 'daily'), 'set', it => `${it.questions.length} questions · ~${it.minutes} min`)}</div>
      <div class="card"><h2>Read an Academic Passage</h2>
        ${await rows(content.reading.filter(r => r.task !== 'daily'), 'set', it => `Level ${it.level} · ${it.questions.length} questions · ~${it.minutes} min`)}</div>`;
    bindList('reading'); return;
  }
  if (kind === 'cwords') return completeWords(id);
  const set = content.reading.find(r => r.id === id);
  view.innerHTML = `
    <div class="row toolbar"><button class="secondary" id="back">← Reading</button><span class="timer" id="timer"></span></div>
    <div class="card"><h2>${esc(set.title)}</h2><div class="passage">${esc(set.passage)}</div></div>
    <div class="card">${mcqHtml(set.questions)}<button id="submit">Submit answers</button></div>`;
  backBtn('', 'reading');
  countdown((set.minutes || 10) * 60, $('#timer'));
  bindMcq(set.questions, results => logAttempts(results.map(r => ({ section: 'reading', task: set.task || 'academic', setId: set.id, itemId: r.q.id, qType: r.q.type, correct: r.ok }))));
}

function completeWords(id) {
  const set = content.cwords.find(c => c.id === id);
  const { parts, blanks } = G.parseCompleteWords(set.text);
  view.innerHTML = `
    <div class="row toolbar"><button class="secondary" id="back">← Reading</button><span class="timer" id="timer"></span></div>
    <div class="card"><h2>${esc(set.title)}</h2><p class="muted">Type the missing letters to complete each word.</p>
      <p class="cwords">${parts.map(p => p.t === 'text' ? esc(p.v) :
        `<span class="cw"><b>${esc(p.shown)}</b><input data-i="${p.i}" size="${p.missing.length}" maxlength="${p.missing.length + 2}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="missing letters ${p.i + 1}"></span>`).join('')}</p>
      <button id="submit">Check</button></div>`;
  backBtn('', 'reading');
  countdown(180, $('#timer'));
  const inputs = [...view.querySelectorAll('.cw input')];
  inputs.forEach((inp, k) => inp.addEventListener('keydown', e => { if (e.key === 'Enter' && inputs[k + 1]) { e.preventDefault(); inputs[k + 1].focus(); } }));
  $('#submit').onclick = async () => {
    stopAll();
    const r = G.gradeCompleteWords(blanks, inputs.map(i => i.value));
    inputs.forEach((inp, k) => {
      inp.disabled = true; inp.classList.add(r.results[k] ? 'ok' : 'bad');
      if (!r.results[k]) inp.insertAdjacentHTML('afterend', `<span class="fix">${esc(blanks[k].missing)}</span>`);
    });
    await logAttempts(blanks.map((b, k) => ({ section: 'reading', task: 'complete-words', setId: set.id, itemId: `${set.id}-${k}`, qType: 'complete-words', correct: r.results[k] })));
    const btn = $('#submit'); btn.disabled = true; btn.textContent = `Score: ${r.correct}/${r.total}`;
  };
  inputs[0]?.focus();
}

/* ---------- Listening ---------- */
const LISTEN_TYPES = { 'choose-response': 'Listen and Choose a Response', conversation: 'Listen to a Conversation', announcement: 'Listen to an Announcement', 'academic-talk': 'Listen to an Academic Talk' };
async function listening(id) {
  if (!id) {
    let html = `<p class="muted">Audio uses your phone's offline voices and plays <b>once</b>, like the real test. Questions appear after the audio ends.</p>`;
    for (const [type, label] of Object.entries(LISTEN_TYPES)) {
      const items = content.listening.filter(l => l.type === type);
      const rows = await Promise.all(items.map(async it => { const sc = await setScore(it.id); return listItem(`data-open="${it.id}"`, it.title, `${it.questions.length} question(s)`, sc || 'new', sc); }));
      html += `<div class="card"><h2>${label}</h2>${rows.join('') || '<p class="muted">No sets yet.</p>'}</div>`;
    }
    view.innerHTML = html; bindList('listening'); return;
  }
  const set = content.listening.find(l => l.id === id);
  view.innerHTML = `
    <button class="secondary" id="back">← Listening</button>
    <div class="card"><h2>${esc(LISTEN_TYPES[set.type])}</h2><p class="muted">${esc(set.title)}</p>
      <button id="play">▶ Play audio (once)</button><p class="muted" id="status"></p></div>
    <div class="card hidden" id="qs">${mcqHtml(set.questions)}<button id="submit">Submit answers</button>
      <details style="margin-top:12px" class="hidden" id="tx"><summary>Show transcript</summary>
        ${set.script.map(l => `<p><b>${esc(l.s)}:</b> ${esc(l.t)}</p>`).join('')}</details></div>`;
  backBtn('', 'listening');
  $('#play').onclick = async () => {
    $('#play').disabled = true; $('#status').textContent = '🔊 Listening… take notes.';
    try { await speakLines(set.script); }
    catch (e) { if (e.message === 'stopped') return; $('#status').textContent = e.message; }
    $('#status').textContent = 'Audio finished.';
    $('#qs').classList.remove('hidden');
  };
  bindMcq(set.questions, async results => {
    $('#tx').classList.remove('hidden');
    await logAttempts(results.map(r => ({ section: 'listening', task: set.type, setId: set.id, itemId: r.q.id, qType: set.type, correct: r.ok })));
  });
}

/* ---------- Writing ---------- */
async function writing(kind, id) {
  if (!kind) {
    const drafts = (await DB.all('drafts')).sort((a, b) => b.created - a.created);
    const buildRows = await Promise.all(content.build.map(async b => { const sc = await setScore(b.id); return listItem(`data-open="build:${b.id}"`, b.title, `${b.items.length} items · ~${Math.ceil(b.items.length * 0.7)} min`, sc || 'new', sc); }));
    const taskRows = type => content.writing.filter(p => p.type === type).map(p => listItem(`data-open="task:${p.id}"`, p.title, `${p.minutes} min · ${p.minWords}+ words`, 'Start')).join('');
    view.innerHTML = `
      <div class="card"><h2>Build a Sentence</h2><p class="muted">Put the words in the right order. Auto-graded.</p>${buildRows.join('')}</div>
      <div class="card"><h2>Write an Email (7 min)</h2>${taskRows('Write an Email')}</div>
      <div class="card"><h2>Academic Discussion (10 min)</h2>${taskRows('Academic Discussion')}</div>
      <div class="card"><h2>My drafts (${drafts.length})</h2>${drafts.length ? drafts.map(d => listItem(`data-draft="${d.id}"`, d.title, `${d.date} · ${d.wordCount} words`, d.status === 'graded' ? 'Score ' + d.score : 'ungraded', d.status === 'graded')).join('') : '<p class="muted">No drafts yet.</p>'}</div>`;
    bindList('writing');
    view.querySelectorAll('[data-draft]').forEach(el => el.addEventListener('click', () => showDraft(drafts.find(d => d.id === el.dataset.draft))));
    return;
  }
  if (kind === 'build') return buildSentence(id);
  return writingTask(id);
}

function buildSentence(setId) {
  const set = content.build.find(b => b.id === setId);
  let i = 0; const results = [];
  const show = () => {
    if (i >= set.items.length) {
      const c = results.filter(Boolean).length;
      view.innerHTML = `<div class="card flash"><div class="word">${c}/${results.length}</div><p class="muted">Build a Sentence complete.</p><button id="back">← Writing</button></div>`;
      backBtn('', 'writing'); return;
    }
    const it = set.items[i];
    const chips = G.buildChips(it).map((w, k) => ({ w, k }));
    const chosen = [];
    const render = (checked = null) => {
      view.innerHTML = `
        <div class="row toolbar"><button class="secondary" id="back">← Writing</button><span class="muted" style="text-align:right">${i + 1} / ${set.items.length}</span></div>
        <div class="card"><p class="muted">Speaker A:</p><p><b>${esc(it.context)}</b></p><p class="muted">Speaker B: make an appropriate reply.</p>
          <div class="answer-line">${(it.given || []).map(w => `<span class="chip given">${esc(w)}</span>`).join('')}${chosen.map((c, n) => `<button class="chip" data-un="${n}">${esc(c.w)}</button>`).join('') || '<span class="muted">Tap words below…</span>'}</div>
          <div class="chips">${chips.filter(c => !chosen.includes(c)).map(c => `<button class="chip" data-k="${c.k}">${esc(c.w)}</button>`).join('')}</div>
          ${checked === null ? `<button id="check" ${chosen.length ? '' : 'disabled'}>Check</button>` :
            `<p class="${checked ? 'okText' : 'badText'}">${checked ? '✓ Correct' : '✗ Answer: ' + esc(it.answer)}</p><button id="next">Next</button>`}
        </div>`;
      backBtn('', 'writing');
      if (checked !== null) { $('#next').onclick = () => { i++; show(); }; return; }
      view.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { chosen.push(chips.find(c => c.k === +b.dataset.k)); render(); });
      view.querySelectorAll('[data-un]').forEach(b => b.onclick = () => { chosen.splice(+b.dataset.un, 1); render(); });
      $('#check').onclick = async () => {
        const ok = G.gradeBuild(it.answer, [...(it.given || []), ...chosen.map(c => c.w)]);
        results.push(ok);
        await logAttempts([{ section: 'writing', task: 'build-sentence', setId: set.id, itemId: it.id, qType: 'build-sentence', correct: ok }]);
        render(ok);
      };
    };
    render();
  };
  show();
}

function writingTask(promptId) {
  const p = content.writing.find(x => x.id === promptId);
  const draftId = uid();
  view.innerHTML = `
    <div class="row toolbar"><button class="secondary" id="back">← Back</button><span class="timer" id="timer"></span><span class="muted" id="wc">0 words</span></div>
    <div class="card"><h2>${esc(p.title)}</h2><p style="white-space:pre-line">${esc(p.prompt)}</p></div>
    <textarea id="txt" placeholder="Type your response…" spellcheck="false" autocapitalize="sentences"></textarea>
    <div class="row" style="margin-top:10px"><button id="save">Save draft</button></div>`;
  const txt = $('#txt');
  const leftFn = countdown(p.minutes * 60, $('#timer'));
  const save = async final => {
    if (!txt.value.trim()) { if (final) go('writing'); return; }
    await DB.put('drafts', { id: draftId, promptId: p.id, title: p.title, type: p.type, prompt: p.prompt, text: txt.value, wordCount: words(txt.value),
      date: today(), created: Date.now(), minutesUsed: Math.max(0, Math.round((p.minutes * 60 - leftFn()) / 60)), status: 'ungraded', score: null, feedback: '' });
    if (final) go('writing');
  };
  const autosave = setInterval(() => save(false), 30000); cleanups.push(() => clearInterval(autosave));
  cleanups.push(() => { save(false); });              // also saves when leaving via Android back
  txt.addEventListener('input', () => { $('#wc').textContent = `${words(txt.value)} words`; });
  $('#back').onclick = async () => { await save(false); go('writing'); };
  $('#save').onclick = () => save(true);
  txt.focus();
}

function showDraft(d) {
  stopAll();
  view.innerHTML = `
    <button class="secondary" id="back">← Drafts</button>
    <div class="card"><h2>${esc(d.title)}</h2><p class="muted">${d.date} · ${d.wordCount} words · ${d.minutesUsed ?? '?'} min</p><p style="white-space:pre-line">${esc(d.text)}</p></div>
    ${d.status === 'graded' ? `<div class="card"><h2>Feedback · Score ${esc(d.score)}</h2><p style="white-space:pre-line">${esc(d.feedback)}</p></div>` : '<p class="muted">Ungraded. Export it from Settings to get Claude feedback.</p>'}
    <button class="danger" id="del">Delete draft</button>`;
  backBtn('', 'writing');
  let armed = false;
  $('#del').onclick = async () => { if (!armed) { armed = true; $('#del').textContent = 'Tap again to delete'; return; } await DB.del('drafts', d.id); go('writing'); };
}

/* ---------- Speaking ---------- */
async function speaking(id) {
  if (!id) {
    const recs = (await DB.all('recordings')).sort((a, b) => b.created - a.created);
    const row = s => listItem(`data-open="${s.id}"`, s.title, s.type === 'repeat' ? `${s.sentences.length} sentences` : `${s.prompts.length} questions · ${s.seconds || 45}s each`, 'Start');
    view.innerHTML = `
      <p class="muted">Uses your microphone. Recordings stay on this phone.</p>
      <div class="card"><h2>Listen and Repeat</h2><p class="muted">Hear a sentence once, then repeat it exactly. Compare and rate yourself.</p>${content.speaking.filter(s => s.type === 'repeat').map(row).join('')}</div>
      <div class="card"><h2>Take an Interview</h2><p class="muted">Answer each question aloud within the time limit.</p>${content.speaking.filter(s => s.type === 'interview').map(row).join('')}</div>
      <div class="card"><h2>My recordings (${recs.length})</h2>${recs.slice(0, 20).map(r => `<div style="margin:10px 0"><span class="muted">${r.date} · ${esc(r.title)}</span><br><b>${esc(r.prompt)}</b>${audioEl(r.blob)}</div>`).join('') || '<p class="muted">None yet.</p>'}
        ${recs.length > 20 ? `<p class="muted">Showing latest 20.</p>` : ''}</div>`;
    bindList('speaking'); return;
  }
  const set = content.speaking.find(s => s.id === id);
  return set.type === 'repeat' ? listenRepeat(set) : interview(set);
}

function listenRepeat(set) {
  let i = 0;
  const step = () => {
    if (i >= set.sentences.length) { view.innerHTML = `<div class="card flash"><div class="word">✅ Set complete</div><button id="back">← Speaking</button></div>`; backBtn('', 'speaking'); return; }
    const sentence = set.sentences[i];
    view.innerHTML = `
      <div class="row toolbar"><button class="secondary" id="back">← Speaking</button><span class="muted" style="text-align:right">${i + 1} / ${set.sentences.length}</span></div>
      <div class="card"><h2>Listen and Repeat</h2>
        <button id="play">▶ Play sentence</button><p class="muted" id="status">Listen once, then repeat it exactly.</p>
        <div id="area"></div></div>`;
    backBtn('', 'speaking');
    $('#play').onclick = async () => {
      $('#play').disabled = true;
      try { await speakLines([{ s: 'N', t: sentence }]); } catch (e) { if (e.message === 'stopped') return; }
      let stop;
      try { stop = await startRecording(); } catch (e) { $('#status').textContent = '⚠️ ' + e.message + '. Say it aloud, then continue.'; }
      $('#status').textContent = stop ? '🔴 Recording… repeat the sentence now.' : $('#status').textContent;
      $('#area').innerHTML = `<button id="stopRec">${stop ? '■ Stop' : 'Continue'}</button>`;
      $('#stopRec').onclick = async () => {
        const blob = stop ? await stop() : null;
        if (blob) await DB.put('recordings', { id: uid(), setId: set.id, title: set.title, prompt: sentence, blob, date: today(), created: Date.now() });
        $('#status').textContent = 'Compare with the original and rate yourself.';
        $('#area').innerHTML = `<p><b>${esc(sentence)}</b></p>${blob ? audioEl(blob) : ''}
          <button class="secondary" id="again">🔊 Hear original again</button>
          <div class="rate3"><button data-sc="1">Exact</button><button data-sc="0.5">Minor errors</button><button data-sc="0">Many errors</button></div>`;
        $('#again').onclick = () => { speechSynthesis.cancel(); speakLines([{ s: 'N', t: sentence }]).catch(() => {}); };
        view.querySelectorAll('[data-sc]').forEach(b => b.onclick = async () => {
          await logAttempts([{ section: 'speaking', task: 'listen-repeat', setId: set.id, itemId: `${set.id}-${i}`, qType: 'listen-repeat', score: +b.dataset.sc, correct: +b.dataset.sc === 1 }]);
          i++; step();
        });
      };
    };
  };
  step();
}

function interview(set) {
  let i = 0; const secs = set.seconds || 45;
  const step = () => {
    if (i >= set.prompts.length) { view.innerHTML = `<div class="card flash"><div class="word">✅ Interview complete</div><p class="muted">Replay your answers under My recordings.</p><button id="back">← Speaking</button></div>`; backBtn('', 'speaking'); return; }
    const prompt = set.prompts[i];
    view.innerHTML = `
      <div class="row toolbar"><button class="secondary" id="back">← Speaking</button><span class="timer" id="timer">${fmtTime(secs)}</span><span class="muted" style="text-align:right">${i + 1} / ${set.prompts.length}</span></div>
      <div class="card"><h2>Interview question</h2><p class="muted" id="status">Press play to hear the question. Recording starts when it ends.</p>
        <button id="play">▶ Play question</button><div id="area"></div></div>`;
    backBtn('', 'speaking');
    $('#play').onclick = async () => {
      $('#play').disabled = true;
      try { await speakLines([{ s: 'P', t: prompt }]); } catch (e) { if (e.message === 'stopped') return; }
      let stop = null;
      try { stop = await startRecording(); $('#status').textContent = '🔴 Recording your answer…'; } catch (e) { $('#status').textContent = '⚠️ ' + e.message + '. Answer aloud anyway.'; }
      const finish = async () => {
        stopAll();
        const blob = stop ? await stop() : null;
        if (blob) await DB.put('recordings', { id: uid(), setId: set.id, title: set.title, prompt, blob, date: today(), created: Date.now() });
        $('#status').textContent = 'How did that go?';
        $('#area').innerHTML = `<p><b>${esc(prompt)}</b></p>${blob ? audioEl(blob) : ''}
          <p class="muted">Self-check: answered the question · gave a reason + example · spoke the full time without long pauses.</p>
          <div class="rate3"><button data-sc="1">All 3</button><button data-sc="0.5">1–2</button><button data-sc="0">None</button></div>`;
        view.querySelectorAll('[data-sc]').forEach(b => b.onclick = async () => {
          await logAttempts([{ section: 'speaking', task: 'interview', setId: set.id, itemId: `${set.id}-${i}`, qType: 'interview', score: +b.dataset.sc, correct: +b.dataset.sc === 1 }]);
          i++; step();
        });
      };
      $('#area').innerHTML = `<button id="done">■ Finish answer</button>`;
      $('#done').onclick = finish;
      countdown(secs, $('#timer'), finish);
    };
  };
  step();
}

/* ---------- Progress & band estimate ---------- */
async function sectionBands() {
  const out = {};
  for (const sec of SECTIONS) {
    let acc = G.recentAccuracy(await attemptsBy(sec));
    if (sec === 'writing') {
      // Blend Build a Sentence accuracy with Claude-graded essay scores (parsed "x/6").
      const graded = (await DB.all('drafts')).filter(d => d.status === 'graded').map(d => parseFloat(String(d.score).split('/')[0])).filter(n => n >= 0 && n <= 6);
      if (graded.length) {
        const essayAcc = graded.slice(-5).reduce((s, n) => s + n, 0) / Math.min(5, graded.length) / 6;
        acc = acc == null ? essayAcc : (acc + essayAcc) / 2;
      }
    }
    out[sec] = G.bandFromAccuracy(acc);
  }
  return out;
}

async function progress() {
  const attempts = await DB.all('attempts');
  const srs = await DB.all('srs');
  const drafts = await DB.all('drafts');
  const bands = await sectionBands();
  const bandVals = SECTIONS.map(s => bands[s]).filter(v => v != null);
  const overall = bandVals.length === 4 ? Math.round(bandVals.reduce((a, b) => a + b, 0) / 4 * 2) / 2 : null;

  const byType = {};
  attempts.forEach(a => { const t = a.qType || 'other'; (byType[t] ||= { n: 0, s: 0 }); byType[t].n++; byType[t].s += a.score ?? (a.correct ? 1 : 0); });
  const typeRows = Object.entries(byType).sort((a, b) => a[1].s / a[1].n - b[1].s / b[1].n).map(([t, v]) => {
    const pct = Math.round(100 * v.s / v.n);
    return `<div style="margin:8px 0"><div class="row"><span>${esc(t)}</span><span class="muted" style="text-align:right">${pct}% (${v.n})</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }).join('');

  const days = [...Array(30)].map((_, i) => addDays(today(), i - 29));
  const counts = days.map(d => attempts.filter(a => a.date === d).length + srs.filter(c => c.lastReview === d).length + drafts.filter(x => x.date === d).length);
  const max = Math.max(1, ...counts);
  const bars = counts.map((c, i) => `<rect x="${i * 10 + 1}" y="${150 - (c / max) * 140}" width="8" height="${(c / max) * 140}" rx="2" fill="var(--brand-2)"><title>${days[i]}: ${c}</title></rect>`).join('');

  view.innerHTML = `
    <div class="card"><h2>Estimated band (1–6)</h2>
      <div class="rings">${SECTIONS.map(sec => `<div data-sec="${sec}"><div class="ring" style="--v:${bands[sec] ? Math.round(bands[sec] / 6 * 100) : 0}"><b>${bands[sec] ?? '—'}</b></div>${sec}</div>`).join('')}</div>
      <p class="muted">Overall: <b>${overall ?? '— (practice all 4 sections)'}</b>. Practice estimate from your latest 60 items per section; not an ETS score. Check with an official practice test.</p></div>
    <div class="grid">
      <div class="card stat"><b>${srs.length}</b><span class="muted">words started</span></div>
      <div class="card stat"><b>${srs.filter(c => c.interval >= 21).length}</b><span class="muted">words mastered</span></div>
    </div>
    <div class="card"><h2>Last 30 days</h2><svg class="chart" viewBox="0 0 300 152" preserveAspectRatio="none">${bars}</svg><p class="muted">Items practiced per day.</p></div>
    <div class="card"><h2>By task type</h2><p class="muted">Weakest first: focus here.</p>${typeRows || '<p class="muted">No attempts yet.</p>'}</div>`;
}

/* ---------- Settings ---------- */
async function settings() {
  const s = await getSettings();
  const ungraded = (await DB.all('drafts')).filter(d => d.status === 'ungraded');
  view.innerHTML = `
    <div class="card"><h2>Goals</h2>
      <label>Test date</label><input type="date" id="testDate" value="${esc(s.testDate)}">
      <label>New words per day</label><input type="number" id="dailyNew" min="0" max="100" value="${s.dailyNew}">
      <label>Target score</label><input id="targetScore" value="${esc(s.targetScore)}">
      <label>Listening speed (${s.ttsRate})</label><input type="range" id="ttsRate" min="0.7" max="1.2" step="0.05" value="${s.ttsRate}">
      <div class="row" style="margin-top:12px"><button id="saveS">Save</button><button class="secondary" id="testVoice">🔊 Test voice</button></div></div>

    <div class="card"><h2>Claude grading (when online)</h2>
      <p class="muted">${ungraded.length} ungraded essay(s). 1) Copy and paste into your TOEFL Project in Claude. 2) Paste Claude's JSON reply below.</p>
      <div class="row"><button id="copyGrade" ${ungraded.length ? '' : 'disabled'}>Copy essays for Claude</button></div>
      <label>Paste Claude's grading JSON</label><textarea id="gradeIn" style="min-height:120px"></textarea>
      <div class="row" style="margin-top:8px"><button id="applyGrade">Import grades</button></div></div>

    <div class="card"><h2>Content packs</h2>
      <p class="muted">Import a JSON pack from Claude: <code>{"kind":"vocab|reading|cwords|build|writing|listening|speaking","items":[...]}</code></p>
      <input type="file" id="packFile" accept="application/json,.json"></div>

    <div class="card"><h2>Backup</h2>
      <p class="muted">Progress lives only on this phone. Export weekly. (Audio recordings are not included.)</p>
      <div class="row"><button id="exportAll">Export backup</button><button class="secondary" id="importBtn">Restore backup</button></div>
      <input type="file" id="importFile" accept="application/json,.json" class="hidden"></div>

    <div class="card"><h2>Danger zone</h2><div class="row"><button class="danger" id="delRecs">Delete recordings</button><button class="danger" id="reset">Reset all progress</button></div></div>
    <p class="muted" id="msg"></p>`;

  const msg = t => { $('#msg').textContent = t; $('#msg').scrollIntoView({ behavior: 'smooth' }); };
  const collect = () => ({ testDate: $('#testDate').value, dailyNew: Math.max(0, +$('#dailyNew').value || 0), targetScore: $('#targetScore').value, ttsRate: +$('#ttsRate').value });

  $('#saveS').onclick = async () => { await saveSettings(collect()); msg('Saved.'); };
  $('#testVoice').onclick = async () => { await saveSettings(collect()); speechSynthesis.cancel(); speakLines([{ s: 'P', t: 'Today we will discuss how birds navigate during migration.' }]).catch(e => msg(e.message)); };

  $('#copyGrade').onclick = async () => {
    const payload = ungraded.map(d => ({ id: d.id, task: d.type, prompt: d.prompt, response: d.text, wordCount: d.wordCount, minutesUsed: d.minutesUsed }));
    const text = `Grade these TOEFL iBT writing responses (format from January 2026) against the official ETS scoring guide for each task type (Write an Email / Academic Discussion), on the 1–6 band scale. For each: band score, top 3 errors with corrections, one improved rewrite of the weakest paragraph.
Reply ONLY with JSON in this shape: {"grades":[{"id":"...","score":"4.5/6","feedback":"..."}]}

${JSON.stringify(payload, null, 2)}`;
    try { await navigator.clipboard.writeText(text); msg('Copied. Paste it into Claude.'); }
    catch { $('#gradeIn').value = text; msg('Clipboard blocked: text placed in the box above. Copy it manually.'); }
  };

  $('#applyGrade').onclick = async () => {
    try {
      const raw = $('#gradeIn').value.replace(/^```(json)?|```$/gm, '').trim();
      const { grades } = JSON.parse(raw);
      let n = 0;
      for (const g of grades) { const d = await DB.get('drafts', g.id); if (d) { await DB.put('drafts', { ...d, status: 'graded', score: String(g.score), feedback: g.feedback }); n++; } }
      msg(`Imported ${n} grade(s).`); setTimeout(() => go('settings'), 800);
    } catch (e) { msg('Could not read JSON: ' + e.message); }
  };

  $('#packFile').onchange = async e => {
    try {
      const pack = JSON.parse(await e.target.files[0].text());
      if (!content[pack.kind] || !Array.isArray(pack.items)) throw new Error('need {kind, items}');
      const existing = (await DB.get('content', pack.kind))?.items || [];
      const map = new Map(existing.map(i => [i.id, i])); pack.items.forEach(i => map.set(i.id, i));
      await DB.put('content', { kind: pack.kind, items: [...map.values()] });
      await loadContent();
      msg(`Imported ${pack.items.length} ${pack.kind} item(s). Total ${content[pack.kind].length}.`);
    } catch (err) { msg('Import failed: ' + err.message); }
  };

  $('#exportAll').onclick = async () => {
    const dump = { app: 'toefl-prep', version: 2, exported: new Date().toISOString() };
    for (const st of DB.stores) if (st !== 'recordings') dump[st] = await DB.all(st);
    const blob = new Blob([JSON.stringify(dump)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `toefl-backup-${today()}.json` });
    a.click(); URL.revokeObjectURL(a.href); msg('Backup downloaded.');
  };
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = async e => {
    try {
      const dump = JSON.parse(await e.target.files[0].text());
      if (dump.app !== 'toefl-prep') throw new Error('not a TOEFL Prep backup');
      for (const st of DB.stores) if (st !== 'recordings' && Array.isArray(dump[st])) { await DB.clear(st); await DB.putMany(st, dump[st]); }
      await loadContent(); msg('Backup restored.');
    } catch (err) { msg('Restore failed: ' + err.message); }
  };

  const armedBtn = (sel, label, fn) => { let armed = false; $(sel).onclick = async () => { if (!armed) { armed = true; $(sel).textContent = 'Tap again to confirm'; return; } await fn(); armed = false; $(sel).textContent = label; }; };
  armedBtn('#delRecs', 'Delete recordings', async () => { await DB.clear('recordings'); msg('Recordings deleted.'); });
  armedBtn('#reset', 'Reset all progress', async () => { for (const st of ['srs', 'attempts', 'drafts', 'recordings']) await DB.clear(st); msg('Progress reset.'); });
}

/* ---------- Boot ---------- */
const updateOnline = () => $('#offlineBadge').classList.toggle('hidden', navigator.onLine);
addEventListener('online', updateOnline); addEventListener('offline', updateOnline);
(async () => {
  updateOnline();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW failed', e));
  DB.persist();
  applyTheme(document.documentElement.dataset.themeMode || 'auto');
  await loadContent();
  render();
})();
