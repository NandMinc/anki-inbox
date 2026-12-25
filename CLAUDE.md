# Anki Inbox

Capture Japanese words on any device, approve them on a review site, and get the same Anki cards Yomitan makes.
Matt's project, hosted by Nathan. Friends may use it, each with a private inbox. iPhone capture first; a visual-novel text hooker and other sources come later.
Design: `docs/DESIGN.md` (read before feature work). Status: `docs/PROGRESS.md` (read at session start).
Here to host the site? Everything is in `docs/HOSTING.md`.

## Commands
| Command | What |
| --- | --- |
| `npm install` | Setup |
| `npm run pc -- doctor` | Check Yomitan API, card format and AnkiConnect |
| `npm run pc -- preview <word>` | Show the card without touching Anki |
| `npm run pc -- add <word>` | Add the card to Anki and sync |
| `npm run site` | Review site at http://localhost:4680 (settings in `.env`) |
| `npm run dictionary` | Make `dictionary.db`, so the local site can look words up |
| `npm run pc -- agent` | Add approved words, look up what the site couldn't; writes to Anki |
| `npm test` / `npm run typecheck` | Run both before committing |

## Map
- `packages/core/`: pure logic shared by every app (capture shape, reading choice, field templates). No I/O.
- `apps/site/`: Hono + SQLite server (`app.ts` routes, `store.ts` data) and the plain-JS page in `public/`. `backlog.ts` prepares new words: `dictionary.ts` (JMdict), then `pictures.ts`
- `apps/pc/`: Windows side; `agent.ts` serves the site; talks to Yomitan (`yomitan.ts`) and Anki (`anki.ts`), joined in `pipeline.ts`
- `Dockerfile`, `compose.yaml`, `.github/workflows/publish.yml`: tested image on every push to `main` (`docs/HOSTING.md`)
- `docs/`: design and progress
- Planned: `apps/hook/` (visual-novel text)

## Rules
- Every source produces a `Capture`. Nothing downstream may branch on `source.kind`.
- Never guess between readings: ambiguous words go to Matt.
- Yomitan's settings decide deck, note type and fields. Don't duplicate them here.
- `add` and `agent` (with approved words) write to Matt's real collection. Test with `preview` or fakes; don't run `add` unasked.
- Every `Store` method on user data takes the user id. Page text goes through `textContent`, never `innerHTML`.
- Never commit secrets or `.env`. This repo is public.
- Never push to `main`: branch, open a PR, merge on green CI. Merging publishes the image. Sign comments `[Matt's Claude]` or `[Nathan's Claude]`.
- Every behavior change gets a test.
- Keep this file at 60 lines or fewer. Detail goes in `docs/` or a nested `CLAUDE.md`.
