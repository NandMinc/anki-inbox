# Anki Inbox: progress

## Now
- Step 1: one word from Yomitan into Anki. Code and tests done; not yet run against the real Yomitan API or Anki.

## Next
1. Matt installs `yomitan-api` and enables it in Yomitan, then `doctor`, `preview`, `add`.
2. Site: intake, Incoming / Outgoing / Added, login; PC agent that polls it.
3. iPhone Shortcut: text, then screenshots.

## Gotchas
- The Yomitan API runs only while the browser is open; AnkiConnect only while Anki is open.
- Yomitan matches prefixes of the text too, so filter on `sources[].originalText`.

## Log (last ~10; older entries go to docs/archive/)
- 2026-12-22: Project created with `core` and the PC command line tool.
