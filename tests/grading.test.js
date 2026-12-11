// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../grading.js');
const fs = require('node:fs');
const path = require('node:path');

test('parseCompleteWords splits text and blanks', () => {
  const { parts, blanks } = G.parseCompleteWords('The {sci|entific} method {re|lies} on data.');
  assert.equal(blanks.length, 2);
  assert.deepEqual(blanks.map(b => b.missing), ['entific', 'lies']);
  assert.equal(parts[0].v, 'The ');
  assert.equal(parts.at(-1).v, ' on data.');
});

test('gradeCompleteWords: case-insensitive, trimmed, blanks wrong', () => {
  const { blanks } = G.parseCompleteWords('{sci|entific} {re|lies} {da|ta}');
  const r = G.gradeCompleteWords(blanks, [' ENTIFIC ', 'lie', '']);
  assert.deepEqual(r.results, [true, false, false]);
  assert.equal(r.correct, 1); assert.equal(r.total, 3);
});

test('gradeBuild accepts right order, rejects wrong order and distractors', () => {
  const ans = 'Could you tell me where the library is?';
  assert.equal(G.gradeBuild(ans, 'could you tell me where the library is'.split(' ')), true);
  assert.equal(G.gradeBuild(ans, 'could you tell me where is the library'.split(' ')), false);
  assert.equal(G.gradeBuild(ans, 'could you tell me where the library does is'.split(' ')), false);
});

test('buildChips removes given words and adds distractors', () => {
  const chips = G.buildChips({ answer: 'Where did you park the car?', given: ['Where'], distractors: ['does'] }, () => 0.5);
  assert.equal(chips.length, 6);
  assert.ok(chips.includes('does'));
  assert.ok(!chips.includes('Where'));
});

test('bandFromAccuracy boundaries', () => {
  assert.equal(G.bandFromAccuracy(1), 6);
  assert.equal(G.bandFromAccuracy(0.95), 6);
  assert.equal(G.bandFromAccuracy(0.949), 5.5);
  assert.equal(G.bandFromAccuracy(0.7), 4);
  assert.equal(G.bandFromAccuracy(0), 1);
  assert.equal(G.bandFromAccuracy(null), null);
});

test('recentAccuracy uses score when present, else correct flag', () => {
  assert.equal(G.recentAccuracy([]), null);
  assert.equal(G.recentAccuracy([{ correct: true }, { correct: false }, { score: 0.5 }, { score: 1 }]), 0.625);
  assert.equal(G.recentAccuracy([{ correct: false }, { correct: true }], 1), 1);
});

// Content contract: every bundled item is well-formed, so the app never crashes on bad data.
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'content', f), 'utf8'));
const mcqOk = q => q.id && q.stem && Array.isArray(q.options) && q.options.length >= 3 && Number.isInteger(q.answer) && q.answer < q.options.length;

test('content: ids unique across all packs', () => {
  const ids = [];
  for (const f of ['vocab.json', 'reading.json', 'writing.json', 'cwords.json', 'build.json', 'listening.json', 'speaking.json']) {
    for (const it of load(f)) { ids.push(it.id); (it.questions || []).forEach(q => ids.push(q.id)); }
  }
  assert.equal(new Set(ids).size, ids.length);
});

test('content: reading + listening MCQs valid', () => {
  for (const s of [...load('reading.json'), ...load('listening.json')]) {
    assert.ok(s.questions.length > 0, s.id);
    s.questions.forEach(q => assert.ok(mcqOk(q), q.id));
  }
  assert.ok(load('reading.json').every(r => ['academic', 'daily'].includes(r.task)));
  const types = new Set(load('listening.json').map(l => l.type));
  for (const t of ['choose-response', 'conversation', 'announcement', 'academic-talk']) assert.ok(types.has(t), t);
});

test('content: complete-the-words sets have blanks', () => {
  for (const s of load('cwords.json')) assert.ok(G.parseCompleteWords(s.text).blanks.length >= 5, s.id);
});

test('content: build items solvable from their chips', () => {
  for (const set of load('build.json')) for (const it of set.items) {
    const chips = G.buildChips(it, () => 0.3);
    const words = it.answer.replace(/[.?!]+$/, '').split(/\s+/);
    const given = (it.given || []).map(w => w.toLowerCase());
    const needed = words.filter(w => !given.includes(w.toLowerCase()));
    assert.ok(needed.every(w => chips.includes(w)), it.id);
  }
});

test('content: speaking sets', () => {
  const sp = load('speaking.json');
  assert.ok(sp.some(s => s.type === 'repeat' && s.sentences.length >= 5));
  assert.ok(sp.some(s => s.type === 'interview' && s.prompts.length >= 3));
});
