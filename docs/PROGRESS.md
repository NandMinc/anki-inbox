# Anki Inbox: progress

## Now
- Step 2: site and PC agent work locally with the test login. Google accepts the client ID.
- Site is packaged for a friend's server (`docs/HOSTING.md`).

## Next
1. Host the site, point `.env` at it, and approve a first real word through it.
2. iPhone Shortcut: text, then screenshots.
3. Start the agent at Windows login.

## Gotchas
- `node:sqlite` prints an ExperimentalWarning on Node 22. Harmless.
- The Yomitan API runs only while the browser is open; AnkiConnect only while Anki is open.
- `yomitan-api` lives in `D:\dev\tools`; Chrome's registration points at that path, so re-run its installer after moving it.
- Yomitan matches prefixes of the text too, so filter on `sources[].originalText`.

## Log (last ~10; older entries go to docs/archive/)
- 2026-12-22: Moved to `NandMinc/anki-inbox`, public.
- 2026-12-22: Added the review site, Google sign-in, device keys and the PC agent.
- 2026-12-22: Fixed sentences and reading choice against real data; first real card added.
- 2026-12-22: Project created with `core` and the PC command line tool.
