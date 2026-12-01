# LisanCast

Real-time speech translation for meetings, lectures and conversations.
A **speaker** talks (in Arabic by default, or one of 13 other languages), and any number of **listeners** read the translation live, in their own language, on their phone or browser.

- **Speakers** need an account. Their username is their **speaker ID**.
- **Listeners** need no account. They type the speaker ID (or scan the speaker's QR code, or open their link) and start reading. Listeners who sign in can reread the sessions they attended later.
- One codebase for **iOS, Android and Web** (Expo / React Native).

**Live app:** [app.lisancast.com](https://app.lisancast.com) · [App Store](https://apps.apple.com/app/lisancast-live-translation/id6841283026) · [Google Play](https://play.google.com/store/apps/details?id=com.lisancast.app) · **API health:** [api.lisancast.com/health](https://api.lisancast.com/health)

```
┌───────────────┐  interim + final text  ┌───────────────────────────┐  source + translation  ┌───────────────┐
│ Speaker app   │ ─────────────────────▶ │ Server (Node / Socket.IO) │ ─────────────────────▶ │ Listener app  │
│ speech → text │      (WebSocket)       │ auth · rooms · translate  │      (WebSocket)       │ live captions │
└───────────────┘                        └───────────────────────────┘                        └───────────────┘
```

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [How "live" is achieved](#how-live-is-achieved)
- [Project layout](#project-layout)
- [Development](#development)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [API reference](#api-reference)

## Features

| Area | What you get |
| --- | --- |
| Speaking | 14 speaking languages, with Arabic as the default and a dialect picker for Arabic. The last choice is remembered on each device. |
| Listening | 14 reading languages, including Arabic. Listeners can show or hide the original text, change the font size and have the translation read aloud. |
| Private sessions | Optional PIN. Listeners who were waiting without the PIN are removed when the session starts. |
| History (speakers) | Every session is saved. Untitled sessions are named after their date (e.g. "Tuesday, October 28, 2026"). Speakers can share, delete, and choose whether listeners may revisit each session. |
| My sessions (listeners) | Signed-in listeners keep the sessions they attended and can reread them in their language. Guests are offered a free account when a session ends, and the session is added once they sign up. |
| AI summaries | Title, overview, key points, decisions and action items. Generated **automatically when a session ends**, and can be regenerated on demand. |
| Appearance | Dark (default) or Light. Tap the sun/moon button on the Home screen, or use the switch in Account. The choice is remembered on each device. |
| Interface | English and Arabic (right-to-left), selectable in the app. |

## Quick start

Requirements: **Node.js 22.13+**, and **Google Chrome, Edge or Safari** (Firefox has no speech recognition).

You need two terminals, one for the backend and one for the app:

```bash
# Terminal 1: backend
cd server
npm install
cp .env.example .env        # defaults work out of the box (free translation provider)
npm run dev                 # → http://localhost:4000

# Terminal 2: app
cd mobile
npm install
npx expo start --web --port 8082
```

Terminal 1 — backend:
cd ~/Downloads/Apps/Repo-live-translate/server
npm run dev
Wait for LisanCast server listening on http://localhost:4000.

Terminal 2 — app:
cd ~/Downloads/Apps/Repo-live-translate/mobile
npx expo start --web --port 8082



Then open http://localhost:8082:

1. **Create speaker account** → **Go live** → allow the microphone → start speaking.
2. In another tab, window or device, enter your speaker ID and read the translation live.
   You can also open `http://localhost:8082/listen/<username>` directly or scan the QR code.

Accounts and session history are stored in PostgreSQL: set `DATABASE_URL` in `server/.env` to your Neon `development` branch (see [Database](#database-postgresql-on-neon)). The tables are created automatically on first start.

> **Testing "My sessions":** the listener must be a **different account** from the speaker. Tabs in the same browser share one login, so use a private/incognito window or another browser for the listener.

> **Tip:** if you turn on **Read aloud**, use headphones or a second device for the listener so the speech synthesis isn't picked up by the microphone.

## How "live" is achieved

| Stage | Technique |
| --- | --- |
| Speech recognition | On-device/OS recognizers (iOS Speech, Android SpeechRecognizer, Chrome/Edge/Safari Web Speech) with **interim results**, so words appear while you're still talking. Recognizers auto-restart when the OS stops them. |
| Transport | Socket.IO over pure WebSocket (no long-polling), compression off for tiny packets, ~100 ms client throttle on interim text. |
| Translation | Interim text uses **latest-wins coalescing**: at most one request per sentence per language is in flight, and stale results are never shown, so there's no backlog. Finished sentences get a final translation that uses the previous sentences as context. An LRU cache handles repeated text. Listeners reading the speaker's own language get the original text with no translation request. |
| Resilience | Speaker reconnects resume the same session (20 s grace). Sentences spoken while offline are queued and sent on reconnect. Listeners auto-rejoin, and late joiners receive the transcript so far. |

Typical end-to-end latency: the spoken text appears immediately, and the translation follows ~150–600 ms later depending on the translation provider.

## Project layout

```
server/              Node.js + TypeScript backend
  src/realtime.ts      Socket.IO rooms & translation pipeline (the core)
  src/translation/     Pluggable providers: free | google | deepl | claude
  src/summary.ts       AI summaries (Gemini or Claude), automatic when a session ends
  src/routes/          REST: auth, speaker lookup, session history, listener library
  src/db.ts            PostgreSQL (Neon) with automatic migrations
  src/scripts/         backup, restore-backup, usage, import-sqlite (one-time move from SQLite)
  test/                Integration tests
mobile/              Expo (React Native) app: iOS, Android, Web
  src/app/             Screens (Expo Router): home, login, register, speak, listen/[username],
                       history (speakers), library (listeners' "My sessions"), account
  src/hooks/           useSpeechCapture (mic → text), useCaptions (live caption stream)
  src/components/      UI kit, caption feed, QR share card, summary card, theme picker
  src/theme.tsx        Dark and light palettes, theme preference, makeStyles()
deploy/              Docker Compose, Caddy and VM deploy scripts
```

## Development

### Tests and checks

The server tests use a throwaway local PostgreSQL (wiped on every run, never your Neon data). Start one once per Mac session:

```bash
brew install postgresql@17                       # first time only
PG=/opt/homebrew/opt/postgresql@17/bin
$PG/initdb -D /tmp/lisancast-pg --auth=trust      # first time only (or after a reboot clears /tmp)
$PG/pg_ctl -D /tmp/lisancast-pg -o "-p 54329 -k /tmp" -l /tmp/lisancast-pg.log start
$PG/createdb -h localhost -p 54329 lisancast_test  # first time only
```

```bash
cd server && npm test             # end-to-end: auth, live room, captions, history, listener library
cd server && npm run typecheck
cd mobile && npx tsc --noEmit && npx expo lint && npx expo-doctor
```

### Test on your phone (same Wi-Fi)

Native speech recognition needs a **development build** (Expo Go doesn't include the speech module):

```bash
cd mobile
npx expo run:ios                  # requires Xcode
npx expo run:android              # requires Android Studio
npx eas-cli@latest build --profile development   # or build in the cloud
```

The app automatically talks to the backend on the computer running Expo (same IP, port 4000).
Listeners on a phone can also open the web URL `http://<your-computer-ip>:8082`.

> **Note:** browsers only allow the **microphone** on `https://` or `localhost`, so a phone *speaking* through the browser needs HTTPS (see [Deployment](#deployment)).

### Maintenance mode

Take the site offline for maintenance without redeploying (takes effect immediately):

```bash
./deploy/maintenance.sh on      # website shows a "We'll be back shortly" page; the apps say "under maintenance"
./deploy/maintenance.sh status
./deploy/maintenance.sh off     # back to normal
```

The server and key come from `DEPLOY_TARGET` and `DEPLOY_KEY` in `deploy/.env`. Visitors get HTTP 503 with `Retry-After`, so search engines treat it as a temporary pause. The page is `deploy/maintenance/index.html`. The server and database keep running behind it.

### Build an Android APK for testing

Builds on this Mac (no Expo account needed) and saves the APK as `~/Downloads/Apps/lisancast.apk`, replacing the previous one:

```bash
cd mobile
npm run build:apk
```

- Needs Java 17 (`brew install openjdk@17`) and the Android SDK (`~/Library/Android/sdk`). The script finds both automatically.
- The app talks to the live server by default. Override with `API_URL=... WEB_URL=...`, or change the folder with `APK_DIR=...`.
- After changing `mobile/app.config.ts` (name, icons, permissions), run `CLEAN=1 npm run build:apk`.
- Install it by opening the file on the phone, or over USB: `~/Library/Android/sdk/platform-tools/adb install -r ~/Downloads/Apps/lisancast.apk`.
- It's signed with a test key, so Google sign-in doesn't work in it. Use email and password.

### Build the Google Play app bundle

```bash
cd mobile
npm run build:aab
```

- Saves `~/Downloads/Apps/lisancast-<version>-<versionCode>.aab`, signed with the upload key in `~/.lisancast/` (never in the repo). Back up that folder: Play only accepts updates signed with this key.
- The version code is the git commit count, so it grows with every release (`VERSION_CODE=...` to override). Bump `version` in `mobile/app.config.ts` for user-visible versions (e.g. 1.0.1).
- Android package: `com.lisancast.app` (permanent on Google Play).

### Build and install the iPhone app

Builds on this Mac with Xcode and installs on a connected (or same Wi-Fi, paired) iPhone:

```bash
cd mobile
npm run build:ios
```

- The app talks to the live server by default (`API_URL=... WEB_URL=...` to override). The script checks that the build really contains that address.
- With a free Apple account the app stops opening after 7 days; run the script again to renew it.
- Options: `DEVICE=<udid>` to pick an iPhone (`xcrun devicectl list devices`), `NO_INSTALL=1` to only build.

### Styling and themes

Colors come from the active theme, so styles are written with `makeStyles` instead of `StyleSheet.create`:

```tsx
import { makeStyles, useTheme } from "@/theme";

function Example() {
  const { colors } = useTheme();   // for inline colors (icons, etc.)
  const styles = useStyles();
  return <Text style={styles.title}>Hello</Text>;
}

const useStyles = makeStyles((colors) => ({
  title: { color: colors.text, fontSize: 18 },
}));
```

### Adding languages

1. Add the language to `server/src/languages.ts` and `mobile/src/constants/languages.ts` (keep them in sync).
2. Add its code to `SOURCE_LANGUAGES` (speakers) and/or `TARGET_LANGUAGES` (listeners). The pickers on the speak and listen screens pick it up automatically.
3. Check that your translation provider supports it.

## Configuration

Settings live in `server/.env` for local development and `server/.env.production` for the live server. Both files are gitignored; `server/.env.example` lists every option.

### Translation providers

Set `TRANSLATION_PROVIDER`. Optionally, `TRANSLATION_PREVIEW_PROVIDER` uses a different (cheaper) provider for sentences still being spoken, while finished sentences use `TRANSLATION_PROVIDER`.

| Provider | Key needed | Latency | Notes |
| --- | --- | --- | --- |
| `free` (default) | none | ~60–500 ms | Google's public web endpoint. **Development only**: unofficial and rate-limited. |
| `google` | `GOOGLE_TRANSLATE_API_KEY` | ~100–200 ms | **Recommended for production.** Google Cloud Translation v2. |
| `deepl` | `DEEPL_API_KEY` | ~200–400 ms | Excellent quality, uses previous sentences as context. |
| `azure` (used in production) | `AZURE_TRANSLATOR_KEY`, `AZURE_TRANSLATOR_REGION` | ~100–400 ms | Microsoft Azure AI Translator. Fast and inexpensive; the free F0 tier includes 2M characters per month. Supports all of LisanCast's languages (Dari as `prs`). |
| `claude` | `ANTHROPIC_API_KEY` | ~1–2 s | Best with dialects, idioms and unpunctuated speech. Model via `CLAUDE_MODEL` (default `claude-opus-5-5`, low effort). Server-side refusal fallbacks enabled. For lower latency and cost, set `CLAUDE_MODEL=claude-haiku-5-5`. |

### Sign in with Apple (iPhone)

The App Store requires Sign in with Apple wherever Google sign-in is offered, so the iPhone app shows **Continue with Apple** above **Continue with Google**. The website shows it too, when `APPLE_WEB_CLIENT_ID` is set. Android doesn't show it.

- **iPhone** uses Apple's native sheet. The server accepts tokens made for the bundle ID (`APPLE_CLIENT_IDS`, default `com.ellakany.livetranslate`; if you change the bundle ID, change this too).
- **Website** uses Apple's JS SDK in a popup. Its tokens are made for the **Services ID** (`APPLE_WEB_CLIENT_ID`), which the server also accepts.

One-time setup in your Apple Developer account:

1. **App ID:** the app's ID needs the **Sign in with Apple** capability. EAS turns it on by itself on the first build, because `app.config.ts` asks for it.
2. **Key:** create a key with **Sign in with Apple** enabled, linked to the app's ID, and download the `.p8` file. Apple only lets you download it once. Note the **Key ID** and your **Team ID**.
3. **Services ID (website only):** under Identifiers, create a **Services ID** (e.g. `com.lisancast.web`). Enable **Sign in with Apple** on it, set the **primary App ID** to the app's ID, and under **Domains and Subdomains** add `app.lisancast.com`. Under **Return URLs** add `https://app.lisancast.com`. Apple only accepts registered https domains, so the website button won't work on `localhost`. Test it on the deployed site.
4. **Server:** in `server/.env.production`, set `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (the `.p8` contents on one line, with line breaks written as `\n`), and `APPLE_WEB_CLIENT_ID` (the Services ID). Without the key, signing in works, but deleting an account can't disconnect the user's Apple ID, and App Review requires that. A production server warns at startup if it's missing.

How it behaves:

- The first time, the person picks a speaker ID, as with Google. Apple has already verified their email, so no emailed code is needed.
- If the email matches an existing account and Apple has verified it, Apple is linked to that account instead of creating a second one.
- With **Hide My Email**, the account's email is an `@privaterelay.appleid.com` address. The server's emails (password reset, published-session emails) only reach it if your sending domain is registered under **Sign in with Apple for Email Communication** in the Apple Developer account.
- The iPhone button needs a build that includes the native module: `eas build`, or `npm run build:ios`. The Expo Go app and older development builds don't show it.
- The website's sign-in uses the same server code, so a new Apple account made on either one can sign in on the other.

### AI summaries

Summaries are written automatically when a session ends (after its last sentences finish translating), so they're usually ready by the time the speaker opens **History**. Speakers can also regenerate them on demand. Signed-in listeners see the summary in **My sessions**.

| Provider | Settings | Notes |
| --- | --- | --- |
| Gemini | `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/apikey)), optional `GEMINI_MODEL` (default `gemini-3.8-flash`) | Requests use `store: false`, so Google doesn't keep the transcript after answering. Low thinking level for speed. |
| Claude | `ANTHROPIC_API_KEY`, optional `CLAUDE_MODEL` | Low effort for speed. |

- If both keys are set, Gemini is used unless you set `SUMMARY_PROVIDER=claude`. With no key, summaries are turned off and the button is hidden.
- `AUTO_SUMMARY=false` turns off automatic summaries, so they're only generated when a speaker asks (one AI call per session otherwise).

### Read-aloud voice

Listeners can have the translation read aloud (live, and from **My sessions**). With `GEMINI_API_KEY` set, the server generates a natural voice with Gemini TTS and **streams it to listeners as it's generated**, so the voice starts about 1 second after the speaker finishes a sentence (about half a second after the text appears). Without a key, the phone's built-in voice is used.

| Setting | Default | Notes |
| --- | --- | --- |
| `TTS_ENABLED` | `true` | `false` falls back to the phones' own voices. |
| `TTS_MODEL` | `gemini-3.8-flash-lite-tts` | Fastest to start speaking. `gemini-3.8-flash-tts` is slightly richer but starts ~0.4 s later. |
| `TTS_VOICE` | `Charon` | Any Gemini prebuilt voice, e.g. `Puck`, `Orus`, `Fenrir`. |

Speech is only generated for languages where at least one listener has read-aloud on. Each sentence is generated once and shared, so many listeners hearing the same sentence cost one request, and replays in **My sessions** reuse it. `/api/tts` (used by **My sessions**) only voices text the server signed, so it can't be used to read arbitrary text on your key.

### Database (PostgreSQL on Neon)

The app uses PostgreSQL through `DATABASE_URL`. In production it's hosted on [Neon](https://neon.com) (region US West, close to the server):

| Neon branch | Used by | Setting |
| --- | --- | --- |
| `main` | the live app | `DATABASE_URL` in `server/.env.production` |
| `development` | running the app on your Mac | `DATABASE_URL` in `server/.env` |

- Tables are created and updated automatically when the server starts (`src/db.ts`).
- **Browse the data** in Neon's dashboard (Tables / SQL Editor), or in TablePlus, DBeaver or `psql` with the connection string. Changes there are live, so use a read-only role for everyday browsing.
- **Backups:** Neon keeps its own restore history (6 hours on the free plan, up to 7 days on Launch). For an extra independent copy, `npm run backup` exports every table to `BACKUP_DIR/app-<date>.json.gz` (on the server: `docker compose exec -T server node dist/scripts/backup.js`), and `npm run restore-backup <file>` loads one into an **empty** database, such as a new Neon branch.
- **Translation usage:** the server counts the characters it sends to the translation provider each month. `npm run usage` shows the totals and how much of `TRANSLATION_MONTHLY_LIMIT` (default 2,000,000, Azure's free F0 allowance) is left; on the server: `docker compose exec -T server node dist/scripts/usage.js`. The log also warns at 80% and 100%.
- **Moving from SQLite** (one time): `npm run import-sqlite` copies everything from `DATABASE_PATH` into an empty `DATABASE_URL` and checks the row counts. The SQLite file is only read.

## Deployment

### Updating the live app (Oracle VM)

The app is hosted on an Oracle Cloud VM (`ubuntu@192.18.128.201`) and deployed with `deploy/deploy.sh`. After every code change:

**1. Test locally.** Run the [Quick start](#quick-start) commands, check your change at http://localhost:8082, and run the [tests and checks](#tests-and-checks).

**2. Commit and push to GitHub.**

```bash
git add <files>
git commit -m "Describe what you changed"
git push
```

The deploy uploads the files on your Mac (not from GitHub), so this step is for history and rollback.

**3. Deploy** from the project root (takes about 3 minutes):

```bash
./deploy/deploy.sh ubuntu@192.18.128.201 ~/.ssh/oracle-live-translate.key
```

It rebuilds the web app, uploads the server code and restarts the containers. When it prints **Done**, the new version is live.
The database (accounts, history) is kept between deploys, and any database changes are applied automatically when the server starts. The site is down for a few seconds while the server restarts.

**4. Check it online.**

- Web app: https://app.lisancast.com (press **Cmd + Shift + R** to skip the browser cache)
- API health: https://api.lisancast.com/health should return `{"status":"ok",...}`

#### Special cases

- **Changing server settings** (API keys, email, translation provider, `AUTO_SUMMARY`): edit `server/.env.production`, not `server/.env`, then deploy again.
- **Rolling back a bad deploy:**

  ```bash
  git log --oneline        # find the last good commit, e.g. a1b2c3d
  git checkout a1b2c3d     # load that version
  ./deploy/deploy.sh ubuntu@192.18.128.201 ~/.ssh/oracle-live-translate.key
  git checkout main        # return to your latest code afterwards
  ```

  Database changes are not undone by a rollback. Take a backup first (`npm run backup` on the server, see [Database](#database-postgresql-on-neon)); Neon can also restore the database to an earlier time from its dashboard.

- **Viewing server logs:**

  ```bash
  ssh -i ~/.ssh/oracle-live-translate.key ubuntu@192.18.128.201 \
    'cd /opt/live-translate/deploy && docker compose logs server --tail 50'
  ```

- **Store apps (iOS/Android):** this deploy only updates the server and the web app. Installed store apps need a new EAS build (or `eas update` for JavaScript-only changes once `expo-updates` is added).
- **New VM:** run the same deploy command. On a fresh VM it also installs Docker, adds swap and opens the firewall (`deploy/setup-vm.sh`). The VM's network security list must allow TCP ports 80 and 443.

### Other hosts

#### Backend

Any host that supports WebSockets (Render, Railway, Fly.io, a VPS…):

```bash
cd server
docker build -t live-translate-server .
docker run -p 4000:4000 -v lt-data:/app/data \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e CORS_ORIGINS=https://app.your-domain.com \
  -e DATABASE_URL=postgresql://... \
  -e TRANSLATION_PROVIDER=google -e GOOGLE_TRANSLATE_API_KEY=... \
  live-translate-server
```

Put it behind HTTPS (`https://api.your-domain.com`). The server refuses to start in production with the default `JWT_SECRET`.
The database is PostgreSQL (Neon), so several instances can share it; to run more than one, also add the Socket.IO Redis adapter (live rooms are kept in memory).

#### Web app

```bash
cd mobile
EXPO_PUBLIC_API_URL=https://api.your-domain.com \
EXPO_PUBLIC_WEB_URL=https://app.your-domain.com \
npx expo export --platform web
```

Upload `mobile/dist` to Netlify, Vercel or S3 + CloudFront, and configure an SPA fallback to `index.html`.

### App Store & Google Play

1. Change `ios.bundleIdentifier` / `android.package` in `mobile/app.config.ts` (currently `com.ellakany.livetranslate` and `com.lisancast.app`), and replace the icons in `mobile/assets/`. If you change the iOS bundle ID, change `APPLE_CLIENT_IDS` on the server to match.
2. Set your production API URL in `mobile/eas.json` (`EXPO_PUBLIC_API_URL`, and `EXPO_PUBLIC_WEB_URL` for share links).
3. Build and submit:

   ```bash
   cd mobile
   npx eas-cli@latest login
   npx eas-cli@latest build --platform all --profile production
   npx eas-cli@latest submit --platform ios       # needs an Apple Developer account
   npx eas-cli@latest submit --platform android   # needs a Google Play Console account
   ```

4. Store listing: microphone and speech-recognition permission texts are already set in `app.config.ts`. You'll also need a privacy policy URL; the in-app policy is at `/privacy` on the web app (speech is processed by the OS speech service and the translation provider, transcripts are stored for the speaker's history and, if the speaker allows it, for listeners who attended).

## API reference

REST (`/api`). Routes marked 🔒 need `Authorization: Bearer <token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/register`, `/auth/login` | Create an account / sign in |
| `POST` | `/auth/google`, `/auth/google/complete` | Sign in with a Google ID token. A new account then sends its chosen speaker ID to `/complete` |
| `POST` | `/auth/apple`, `/auth/apple/complete` | Same with Apple: `{ identityToken, authorizationCode?, name?, redirectUri? }` (`redirectUri` is the website's address) |
| `GET`, `PATCH`, `DELETE` | `/auth/me` 🔒 | Current user, update display name, delete account |
| `GET` | `/speakers/:username` | Public speaker info and live status |
| `GET` | `/sessions` 🔒 | The speaker's sessions |
| `GET`, `DELETE` | `/sessions/:id` 🔒 | Transcript and summary / delete a session |
| `PATCH` | `/sessions/:id` 🔒 | `{ allowRevisit }`: let listeners who attended reopen it |
| `POST` | `/sessions/:id/summary` 🔒 | Generate or regenerate the AI summary |
| `GET` | `/library` 🔒 | The listener's "My sessions" |
| `POST` | `/library` 🔒 | `{ sessionId, lang }`: add a session followed before signing in |
| `GET`, `DELETE` | `/library/:id` 🔒 | Transcript in the listener's language / remove from their list |
| `GET` | `/languages`, `/config` | Supported languages, enabled features |

The health check is at `GET /health` (outside `/api`). Socket events are documented at the top of `server/src/realtime.ts`.
