# TOEFL Prep (offline PWA)

Personal TOEFL study app. Works fully offline after first load. Install on Android via Chrome → ⋮ → **Install app**.

## Features (v1)
- **Vocab**: SM-2 spaced repetition flashcards
- **Reading**: timed passages, auto-graded, explanations, accuracy by question type
- **Writing**: timed tasks (Academic Discussion, Email), autosave, word count
- **Progress**: streak, 30-day activity, weakest question types
- **Claude grading loop**: copy ungraded drafts → paste into Claude → paste JSON grades back
- **Backup**: export/restore all data as JSON (do this weekly)

## Adding content
Import a pack in Settings: `{"kind": "vocab" | "reading" | "writing", "items": [...]}`.
Item schemas match `content/*.json`. Imported items with an existing `id` overwrite it.

## Updating the app
After changing any file, bump `VERSION` in `sw.js`, so phones fetch the new version.

## Files
`index.html`, `app.css`, `app.js` (UI + logic), `db.js` (IndexedDB), `sw.js` (offline cache), `manifest.json`, `content/`, `icons/`.
