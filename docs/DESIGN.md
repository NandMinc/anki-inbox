# Anki Inbox: design

## Goal
Matt sees a word anywhere (X, YouTube or an EPUB on iPhone; a visual novel on PC), captures it in about two taps,
approves the day's words in one sitting, and the usual Yomitan-style cards appear in Anki.

## Flow
```
sources ──Capture──> site: INCOMING ──approve──> OUTGOING ──PC agent──> Yomitan API ──> AnkiConnect ──> ADDED
                       │ backlog: look up (JMdict), then find pictures
```
Matt reviews once a day, often on his phone with the PC off, so everything up to approving happens on the site. Its backlog
(`apps/site/src/backlog.ts`) takes one word at a time, slowly; what's left is in the database, so a restart loses nothing.
The PC agent polls the site, so nothing connects in to the PC. It turns approved words into cards with the user's own
Yomitan, and looks up the words JMdict doesn't have (names, slang).

## Adding a source
A source only has to produce a `Capture` (`packages/core/src/capture.ts`) and post it to the site's intake.
| Source | Idea | State |
| --- | --- | --- |
| iPhone text | Shortcut from share sheet or Back Tap | works |
| iPhone screenshot | Shortcut extracts the text; tap the words on the site | step 3 |
| PC clipboard | Watcher; also works with Textractor as it is today | later |
| Visual novels | Own page showing hooked lines, with lookup and one-key capture | later |

For visual novels, the display and capture page is ordinary work. Hooking text out of game engines is the hard part, so
plan on driving an existing hook engine (check its licence) with OCR as a fallback, rather than writing one.

## Decisions
- 2026-12-22: Self-hosted Node + SQLite instead of Cloudflare. Why: it will run on a friend's server; one process, one file.
- 2026-12-22: Google sign-in limited to `ALLOWED_EMAILS`, checked on every request. Why: friends will use it, strangers shouldn't.
- 2026-12-22: Per-device keys: phone keys can only add words, PC keys can also read and complete them. Why: a lost phone key exposes nothing.
- 2026-12-22: Cards come from Yomitan's local API, including deck, note type and fields. Why: identical to existing cards, no second config.
- 2026-12-22: Match entries by spelling + reading. Why: stable across lookups, unlike a position in the results.
- 2026-12-22: Site with its own database, not a GitHub repo as the queue. Why: no GitHub token on the phone or in the browser.
- 2026-12-22: Sentence is the captured one, else the first Jitendex example in the glossary, else empty. It also fills `{clipboard-text}`, which Matt's template uses for its Sentence field.
- 2026-12-22: Hide readings that are name-only (JMnedict), negative-score, or without frequency data when better ones exist; they can still be chosen explicitly. Why: 図書館 and 猫 should not need review.
- 2026-12-22: TypeScript npm workspaces. Why: site and PC agent share `core`.
- 2026-12-22: Notes get the tag `anki-inbox`. Why: easy to find or undo.

- 2026-12-22: Lookups carry a plain-text preview of each reading's card, and approving needs a lookup. Why: Matt wants to see the card before it's queued; unlooked-up words only bounced back. Text, not the card's HTML, so no dictionary markup runs on the site.
- 2026-12-23: One picture per word, filling `{clipboard-image}` and `{screenshot}`. The page shrinks it to a 1280 px JPEG, which also drops location data. The site deletes it once the card is in Anki. Why: small database, nothing kept that Anki already has.
- 2026-12-24: The site looks words up itself, in JMdict (replaces "only through the user's Yomitan"). Why: Matt reviews with the PC off. Jitendex is made from JMdict, so spelling + reading still match: on 394 random common words, 93% gave the same choices as Matt's Yomitan. The rest mostly differ in rare readings. If Yomitan lacks the chosen one, the word comes back to Incoming. The final card is still Yomitan's.
- 2026-12-24: Pictures: Irasutoya first, then Google (SerpApi). Why: it draws abstract words too and needs no key; photo searches gave odd results for verbs. A title that only contains the word inside a longer one (約束手形 for 約束) is offered, never preselected.
- 2026-12-24: The first clearly fitting picture is preselected, with up to 3 others beside it. Not when a word has several readings; several spellings get no search at all, since the picture could show the wrong word.
- 2026-12-24: A card format without room for a picture leaves out one the site chose, but still sends the word back for one the user chose.
