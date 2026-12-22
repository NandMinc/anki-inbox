# Anki Inbox: progress

## Now
- Step 2: site and PC agent work locally with the test login. Google sign-in is written but untested until Matt adds a client ID.

## Next
1. Matt sets up Google sign-in and approves a first real word through the site.
2. iPhone Shortcut: text, then screenshots.
3. Dockerfile and move to the friend's server (Google sign-in on a phone needs HTTPS). Start the agent at Windows login.

## Gotchas
- `node:sqlite` prints an ExperimentalWarning on Node 22. Harmless.
- The Yomitan API runs only while the browser is open; AnkiConnect only while Anki is open.
- `yomitan-api` lives in `D:\dev\tools`; Chrome's registration points at that path, so re-run its installer after moving it.
- Yomitan matches prefixes of the text too, so filter on `sources[].originalText`.

## Log (last ~10; older entries go to docs/archive/)
- 2026-12-22: Added the review site, Google sign-in, device keys and the PC agent.
- 2026-12-22: Fixed sentences and reading choice against real data; first real card added.
- 2026-12-22: Project created with `core` and the PC command line tool.
