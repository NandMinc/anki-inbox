# Anki Inbox

Capture Japanese words on any device, approve them on a review site, and get the same Anki cards Yomitan makes.
Solo project (Matt). iPhone capture first; a visual-novel text hooker and other sources come later.
Design: `docs/DESIGN.md` (read before feature work). Status: `docs/PROGRESS.md` (read at session start).

## Commands
| Command | What |
| --- | --- |
| `npm install` | Setup |
| `npm run pc -- doctor` | Check Yomitan API, card format and AnkiConnect |
| `npm run pc -- preview <word>` | Show the card without touching Anki |
| `npm run pc -- add <word>` | Add the card to Anki and sync |
| `npm test` / `npm run typecheck` | Run both before committing |

## Map
- `packages/core/`: pure logic shared by every app (capture shape, reading choice, field templates). No I/O.
- `apps/pc/`: Windows side; talks to Yomitan (`yomitan.ts`) and Anki (`anki.ts`), joined in `pipeline.ts`
- `docs/`: design and progress
- Planned: `apps/site/` (inbox API + review page), `apps/hook/` (visual-novel text)

## Rules
- Every source produces a `Capture`. Nothing downstream may branch on `source.kind`.
- Never guess between readings: ambiguous words go to Matt.
- Yomitan's settings decide deck, note type and fields. Don't duplicate them here.
- `add` writes to Matt's real collection. Test with `preview` or fakes; don't run `add` unasked.
- Never commit secrets or `.env`.
- Every behavior change gets a test.
- Keep this file at 60 lines or fewer. Detail goes in `docs/` or a nested `CLAUDE.md`.
