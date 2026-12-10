// TOEFL Prep — offline PWA. Vanilla JS, no build step.
'use strict';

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

const DEFAULT_SETTINGS = { dailyNew: 20, testDate: '', targetScore: 'Highest (band 6 / ~120)' };
let timerHandle = null;
const stopTimer = () => { if (timerHandle) clearInterval(timerHandle); timerHandle = null; };

/* ---------- Settings ---------- */
async function getSettings() {
  const row = await DB.get('settings', 'main');
  return { ...DEFAULT_SETTINGS, ...(row ? row.value : {}) };
}
const saveSettings = v => DB.put('settings', { key: 'main', value: v });

/* ---------- Content: bundled packs + imported packs, merged by id ---------- */
const content = { vocab: [], reading: [], writing: [] };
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

/* ---------- SM-2 spaced repetition ---------- */
// q: 1 Again, 3 Hard, 4 Good, 5 Easy
function sm2(card, q) {
  let { ease = 2.5, interval = 0, reps = 0 } = card;
  if (q < 3) { reps = 0; interval = 0; }            // relearn today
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
  const newLeft = Math.max(0, settings.dailyNew - introducedToday);
  const fresh = content.vocab.filter(w => !srs.has(w.id)).slice(0, newLeft);
  return { queue: [...due, ...fresh], srs, dueCount: due.length, newCount: fresh.length };
}

/* ---------- Streak ---------- */
async function activityDays() {
  const days = new Set();
  (await DB.all('attempts')).forEach(a => days.add(a.date));
  (await DB.all('srs')).forEach(c => c.lastReview && days.add(c.lastReview));
  (await DB.all('drafts')).forEach(d => days.add(d.date));
  return days;
}
async function streak() {
  const days = await activityDays();
  let n = 0, d = today();
  if (!days.has(d)) d = addDays(d, -1);              // today not done yet still keeps streak
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- Router ---------- */
const routes = { home, vocab, reading, writing, progress, settings };
const titles = { home: 'TOEFL Prep', vocab: 'Vocabulary', reading: 'Reading', writing: 'Writing', progress: 'Progress', settings: 'Settings' };
function go(route, ...args) {
  stopTimer();
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.route === route));
  $('#screenTitle').textContent = titles[route];
  window.scrollTo(0, 0);
  routes[route](...args);
}
document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => go(b.dataset.route)));

/* ---------- Home ---------- */
async function home() {
  const s = await getSettings();
  const { dueCount, newCount } = await buildVocabQueue();
  const st = await streak();
  const attempts = await DB.all('attempts');
  const doneReading = new Set(attempts.map(a => a.itemId.split('q')[0]));
  const nextReading = content.reading.find(r => !doneReading.has(r.id));
  const daysLeft = s.testDate ? Math.ceil((new Date(s.testDate) - new Date(today())) / DAY) : null;
  const ungraded = (await DB.all('drafts')).filter(d => d.status === 'ungraded').length;

  view.innerHTML = `
    <div class="grid">
      <div class="card stat"><b>${st}</b><span class="muted">day streak</span></div>
      <div class="card stat"><b>${daysLeft ?? '—'}</b><span class="muted">${daysLeft === null ? 'set test date' : 'days to test'}</span></div>
    </div>
    <div class="card">
      <h2>Today</h2>
      <div class="list-item" data-go="vocab"><span>🃏 Vocab: ${dueCount} due + ${newCount} new</span><span class="pill ${dueCount + newCount ? '' : 'ok'}">${dueCount + newCount ? 'Start' : 'Done'}</span></div>
      <div class="list-item" data-go="reading"><span>📖 Reading: ${nextReading ? esc(nextReading.title) : 'all sets done'}</span><span class="pill">Go</span></div>
      <div class="list-item" data-go="writing"><span>✍️ Writing: one timed task</span><span class="pill">Go</span></div>
      ${ungraded ? `<div class="list-item" data-go="settings"><span>📤 ${ungraded} draft(s) waiting for Claude grading</span><span class="pill">Export</span></div>` : ''}
    </div>
    <p class="muted">Target: ${esc(s.targetScore)}. Content: ${content.vocab.length} words · ${content.reading.length} reading sets · ${content.writing.length} prompts.</p>`;
  view.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', () => go(el.dataset.go)));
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
        <div class="word">${esc(w.word)}</div>
        <div class="pos">${esc(w.pos)}</div>
        ${flipped ? `<p><b>${esc(w.definition)}</b></p><p class="muted">“${esc(w.example)}”</p>
          ${w.synonyms ? `<p class="muted">Synonyms: ${esc(w.synonyms.join(', '))}</p>` : ''}` : `<p class="muted">Tap to reveal</p>`}
      </div>
      ${flipped ? `<div class="rate">
        <button data-q="1">Again</button><button data-q="3">Hard</button><button data-q="4">Good</button><button data-q="5">Easy</button>
      </div>` : ''}`;
    $('#flash').addEventListener('click', () => !flipped && show(true));
    view.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', async () => {
      const q = +b.dataset.q;
      const prev = srs.get(w.id) || { wordId: w.id, introduced: today() };
      const next = sm2(prev, q);
      await DB.put('srs', next);
      srs.set(w.id, next);
      if (q < 3) queue.push(w);                       // see it again this session
      i++; show();
    }));
  };
  show();
}

/* ---------- Reading ---------- */
async function reading(setId) {
  const attempts = await DB.all('attempts');
  if (!setId) {
    const score = id => {
      const a = attempts.filter(x => x.itemId.startsWith(id + 'q'));
      return a.length ? Math.round(100 * a.filter(x => x.correct).length / a.length) + '%' : 'new';
    };
    view.innerHTML = `<div class="card"><h2>Reading sets</h2>${content.reading.map(r => `
      <div class="list-item" data-id="${r.id}"><span>${esc(r.title)}<br><span class="muted">Level ${r.level} · ${r.questions.length} questions · ~${r.minutes || 10} min</span></span>
      <span class="pill ${score(r.id) === 'new' ? '' : 'ok'}">${score(r.id)}</span></div>`).join('')}</div>`;
    view.querySelectorAll('[data-id]').forEach(el => el.addEventListener('click', () => go('reading', el.dataset.id)));
    return;
  }
  const set = content.reading.find(r => r.id === setId);
  const answers = {};
  let left = (set.minutes || 10) * 60;
  const started = Date.now();
  view.innerHTML = `
    <div class="row"><button class="secondary" id="back">← Sets</button><span class="timer" id="timer">${fmtTime(left)}</span></div>
    <div class="card"><h2>${esc(set.title)}</h2><div class="passage">${esc(set.passage)}</div></div>
    <div class="card">${set.questions.map((q, qi) => `
      <div class="q" data-q="${q.id}"><b>${qi + 1}. ${esc(q.stem)}</b> <span class="pill">${esc(q.type)}</span>
        ${q.options.map((o, oi) => `<button class="opt" data-oi="${oi}">${'ABCD'[oi]}. ${esc(o)}</button>`).join('')}
        <div class="explain hidden">${esc(q.explanation)}</div></div>`).join('')}
      <button id="submit">Submit answers</button></div>`;
  $('#back').onclick = () => go('reading');
  timerHandle = setInterval(() => { left--; $('#timer').textContent = left >= 0 ? fmtTime(left) : '+' + fmtTime(-left); }, 1000);
  view.querySelectorAll('.q').forEach(qe => qe.querySelectorAll('.opt').forEach(b => b.addEventListener('click', () => {
    if ($('#submit').disabled) return;
    qe.querySelectorAll('.opt').forEach(x => x.classList.remove('sel'));
    b.classList.add('sel'); answers[qe.dataset.q] = +b.dataset.oi;
  })));
  $('#submit').onclick = async () => {
    if (Object.keys(answers).length < set.questions.length && !confirmInline()) return;
    stopTimer();
    const secs = Math.round((Date.now() - started) / 1000 / set.questions.length);
    let correct = 0;
    const rows = set.questions.map(q => {
      const ok = answers[q.id] === q.answer; if (ok) correct++;
      const qe = view.querySelector(`[data-q="${q.id}"]`);
      qe.querySelectorAll('.opt').forEach((b, oi) => {
        if (oi === q.answer) b.classList.add('right'); else if (oi === answers[q.id]) b.classList.add('wrong');
      });
      qe.querySelector('.explain').classList.remove('hidden');
      return { id: uid(), date: today(), section: 'reading', itemId: q.id, qType: q.type, correct: ok, seconds: secs };
    });
    await DB.putMany('attempts', rows);
    const btn = $('#submit'); btn.disabled = true; btn.textContent = `Score: ${correct}/${set.questions.length}`;
    btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  // Unanswered questions count as wrong; require a second tap to confirm.
  let warned = false;
  function confirmInline() {
    if (warned) return true;
    warned = true; $('#submit').textContent = 'Some unanswered. Tap again to submit';
    return false;
  }
}

/* ---------- Writing ---------- */
async function writing(promptId) {
  const drafts = (await DB.all('drafts')).sort((a, b) => b.created - a.created);
  if (!promptId) {
    view.innerHTML = `
      <div class="card"><h2>Start a task</h2>${content.writing.map(p => `
        <div class="list-item" data-id="${p.id}"><span>${esc(p.title)}<br><span class="muted">${esc(p.type)} · ${p.minutes} min · ${p.minWords}+ words</span></span><span class="pill">Start</span></div>`).join('')}</div>
      <div class="card"><h2>My drafts (${drafts.length})</h2>${drafts.length ? drafts.map(d => `
        <div class="list-item" data-draft="${d.id}"><span>${esc(d.title)}<br><span class="muted">${d.date} · ${d.wordCount} words</span></span>
        <span class="pill ${d.status === 'graded' ? 'ok' : ''}">${d.status === 'graded' ? 'Score ' + esc(d.score) : 'ungraded'}</span></div>`).join('') : '<p class="muted">No drafts yet.</p>'}</div>`;
    view.querySelectorAll('[data-id]').forEach(el => el.addEventListener('click', () => go('writing', el.dataset.id)));
    view.querySelectorAll('[data-draft]').forEach(el => el.addEventListener('click', () => showDraft(drafts.find(d => d.id === el.dataset.draft))));
    return;
  }
  const p = content.writing.find(x => x.id === promptId);
  let left = p.minutes * 60;
  const draftId = uid();
  view.innerHTML = `
    <div class="row"><button class="secondary" id="back">← Back</button><span class="timer" id="timer">${fmtTime(left)}</span><span class="muted" id="wc">0 words</span></div>
    <div class="card"><h2>${esc(p.title)}</h2><p style="white-space:pre-line">${esc(p.prompt)}</p></div>
    <textarea id="txt" placeholder="Type your response…" spellcheck="false" autocapitalize="sentences"></textarea>
    <div class="row" style="margin-top:10px"><button id="save">Save draft</button></div>`;
  const txt = $('#txt');
  const save = async (final) => {
    if (!txt.value.trim()) return;
    await DB.put('drafts', { id: draftId, promptId: p.id, title: p.title, type: p.type, prompt: p.prompt,
      text: txt.value, wordCount: words(txt.value), date: today(), created: Date.now(),
      minutesUsed: Math.round((p.minutes * 60 - left) / 60), status: 'ungraded', score: null, feedback: '' });
    if (final) go('writing');
  };
  txt.addEventListener('input', () => { $('#wc').textContent = `${words(txt.value)} words`; });
  $('#back').onclick = async () => { await save(false); go('writing'); };
  $('#save').onclick = () => save(true);
  timerHandle = setInterval(() => {
    left--;
    $('#timer').textContent = left >= 0 ? fmtTime(left) : 'Time!';
    if (left % 30 === 0) save(false);                 // autosave every 30s
    if (left === 0) { $('#timer').style.color = 'var(--bad)'; navigator.vibrate?.(300); }
  }, 1000);
  txt.focus();
}

function showDraft(d) {
  stopTimer();
  view.innerHTML = `
    <button class="secondary" id="back">← Drafts</button>
    <div class="card"><h2>${esc(d.title)}</h2><p class="muted">${d.date} · ${d.wordCount} words · ${d.minutesUsed ?? '?'} min</p>
      <p style="white-space:pre-line">${esc(d.text)}</p></div>
    ${d.status === 'graded' ? `<div class="card"><h2>Feedback · Score ${esc(d.score)}</h2><p style="white-space:pre-line">${esc(d.feedback)}</p></div>` : '<p class="muted">Ungraded. Export it from Settings to get Claude feedback.</p>'}
    <button class="danger" id="del">Delete draft</button>`;
  $('#back').onclick = () => go('writing');
  let armed = false;
  $('#del').onclick = async () => {
    if (!armed) { armed = true; $('#del').textContent = 'Tap again to delete'; return; }
    await DB.del('drafts', d.id); go('writing');
  };
}

/* ---------- Progress ---------- */
async function progress() {
  const attempts = await DB.all('attempts');
  const srs = await DB.all('srs');
  const drafts = await DB.all('drafts');

  // Accuracy by question type
  const byType = {};
  attempts.forEach(a => { (byType[a.qType] ||= { n: 0, ok: 0 }); byType[a.qType].n++; if (a.correct) byType[a.qType].ok++; });
  const typeRows = Object.entries(byType).sort((a, b) => a[1].ok / a[1].n - b[1].ok / b[1].n).map(([t, v]) => {
    const pct = Math.round(100 * v.ok / v.n);
    return `<div style="margin:8px 0"><div class="row"><span>${esc(t)}</span><span class="muted" style="text-align:right">${pct}% (${v.ok}/${v.n})</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }).join('');

  // 30-day activity bars (items practiced per day)
  const days = [...Array(30)].map((_, i) => addDays(today(), i - 29));
  const counts = days.map(d => attempts.filter(a => a.date === d).length + srs.filter(c => c.lastReview === d).length + drafts.filter(x => x.date === d).length);
  const max = Math.max(1, ...counts);
  const bars = counts.map((c, i) => `<rect x="${i * 10 + 1}" y="${150 - (c / max) * 140}" width="8" height="${(c / max) * 140}" rx="2" fill="var(--brand-2)"><title>${days[i]}: ${c}</title></rect>`).join('');

  const mature = srs.filter(c => c.interval >= 21).length;
  const graded = drafts.filter(d => d.status === 'graded');
  const total = attempts.length, ok = attempts.filter(a => a.correct).length;

  view.innerHTML = `
    <div class="grid">
      <div class="card stat"><b>${srs.length}</b><span class="muted">words started</span></div>
      <div class="card stat"><b>${mature}</b><span class="muted">words mastered (21d+)</span></div>
      <div class="card stat"><b>${total ? Math.round(100 * ok / total) + '%' : '—'}</b><span class="muted">reading accuracy</span></div>
      <div class="card stat"><b>${drafts.length}</b><span class="muted">essays (${graded.length} graded)</span></div>
    </div>
    <div class="card"><h2>Last 30 days</h2><svg class="chart" viewBox="0 0 300 152" preserveAspectRatio="none">${bars}</svg>
      <p class="muted">Items practiced per day (cards + questions + drafts).</p></div>
    <div class="card"><h2>Reading by question type</h2><p class="muted">Weakest first: focus here.</p>${typeRows || '<p class="muted">No reading attempts yet.</p>'}</div>
    ${graded.length ? `<div class="card"><h2>Writing scores</h2>${graded.sort((a, b) => a.created - b.created).map(d => `<div class="list-item"><span>${d.date} · ${esc(d.title)}</span><span class="pill ok">${esc(d.score)}</span></div>`).join('')}</div>` : ''}`;
}

/* ---------- Settings: goals, import/export, Claude grading loop ---------- */
async function settings() {
  const s = await getSettings();
  const ungraded = (await DB.all('drafts')).filter(d => d.status === 'ungraded');
  view.innerHTML = `
    <div class="card"><h2>Goals</h2>
      <label>Test date</label><input type="date" id="testDate" value="${esc(s.testDate)}">
      <label>New words per day</label><input type="number" id="dailyNew" min="0" max="100" value="${s.dailyNew}">
      <label>Target score</label><input id="targetScore" value="${esc(s.targetScore)}">
      <div class="row" style="margin-top:12px"><button id="saveS">Save</button></div></div>

    <div class="card"><h2>Claude grading (when online)</h2>
      <p class="muted">${ungraded.length} ungraded draft(s). Step 1: copy and paste into your TOEFL Project in Claude. Step 2: paste Claude's JSON reply below.</p>
      <div class="row"><button id="copyGrade" ${ungraded.length ? '' : 'disabled'}>Copy drafts for Claude</button></div>
      <label>Paste Claude's grading JSON</label><textarea id="gradeIn" style="min-height:120px"></textarea>
      <div class="row" style="margin-top:8px"><button id="applyGrade">Import grades</button></div></div>

    <div class="card"><h2>Content packs</h2>
      <p class="muted">Import a JSON pack from Claude: <code>{"kind":"vocab|reading|writing","items":[...]}</code></p>
      <input type="file" id="packFile" accept="application/json,.json"></div>

    <div class="card"><h2>Backup</h2>
      <p class="muted">Your progress lives only on this device. Export it weekly.</p>
      <div class="row"><button id="exportAll">Export backup</button><button class="secondary" id="importBtn">Restore backup</button></div>
      <input type="file" id="importFile" accept="application/json,.json" class="hidden"></div>

    <div class="card"><h2>Danger zone</h2><button class="danger" id="reset">Reset all progress</button></div>
    <p class="muted" id="msg"></p>`;

  const msg = t => { $('#msg').textContent = t; $('#msg').scrollIntoView({ behavior: 'smooth' }); };

  $('#saveS').onclick = async () => {
    await saveSettings({ testDate: $('#testDate').value, dailyNew: Math.max(0, +$('#dailyNew').value || 0), targetScore: $('#targetScore').value });
    msg('Saved.');
  };

  $('#copyGrade').onclick = async () => {
    const payload = ungraded.map(d => ({ id: d.id, task: d.type, prompt: d.prompt, response: d.text, wordCount: d.wordCount, minutesUsed: d.minutesUsed }));
    const text = `Grade these TOEFL iBT writing responses against the official ETS rubric for each task type (current TOEFL format). For each: band score, top 3 errors with corrections, one improved rewrite of the weakest paragraph.
Reply ONLY with JSON in this shape: {"grades":[{"id":"...","score":"e.g. 4.5/6","feedback":"..."}]}

${JSON.stringify(payload, null, 2)}`;
    try { await navigator.clipboard.writeText(text); msg('Copied. Paste it into Claude.'); }
    catch { $('#gradeIn').value = text; msg('Clipboard blocked: text placed in the box above. Copy it manually.'); }
  };

  $('#applyGrade').onclick = async () => {
    try {
      const raw = $('#gradeIn').value.replace(/^```(json)?|```$/gm, '').trim();
      const { grades } = JSON.parse(raw);
      let n = 0;
      for (const g of grades) {
        const d = await DB.get('drafts', g.id);
        if (d) { await DB.put('drafts', { ...d, status: 'graded', score: String(g.score), feedback: g.feedback }); n++; }
      }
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
    const dump = { app: 'toefl-prep', version: 1, exported: new Date().toISOString() };
    for (const st of DB.stores) dump[st] = await DB.all(st);
    const blob = new Blob([JSON.stringify(dump)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `toefl-backup-${today()}.json` });
    a.click(); URL.revokeObjectURL(a.href); msg('Backup downloaded.');
  };

  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = async e => {
    try {
      const dump = JSON.parse(await e.target.files[0].text());
      if (dump.app !== 'toefl-prep') throw new Error('not a TOEFL Prep backup');
      for (const st of DB.stores) if (Array.isArray(dump[st])) { await DB.clear(st); await DB.putMany(st, dump[st]); }
      await loadContent(); msg('Backup restored.');
    } catch (err) { msg('Restore failed: ' + err.message); }
  };

  let armed = false;
  $('#reset').onclick = async () => {
    if (!armed) { armed = true; $('#reset').textContent = 'Tap again: this erases everything'; return; }
    for (const st of ['srs', 'attempts', 'drafts']) await DB.clear(st);
    msg('Progress reset.'); armed = false; $('#reset').textContent = 'Reset all progress';
  };
}

/* ---------- Boot ---------- */
const updateOnline = () => $('#offlineBadge').classList.toggle('hidden', navigator.onLine);
addEventListener('online', updateOnline); addEventListener('offline', updateOnline);

(async () => {
  updateOnline();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW failed', e));
  DB.persist();
  await loadContent();
  go('home');
})();
