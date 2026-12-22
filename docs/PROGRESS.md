# Anki Inbox: progress

## Now
- Step 1 done: a real card (曖昧) was added and synced from the command line.

## Next
1. Site: intake, Incoming / Outgoing / Added, login; PC agent that polls it. Needs Matt's Cloudflare account.
2. iPhone Shortcut: text, then screenshots.

## Gotchas
- The Yomitan API runs only while the browser is open; AnkiConnect only while Anki is open.
- `yomitan-api` lives in `D:\dev\tools`; Chrome's registration points at that path, so re-run its installer after moving it.
- Yomitan matches prefixes of the text too, so filter on `sources[].originalText`.

## Log (last ~10; older entries go to docs/archive/)
- 2026-12-22: Fixed sentences and reading choice against real data; first real card added.
- 2026-12-22: Project created with `core` and the PC command line tool.
