# Hosting the site

One container, one data folder. Image: `ghcr.io/nandminc/anki-inbox:main` (linux/amd64), rebuilt on every push to `main`.

## Task for Nathan's Claude
Run the published image on Nathan's server, set up like the other apps there (TrueNAS app behind the Cloudflare Tunnel).
Follow "Server" below. Only the site is hosted; `apps/pc` runs on each user's own PC, next to Anki.

- **Address:** suggested `https://anki-inbox.pacificfish.ca`. Nathan decides. `PUBLIC_URL` must match it exactly.
- **From Matt, privately:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS`. Never put them in the repo, an issue or a log.
- **Updates:** pull `:main` and recreate the container. The database creates its own tables on start.
- **Rollback:** use the image tagged with an earlier commit's full SHA.
- **Done when:** `<address>/healthz` says `ok` over https, the sign-in page shows "Sign in with Google", and a word added on the
  site is still there after the container restarts.
- **Then tell Matt** the final address, so he can add the redirect URI (sign-in fails until he does) and connect his PC and phone.

## Server
1. **Image access.** If pulling the image is denied, the package is still private: make it public under NandMinc > Packages >
   anki-inbox > Package settings. It holds code but no secrets.
2. **Data folder.** Create one and make it writable: `chown 568:568 <folder>`. It holds everything; back up the whole
   folder (the `-wal` file can contain recent words) with a snapshot, or while the container is stopped.
3. **Run it** with `compose.yaml`, after filling in the `CHANGE` values.
4. **HTTPS.** Point a reverse proxy or Cloudflare Tunnel at port 4680. Don't put another login in front of it: the phone
   and PC sign in with their own keys and can't get past one.
5. **Check:** `https://<address>/healthz` says `ok`.

| Setting | |
| --- | --- |
| `PUBLIC_URL` | The exact https address, without a path |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From Google Cloud Console |
| `ALLOWED_EMAILS` | Who may sign in, comma-separated |

The site refuses to start, and says why, if one of these is missing.

Optional: `SERPAPI_KEY`, for Google Images when Irasutoya has no picture of a word (free: 250 searches a month, for all
users together). Without it, those words get no picture.

**What it connects to:** Google for sign-in, `www.irasutoya.com` and its picture host, and `serpapi.com` if there's a key.
It fetches pictures only from the fixed list in `apps/site/src/pictures.ts`, at most one word every 10 seconds. The
dictionary is inside the image (about 100 MB) and is read from disk.

## Google Cloud Console
Add `<PUBLIC_URL>/auth/google/callback` as a redirect URI. While the consent screen is in "Testing", every user must also
be listed there as a test user.

## Each person, after it's live
The server starts with an empty database, so keys made on a local copy don't work there.
1. Sign in, open Settings, and create a PC key and a Phone key.
2. On the PC, set `SITE_URL=<PUBLIC_URL>` and `SITE_KEY=<PC key>` in `.env`, then run `npm run pc -- agent`.
3. On the phone, use the Phone key in the Shortcut.
