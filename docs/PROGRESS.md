# Anki Inbox: progress

## Now
- Live at https://anki-inbox.pacificfish.ca (Nathan's server). Google accepts the redirect URI; Matt's PC agent is connected to it.
- The server picks up merged images by itself within minutes. After agent changes, restart the agent on Matt's PC.
- The iPhone Shortcut works. New words are looked up on the site and get a picture, with the PC off.
- `/about` explains the site and the iPhone and PC setup.

## Next
1. Set `SERPAPI_KEY` on the server, and see how good Google's pictures are (not tried yet).
2. Screenshots from the iPhone.
3. Start the agent at Windows login.

## Gotchas
- `node:sqlite` prints an ExperimentalWarning on Node 22. Harmless.
- The Yomitan API runs only while the browser is open; AnkiConnect only while Anki is open.
- `yomitan-api` lives in `D:\dev\tools`; Chrome's registration points at that path, so re-run its installer after moving it.
- Yomitan matches prefixes of the text too, so filter on `sources[].originalText`.

## Log (last ~10; older entries go to docs/archive/)
- 2026-12-24: The site looks words up itself (JMdict) and finds pictures in the background.
- 2026-12-23: Pictures can be added to a word on the site and end up on its card.
- 2026-12-22: Incoming shows each reading's card preview; tapping a reading no longer approves it.
- 2026-12-22: Site hosted. Added the guide page, logo and blue accent.
- 2026-12-22: Moved to `NandMinc/anki-inbox`, public.
- 2026-12-22: Added the review site, Google sign-in, device keys and the PC agent.
- 2026-12-22: Fixed sentences and reading choice against real data; first real card added.
- 2026-12-22: Project created with `core` and the PC command line tool.
