# frontend2 — S3 Media Player (minimal rewrite)

Vanilla TypeScript SPA built with [Vite](https://vitejs.dev/). No UI framework. Replaces the Create-React-App / Amplify / Material-UI v1 frontend.

## Dependencies

| Package | Purpose |
|---------|---------|
| `aws-amplify` | Cognito User Pool authentication (login, session refresh) |
| `@aws-sdk/credential-provider-cognito-identity` | Exchanges Cognito ID tokens for temporary AWS credentials via the Identity Pool |
| `@aws-sdk/client-s3` | Lists objects in the S3 bucket |
| `@aws-sdk/s3-request-presigner` | Generates presigned GET URLs for audio tracks |

Dev: `vite`, `typescript`, `vitest` with `playwright` (tests in real browsers), `eslint` + `@typescript-eslint/*` (linting, including rules that use type information).

## TypeScript versions

Two compilers are installed side by side, because `typescript-eslint` does not support TypeScript 7 yet:

- `typescript-7`: TypeScript 7, used by `npm run typecheck` (and therefore `npm run build`).
- `typescript`: alias for `@typescript/typescript6`, which provides the TypeScript 6 API to ESLint.

A plain `npx tsc` runs TypeScript 6, so use `npm run typecheck`.

## Setup

**1. Deploy the CDK infrastructure** (if you haven't already):

```bash
cd ../infrastructure
npm run cdk -- deploy
```

**2. Create `frontend-config.ts`** from the CDK outputs:

```bash
cp frontend-config.example.ts src/frontend-config.ts
# edit frontend-config.ts and fill in the values
```

**3. Install and run:**

```bash
npm install
npx playwright install chromium firefox   # test browsers, needed once per machine
npm run dev          # Vite dev server at http://localhost:5173
npm run lint         # ESLint, also rejects deprecated APIs (automatically run by build)
npm test             # Vitest tests in Chromium and Firefox (single run)
npm run test:coverage # Chromium only, with coverage
npm run test:watch   # Vitest in watch mode
npm run build        # lint + typecheck + production build → build/
npm run preview      # preview the production build locally
```

## Tests

Tests run in headless Chromium and Firefox using [Vitest browser mode](https://vitest.dev/guide/browser/) with Playwright. The DOM, `localStorage` and the `<audio>` element are real. Cognito and S3 are replaced by the fakes in `src/test/fakes.ts`, so no AWS account is needed. `src/frontend-config.ts` must exist, the example values are sufficient.

Coverage is collected in Chromium only, because the `v8` coverage provider does not support Firefox. WebKit is not tested.

## Deployment

The app is deployed to the `v2/` folder of the static website bucket, next to the old frontend in the bucket root.

Create `deploy/deploy-config.js` with the CDK outputs:

```javascript
export const CONFIG = {
    staticWebsiteBucket: "my-static-website-bucket",
    cloudfrontDistributionId: "XXXXXXXXXXXXXX"
}
```

Then run:

```bash
npm run deploy       # build + upload to v2/ + invalidate the CloudFront cache for /v2/*
```

The files in `assets/` have a content hash in their name, so they are uploaded with `Cache-Control: public, max-age=31536000, immutable`. All other files, e.g. `index.html`, are uploaded with `Cache-Control: no-cache`.

Open `https://<your domain>/v2/index.html`. The URL must include `index.html`, because CloudFront only applies the default root object to the bucket root.

## Architecture

```
src/
  config.ts       — reads frontend-config.ts, exports typed AppConfig
  environment.ts  — the type of frontend-config.ts
  frontend-config.ts — your values from the CDK outputs, not in git (see Setup)
  auth.ts         — AuthService: login, new password, logout, session restore, AWS credentials
  s3.ts           — S3Browser: list(), presignUrl()
  player.ts       — AudioPlayer: play-by-key, pause, resume, stop, URL refresh and error recovery
  app.ts          — App: switches views, navigation, playback queue, state restore
  login-view.ts   — sign-in and new password forms
  browser-view.ts — top bar, breadcrumb and file list
  player-bar.ts   — PlayerBar: playback controls and notices
  player-state.ts — player state in localStorage
  dom.ts          — DOM and formatting helpers
  log.ts          — console messages with a prefix per part, e.g. [Auth]
  main.ts         — entry point; wires services together and mounts App
  style.css       — dark-theme CSS with custom properties
  test/           — fakes for AuthService and S3Browser, a short audio file, test setup
```

### Presigned URL refresh

`S3Browser.presignUrl(key)` returns a presigned URL and the time when it stops working. A URL is valid for at most one hour (`MAX_URL_LIFETIME_SECONDS` in `s3.ts`), and for less if the AWS credentials that sign it expire sooner, because it stops working with them.

`AudioPlayer` schedules a background refresh 5 minutes before the URL expires (`REFRESH_BEFORE_EXPIRY_MS`), or halfway for short-lived URLs, but never sooner than 5 seconds. On refresh:

1. A new presigned URL is fetched.
2. The `<audio>` element's `src` is swapped.
3. The playback position is restored, and playback resumes if it was playing.
4. The refresh timer re-arms itself, so arbitrarily long sessions are supported.

If a refresh fails, it is tried again after 30 seconds, up to three failures in a row. Then the player reports the error. If the session has expired, it reports that at once, and the app shows the login form. If playback fails anyway, e.g. because a URL expired early, the URL is replaced and playback continues at the same position, up to twice without progress.

Every load, refresh and `stop()` starts a new generation, so only the latest one can change the audio element. A track that is replaced while it loads is dropped silently.

### Credentials

Amplify handles the Cognito User Pool: it stores the tokens and refreshes them with the refresh token when they expire. The AWS credentials come from the Identity Pool, via `AuthService.getCredentials(minLifetimeMs)`:

1. `fetchAuthSession()` returns the current ID token. A rejected refresh token or a missing session is a `SessionExpiredError`. Other errors, e.g. a network failure, are not.
2. The Identity Pool credential provider is cached by ID token, so a new one is created only when Amplify has rotated the token.
3. The credentials are cached until they would expire in less than `minLifetimeMs`. Then new ones are fetched. Calls that overlap share one fetch.
4. Signing out clears all of this. A request that was running during sign-out fails with `SessionExpiredError` instead of returning the credentials of a signed-out user.

`S3Browser` creates a short-lived `S3Client` for each request with the credentials from `AuthService`. A long-lived client would keep the credentials that it got first.

### Saved player state

The volume, the current track and its position are saved in `localStorage` (`s3-media-player:state`) and restored after a reload or a new sign-in, when the folder of the track is shown.

- **Sign out** (the button) removes the track and position and keeps the volume, so that the next user of the browser does not see the track of the previous one.
- **An expired session** keeps the state on purpose, so that the next sign-in resumes where playback stopped. The key of the track, i.e. its path and file name in the bucket, stays in the browser until someone uses the sign-out button. This is no problem on a personal device. On a shared browser, use the sign-out button.

### Log messages

Refreshes of tokens, AWS credentials and presigned URLs are logged to the browser console with a prefix, `[Auth]` or `[AudioPlayer]`, e.g. `[Auth] Fetched new AWS credentials, valid until 14:32:10 (reason: none cached)`. They never contain tokens, credentials or URLs, only S3 keys, times and counts. Use the prefix as a filter in the console.
