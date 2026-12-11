# TOEFL Prep (offline PWA)

Personal TOEFL study app. Works fully offline after first load. Install on Android via Chrome → ⋮ → **Install app**.

## Features (v2 — TOEFL iBT format from Jan 2026)
- **Vocab**: SM-2 spaced repetition flashcards
- **Reading**: Complete the Words, Read in Daily Life, Academic Passage
- **Listening**: Choose a Response, Conversation, Announcement, Academic Talk (offline TTS, plays once)
- **Speaking**: Listen and Repeat, Interview (mic recording + self-rating)
- **Estimated bands** 1–6 per section (assumed mapping in `grading.js`)
- **Writing**: Build a Sentence (auto-graded), Write an Email, Academic Discussion
- **Progress**: streak, 30-day activity, weakest question types
- **Claude grading loop**: copy ungraded drafts → paste into Claude → paste JSON grades back
- **Backup**: export/restore all data as JSON (do this weekly)

## Adding content
Import a pack in Settings: `{"kind": "vocab|reading|cwords|build|writing|listening|speaking", "items": [...]}`.
Item schemas match `content/*.json`. Imported items with an existing `id` overwrite it.

## Updating the app
After changing any file, bump `VERSION` in `sw.js`, so phones fetch the new version.

## Files
`index.html`, `app.css`, `app.js` (UI + logic), `db.js` (IndexedDB), `sw.js` (offline cache), `manifest.json`, `content/`, `icons/`.

## Tests
`node --test tests/grading.test.js` (grading logic + content contract).
