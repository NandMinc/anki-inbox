# Anki Inbox: design

## Goal
Matt sees a word anywhere (X, YouTube or an EPUB on iPhone; a visual novel on PC), captures it in about two taps,
approves the day's words in one sitting, and the usual Yomitan-style cards appear in Anki.

## Flow
```
sources ──Capture──> site: INCOMING ──approve──> OUTGOING ──PC agent──> Yomitan API ──> AnkiConnect ──> ADDED
```
The site must work while the PC is off. The PC agent polls the site, so nothing connects in to the PC.

## Adding a source
A source only has to produce a `Capture` (`packages/core/src/capture.ts`) and post it to the site's intake.
| Source | Idea | State |
| --- | --- | --- |
| iPhone text | Shortcut from share sheet or Back Tap | step 3 |
| iPhone screenshot | Shortcut extracts the text; tap the words on the site | step 3 |
| PC clipboard | Watcher; also works with Textractor as it is today | later |
| Visual novels | Own page showing hooked lines, with lookup and one-key capture | later |

For visual novels, the display and capture page is ordinary work. Hooking text out of game engines is the hard part, so
plan on driving an existing hook engine (check its licence) with OCR as a fallback, rather than writing one.

## Decisions
- 2026-12-22: Cards come from Yomitan's local API, including deck, note type and fields. Why: identical to existing cards, no second config.
- 2026-12-22: Match entries by spelling + reading. Why: the site can offer choices from JMdict while Yomitan is offline.
- 2026-12-22: Site with its own database, not a GitHub repo as the queue. Why: no GitHub token on the phone or in the browser.
- 2026-12-22: Sentence is the captured one, else the first Jitendex example in the glossary, else empty. It also fills `{clipboard-text}`, which Matt's template uses for its Sentence field.
- 2026-12-22: Hide readings that are name-only (JMnedict), negative-score, or without frequency data when better ones exist; they can still be chosen explicitly. Why: 図書館 and 猫 should not need review.
- 2026-12-22: TypeScript npm workspaces. Why: site and PC agent share `core`.
- 2026-12-22: Notes get the tag `anki-inbox`. Why: easy to find or undo.

## Open questions
- Hosting: Cloudflare (Workers + D1) is the plan; needs Matt's account.
