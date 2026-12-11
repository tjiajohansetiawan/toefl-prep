// Pure grading helpers. No DOM; runs in the browser (window.Grading) and in Node tests.
(function (root) {
  'use strict';

  // Normalise for lenient comparison: case, curly quotes, surrounding punctuation, spaces.
  const norm = s => String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();

  /* Complete the Words.
     Text marks each damaged word as {shown|missing}, e.g. "The {sci|entific} method".
     Returns parts to render and the list of blanks. */
  function parseCompleteWords(text) {
    const parts = [], blanks = [];
    const re = /\{([^|{}]*)\|([^|{}]+)\}/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parts.push({ t: 'text', v: text.slice(last, m.index) });
      const b = { t: 'blank', i: blanks.length, shown: m[1], missing: m[2] };
      parts.push(b); blanks.push(b);
      last = re.lastIndex;
    }
    if (last < text.length) parts.push({ t: 'text', v: text.slice(last) });
    return { parts, blanks };
  }

  // A blank is correct when the typed letters equal the missing part (case-insensitive, trimmed).
  function gradeCompleteWords(blanks, typed) {
    const results = blanks.map((b, i) => (typed[i] || '').trim().toLowerCase() === b.missing.toLowerCase());
    return { results, correct: results.filter(Boolean).length, total: blanks.length };
  }

  /* Build a Sentence. Correct when the chosen word order matches the answer
     (ignoring case and end punctuation). Distractor words must not be used. */
  function gradeBuild(answer, chosenWords) {
    return norm(chosenWords.join(' ')) === norm(answer);
  }

  // Word chips for a Build a Sentence item: answer words (minus words already given) + distractors, shuffled.
  function buildChips(item, rand = Math.random) {
    const words = item.answer.replace(/[.?!]+$/, '').split(/\s+/);
    const given = new Set((item.given || []).map(w => w.toLowerCase()));
    const chips = words.filter(w => !given.has(w.toLowerCase())).concat(item.distractors || []);
    for (let i = chips.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [chips[i], chips[j]] = [chips[j], chips[i]]; }
    return chips;
  }

  /* Estimated band (1–6, half steps) from accuracy 0..1.
     ASSUMED mapping: ETS publishes no percent-to-band table for practice items.
     Replace when official practice-test conversions are available. */
  const BAND_CUTS = [[0.95, 6], [0.9, 5.5], [0.84, 5], [0.77, 4.5], [0.7, 4], [0.6, 3.5], [0.5, 3], [0.4, 2.5], [0.3, 2], [0.2, 1.5]];
  function bandFromAccuracy(acc) {
    if (acc == null || isNaN(acc)) return null;
    for (const [cut, band] of BAND_CUTS) if (acc >= cut) return band;
    return 1;
  }

  // Accuracy over the most recent `n` attempts of a section (attempts sorted by time ascending).
  function recentAccuracy(attempts, n = 60) {
    const last = attempts.slice(-n);
    if (!last.length) return null;
    return last.reduce((s, a) => s + (a.score ?? (a.correct ? 1 : 0)), 0) / last.length;
  }

  const api = { norm, parseCompleteWords, gradeCompleteWords, gradeBuild, buildChips, bandFromAccuracy, recentAccuracy, BAND_CUTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Grading = api;
})(typeof window !== 'undefined' ? window : globalThis);
