# frontend2 fix plan

Based on the review of `frontend2` (branch `migrate-to-new-frontend`). Mark each item in the **Decision** column with `fix` or `skip`.

Effort: **S** under 1 hour, **M** a few hours, **L** a day or more. These are rough estimates.

## Decision overview

| ID | Item | Severity | Effort | Depends on | Suggestion | Decision | Status |
|----|------|----------|--------|------------|------------|----------|--------|
| T1 | Test setup in a real browser | Enabler | M | | Fix | | Done |
| B1 | First login of a new user hangs | High | M | | Fix | | Done |
| B2 | Presigned URLs expire early | High | M | | Fix | | Done |
| B3 | Races between track loads | High | M | T1 | Fix | | Done |
| B4 | Waiting for `canplay` can hang | High | S | B3 | Fix | | Done |
| B5 | Next/previous depend on visible folder | High | M | B3 | Fix | | Done |
| B6 | Listing stops at 1000 entries | Medium | S | | Fix | | Done |
| B7 | Stale listing overwrites newer one | Medium | S | | Fix | | Done |
| B8 | Listing errors look like empty folders | Medium | S | | Fix | | Done |
| S1 | Sign-out keeps refresh token valid | Medium | S | | Fix | | Done |
| S2 | S3 client keeps credentials after sign-out | Low | S | | Fix (cheap) | | Done |
| S3 | Player state survives sign-out | Low | S | | Fix | | Done |
| S4 | No CSP or security headers (postponed until deployed to the root) | Medium | M | Deployment to the root | Fix | | Open |
| S5 | Weak password policy | Medium | S | B1 | Fix | | Done |
| S6 | MFA is off | Medium | L | B1 | Optional | | Skipped |
| S7 | CORS allows any origin | Low | S | | Optional | | In progress |
| M1 | Seek bar can freeze | Low | S | | Fix | | Done |
| M2 | Saved position gets overwritten | Low | S | B3 | Fix | | Done |
| M3 | Unhandled `play()` rejection | Low | S | B3 | Fix | | Done |
| M4 | `audio.src = ''` on stop | Low | S | B3 | Fix | | Done |
| M5 | Blank screen during session restore | Low | S | | Fix | | Done |
| M6 | Failed login clears username | Low | S | | Fix | | Done |
| M7 | Non-audio files shown as music (changed: shown, but not playable) | Low | S | | Fix | | Done |
| M8 | No `Cache-Control` on deploy | Low | S | | Fix | | Done |
| C1 | Split `app.ts` | Style | M | B5, B8 | Optional | | Done |
| C2 | File list rebuilt on play/pause | Style | S | | Fix | | Done |
| C3 | Not usable by keyboard | Medium | S | | Fix | | Done |
| C4 | Leftover code | Style | S | | Optional | | Done |
| C5 | Stricter linting | Style | S | | Optional | | Done |
| C6 | README corrections | Docs | S | | Fix | | Done |
| T2 | Broader test coverage | Quality | M | T1 | Optional | | Done |
| T3 | Infrastructure test checks nothing | Quality | S | | Fix if doing S4 or S5 | | Done |
| B9 | A failed sign-out breaks all later sign-ins | High | S | | Fix | | Done |
| B10 | Failed URL refresh retries forever, session expiry not noticed | Medium | S | B2 | Fix | | Done |
| B11 | Restore overwrites or misreports a track the user just started | Medium | S | B3 | Fix | | Done |
| B12 | Reload while offline looks like a logout | Medium | S | | Fix | | Done |
| M9 | Seek bar keeps the old position on track change | Low | S | | Fix | | Done |
| M10 | Mobile keyboards capitalise the username | Low | S | | Fix | | Done |
| M11 | Keyboard focus is lost on navigation | Medium | S | C3 | Fix | | Done |
| S8 | Credentials race after sign-out, duplicate credential fetches | Low | S | S2 | Fix | | Done |
| S9 | Saved track stays in `localStorage` after session expiry | Low | S | S3 | Document only | | Done |
| C7 | Small cleanups from the second review | Style | S | | Optional | | Done |
| C8 | `build` and `deploy` do not run the tests | Style | S | | Optional | | Skipped |
| C9 | File list is not sorted naturally | Style | S | | Optional | | Skipped |
| L1 | Log messages when tokens, credentials and signed URLs are refreshed | Quality | S | B10 | Fix (requested) | | Done |

## Progress

Last checked: 2026-12-10 against branch `fix-frontend2`. Status values: Open, In progress, Done, Skipped.

- **T1 Done.** Vitest browser mode with Playwright (Chromium and Firefox), real `<audio>` element with `src/test/silence.mp3`, fake `AuthService`/`S3Browser` in `src/test/fakes.ts`, autoplay flags set, coverage on Chromium only, CI installs both browsers. `npx vitest run` passes (58 tests, 2 expected failures). Not verified: whether the fake `presignUrl` can be delayed, which B3 needs.
- **B1 Done.** `AuthService.login()` returns `newPasswordRequired`, `completeNewPassword()` is implemented, `app.ts` has a `newPassword` view with confirmation field, policy errors, retry and back to login. Other challenges and required attributes throw a clear error. Covered by tests in `auth.test.ts` and `app.test.ts`. Auth now uses aws-amplify v6 (`ee4a69e`), so the wording of B1, B2, S1 and S2 refers to the old `amazon-cognito-identity-js` code. S1 appears to be partly done, because `logout()` calls Amplify `signOut()`, which revokes the refresh token, but `enableTokenRevocation` in the infrastructure is not checked yet.
- **M5, M6 Done.** `init()` renders "Loading…" first. The login form updates its error in place, keeping the username and clearing only the password. Restore errors are no longer shown as login errors. Tests in `app.test.ts`.
- **B3 Done.** `AudioPlayer` has a generation counter, incremented by `loadTrack`, `refreshUrl` and `stop`. Stale loads stop after each `await`, and the `canplay` wait is aborted by a newer generation. `loadTrack` and `refreshUrl` share `loadUrl`. `scheduleRefresh` cancels the old timer first. Seven race tests in `player.test.ts` record every `src` assignment, and all seven fail on the pre-B3 code.
- **B4 Done.** `AudioPlayer` waits for `loadedmetadata` instead of `canplay`, rejects on the `error` event or after 30 s, removes its listeners afterwards and is aborted by a newer generation. `app.ts` shows "Cannot play …" or "Cannot restore …" in the notice area. Tests for a missing file, the timeout, recovery and the message. Still to check manually: restore after reload on a phone.
- **M2 Done.** `AudioPlayer.isLoading` is true from the start of a load or refresh until the track is ready or the load fails. `savePlayerState()` keeps the previously saved track and position while it is true. Tests in `player.test.ts` and `app.test.ts`.
- **M3 Done.** `AudioPlayer.resume()` is async and rejects if the browser blocks playback. The play button shows "Cannot resume playback: …", with no unhandled rejection. Tests in `player.test.ts` and `app.test.ts`.
- **M4 Done.** `stop()` uses `removeAttribute('src')` and `load()`, so no audio error event is raised. The test fails on the old code in Chromium and Firefox.
- **B2 Done, except the manual check.** `AuthService.getCredentials(minLifetimeMs)` caches credentials and fetches new ones when they would expire too soon. `S3Browser.presignUrl(key)` asks for at least 15 minutes, signs with its own client, uses the smaller of one hour and the credential lifetime, and returns `{ url, expiresAt }`. `AudioPlayer` schedules the refresh from `expiresAt`: 5 minutes before expiry, halfway for short-lived URLs, never sooner than 5 s. On a playback `error` event it replaces the URL and resumes at the same position, at most twice without progress, then calls `onError`, which `app.ts` shows as "Playback failed: …". Tests in `auth.test.ts`, `s3.test.ts` and `player.test.ts`. Still to check manually: a playback session of over one hour on the real deployment.
- **B5 Done.** `App` keeps a queue with the files of the folder where a track was started. Next, previous and auto-advance follow it, whichever folder is shown. After a reload or sign-in, the folder of the saved track is shown (decision: yes, as suggested) and its files become the queue. Tests in `app.test.ts` and `s3.test.ts`; three of them fail on the old code.
- **B6 Done.** `S3Browser.list()` uses `paginateListObjectsV2` and combines folders and files of all pages. Tests in `s3.test.ts` fake the S3 responses, so they run the real SDK.
- **B2 follow-up.** Only network and source errors replace the URL. Decoding errors, which Firefox reports for a missing audio device, call `onError` at once. Aborted loads are ignored. Found by CI, where the runner has no audio device.
- **B7 Done.** `App.navigate()` numbers each navigation, and `signOut()` counts as one. Results of older ones are ignored. A listing that arrives after sign-out also no longer restores the saved track. Tests in `app.test.ts` fail on the old code.
- **B8 Done.** A failed listing shows "Cannot list …: reason" with a Retry button instead of an empty folder. `AuthService` throws `SessionExpiredError` when there is no session or it cannot be refreshed. The app then shows the login form with "Your session has expired" and keeps the saved player state. Network errors stay on the retry path. Tests in `app.test.ts` and `auth.test.ts`.
- **M7 Done, changed by decision.** All files stay visible. `S3Browser.list()` sets `S3Item.isAudio` for the files with an extension from `AUDIO_EXTENSIONS` in `s3.ts` (ignoring the case), and only those can be played. Other files get a 📄 icon, a muted style, and do nothing on click. They are not in the playback queue, so next and previous skip them. `AUDIO_EXTENSIONS` has the formats that browsers play natively: mp3, m4a, aac, ogg, oga, opus, flac, wav and weba. Support for some of them, e.g. flac or opus, depends on the browser, and playing an unsupported file shows an error. Tests in `s3.test.ts` and `app.test.ts`.
- **C2 Done.** Each row has a `data-key`, and `updatePlayerBar()` toggles the `playing` class on the existing rows instead of rebuilding the list. Test in `app.test.ts` fails on the old code.
- **C3 Done.** Each row has a `<button>`, disabled for files that cannot be played, so tabbing skips them. The playing row has `aria-current`. Previous, play/pause (follows the state), next, seek bar and volume bar have `aria-label`s. A `:focus-visible` outline is added for all controls. Tests in `app.test.ts` use real keyboard input. Not checked: how the new row styles look in a browser.
- **M1 Done.** `pointerdown` starts seeking, `pointerup` and `pointercancel` end it. On `pointerup` the new position is applied before the bar follows the playback again, so the thumb does not jump. `change` still seeks, for the keyboard. Tests in `app.test.ts`, including a real mouse click and the keyboard. Three of them fail on the old code. Not checked: a real touch drag on a phone.
- **S1 Done, except the manual check.** `logout()` already revoked the refresh token through Amplify `signOut()`. New: a test that signing out offline still clears the local session, and `enableTokenRevocation: true` in `infrastructure/lib/auth.ts` with an infrastructure test. Still to check: the stack must be deployed, and the old refresh token must be rejected after sign-out.
- **S2 Done.** `S3Browser` no longer keeps a client, and `AuthService` clears its credential cache on sign-out. The auth test "fetches new credentials after signing out and in" covers it.
- **S3 Done.** Signing out on purpose clears the saved track and position, and keeps the volume. An expired session keeps the state. Tests in `app.test.ts`. The App tests now stop their players after each test, because a running player saved its state into the next test.
- **T3 Done.** The test that matched any stack is replaced by assertions for the password policy and token revocation. There are no response headers yet, so S4 must add that assertion.
- **M8 Done, except the manual check.** `deploy.js` uploads `assets/` with a max-age of one year and `immutable`, then all other files with `no-cache`. It uses `aws s3 cp` instead of `sync`, so every deployment sets the headers. Checked with a stub `aws` command only. Still to check: the response headers after a deployment.
- **S4 Postponed** until `frontend2` is deployed to the bucket root. A trial implementation for `v2/*` was reverted, see the notes under S4.
- **S5 Done, except the manual check.** The minimum password length is 12 instead of 6, the other rules are unchanged. Still to check after deploying the stack: a short password is rejected.
- **S7 In progress.** The root `README.md` lists the app's domain, `http://localhost:5173` and `http://localhost:3000` as allowed origins instead of `*`. The XML example is removed, so the origins are listed only once. The media bucket still allows `*` (checked on 2026-12-10). Still to do: apply the configuration to the bucket, then check listing and playback from the deployed app and from local development.
- **S6 Skipped** for now.
- **C1 Done.** `app.ts` keeps the view switching, navigation, queue and state restore. The rest moved to `login-view.ts`, `browser-view.ts`, `player-bar.ts` (`PlayerBar`, including seeking and notices), `player-state.ts` (storage) and `dom.ts`. No behavior change intended. The tests only changed the import of `fmtTime`. `frontend2/README.md` lists the new files.
- **Second review (2026-12-12), all Open.** B9-B12, M9-M11, S8, S9, C7-C9 come from a code review of `frontend2/src`, `deploy/` and the config files. Lint and typecheck passed at that point. Tests were not run. C4 and C5 were extended, see the table.
- **B9 Done.** `AuthService.logout()` still rejects for its caller when `signOut()` fails, but the internal chain recovers, so the next `logout()` and `login()` run. `App` signs out through a helper that logs a failure instead of leaving an unhandled rejection. The new test in `auth.test.ts` makes the token removal throw once, and fails on the old code in both browsers. The app-level part has no test of its own.
- **B10 Done.** A failed URL refresh is retried after 30 s, at most three times in a row. Then `AudioPlayer.onError` is called and `App` shows "Playback failed: …". A `SessionExpiredError` calls the new `onSessionExpired` at once without retrying, and `App` runs `expireSession()` (login form, saved track kept). The failure counter is reset by a new track and by a successful load. Tests in `player.test.ts` (retries, expired session) and `app.test.ts` (login form during playback) fail on the old code in both browsers.
- **L1 Done.** `log.ts` has `createLog(prefix)` with `info` (`console.log`) and `warn`, and two helpers for times and durations. Messages:
  - `[Auth]`: signed in, signed out, restored the session, and Cognito token refresh and its failure (from the Amplify `Hub` events `tokenRefresh` and `tokenRefresh_failure`). Also each fetch of AWS credentials, with the validity and the reason (none cached, the ID token changed, the cached ones expire too soon), and failures. Using the cache is not logged.
  - `[AudioPlayer]`: each signed URL with the key, validity and reason (new track, restore, scheduled refresh, recovery from a playback error with its number), when the next refresh is due, and failed refreshes with the retry number, giving up and an expired session. This replaces the old plain message.
  - Never logged: tokens, credentials and URLs. Tests check this with real tokens and credentials, and with the URL of the player test.
  - The tests keep `console.log` and `console.warn` quiet (`src/test/setup.ts`) and read the messages with `loggedLines()` (`src/test/logs.ts`). Errors with an error object that were logged before are unchanged.
  - Not checked: the console during a long session on the real deployment. One full test run failed once, right after the new `aws-amplify/utils` import was added, with only 239 of 278 tests run. It did not happen again in seven more runs, also not with a cleared `node_modules/.vite`. The likely cause is Vite optimizing the new dependency during the run, but this is not proven.
- **B11 Done.** `AudioPlayer.restore()` resolves to `true` if the track was loaded, and to `false` if a newer load or `stop()` replaced it. `App` then shows no "Restored" notice, and does not start the paused fallback. A load that fails after it was replaced is no longer an error either, for `play()` and `restore()`. Restore cannot replace a track that the user started, because the newer load always wins (B3). Tests in `player.test.ts` and `app.test.ts` fail on the old code.
- **B12 Done.** `init()` shows the login form only for `SessionExpiredError`. Amplify clears the tokens and returns no session for a rejected refresh token (`NotAuthorizedException`), and throws for network and service errors while keeping the tokens, so the two cases can be told apart. Any other error shows "Cannot check your session: …" with a Retry button, which runs `init()` again, and a "Sign in again" button. `FakeAuthService.restoreSession()` now throws `SessionExpiredError` without a session, like the real service. Two tests in `app.test.ts` fail on the old code. Not checked: a reload in a real offline browser, and how the two buttons look.
- **M9 Done.** `PlayerBar.updateSeekBar()` moves the thumb to 0 when the duration is not valid. That alone was not enough: no `timeupdate` event arrives when a new source is loaded, in Chromium or Firefox, so `AudioPlayer` also reports the `emptied` event of the audio element as a time update. Test in `app.test.ts` loads a missing file after a restore at 25 %, and fails on the old code in both browsers.
- **M10 Done.** The username input has `autocapitalize="none"`, `autocorrect="off"` and `spellcheck="false"`. Test in `app.test.ts` checks the attributes, and fails on the old code. Not checked: a real phone keyboard, because the attributes are only a request to the browser, and some keyboards ignore them.
- **M11 Done.** After a navigation by the user (folder row, breadcrumb, Retry), `App` moves the focus to the first playable or openable row of the new folder, else to the Retry button, else to the current folder in the breadcrumb. Showing the folder after signing in or restoring does not move the focus. Four tests in `app.test.ts` with real keyboard input fail on the old code, one guards against taking the focus on sign-in. Not checked: with a screen reader, which may need an announcement of the new folder (for example an `aria-live` region or a focused heading).
- **S8 Done.** `AuthService` counts sign-outs. `getCredentials()` throws `SessionExpiredError` if the user signed out while it waited for the ID token or for the Identity Pool, so nobody gets the credentials of a signed-out user and nothing is cached for one. Calls that overlap share one running fetch, so the Identity Pool is asked once. A failed fetch is not remembered. Tests in `auth.test.ts` (overlapping calls, sign-out before and during the fetch) fail on the old code. Callers already ignore results of stale navigations and loads, so the error from a sign-out in between does not reach the user.
- **C4 Done, by decision without merging the config files.** Removed the unused `seekTo()`. `clampVolume` is no longer exported, and its tests now go through `AudioPlayer.setVolume()`. `AudioPlayer.duration` returns 0 until the audio element knows the duration, instead of `NaN` (`?? 0` did nothing, because `NaN` is not nullish). Test in `player.test.ts` for the duration. `config.ts` and `environment.ts` are unchanged.
- **C5 Done.** `eslint.config.mjs` enables the rule set `recommended-type-checked-only` of `typescript-eslint` for all `.ts` files, which includes `no-floating-promises` and `no-misused-promises`. The lint script is `eslint .` without `--ext .ts`. The app code had no findings, so none of the `void` promises are hidden failures. All 47 findings were in tests and fakes: 22 unnecessary `!` and `as` (fixed automatically, the typecheck is unchanged), two unsafe `any` values from `JSON.parse` (typed), and `require-await` and `unbound-method`, which are switched off for `*.test.ts` and `src/test/` only, because the fakes implement async interfaces without awaiting and tests patch prototypes with `vi.spyOn`. A throwaway file with a floating promise and an async event handler fails the lint with both rules.
- **C6 Done, with S9.** `frontend2/README.md`: the sections on presigned URLs and credentials are rewritten for the current code (the old text named `URL_EXPIRES_SECONDS` in `player.ts` and an `S3Client` that calls `getCredentials()` as a provider, neither exists any more). New sections on the saved player state (S9: sign-out clears the track, an expired session keeps it on purpose) and the log messages. The dependency list, the file list and the sentence about `it.fails` tests (there are none) are corrected. The root `README.md` has the steps to configure and deploy `frontend2`, and the test browsers in its development section. Not checked: the README steps on a clean machine.
- **C7 Done.** `isAudioFile()` uses one regex, and `.mp3` or `music/.mp3` (hidden files) are not audio. The login forms use `errorMessage()`. The breadcrumb no longer sets `class=""` on the links; `el()` itself is unchanged, because empty attributes like `required=""` are correct. `main.ts` throws a clear error if `#app` is missing. The two UI calls and the notice of `restorePlayerState()` moved to `showRestored()`. Tests in `s3.test.ts` and `app.test.ts`.
- **C8 Skipped** (decision). `build` and `deploy` do not run the tests.
- **C9 Skipped** (decision).
- **T2 Done.** Most of the planned tests came with the bug fixes, so T2 started from the coverage report (Chromium: 97.4 % of lines before, 99.5 % after, 91 % of branches). New: `player-state.test.ts` (damaged or wrongly typed saved data, clamping, unreadable and full storage, saving while loading), `dom.test.ts` (`el()` escapes text, `errorMessage()`), `player-bar.test.ts` (notice timer, a newer notice is not hidden by the older timer), and tests in `app.test.ts` (restore with blocked autoplay, restore of a missing file with and without autoplay, "Playback failed" notice, play/pause button), `player.test.ts` (recoveries are allowed again after progress) and `s3.test.ts` (credentials without expiry). A leak in `app.test.ts` is fixed: the events that `stop()` causes arrive after `localStorage.clear()`, and the app saved its state again into the next test or file. Found when the new `player-state.test.ts` failed in Firefox. Not covered on purpose: `environment.ts` (types only), and `AudioPlayer.resume()` re-arming the refresh timer after a refresh gave up, which needs a long fake-timer scenario. The remaining branch gaps are mostly the log text variants.
- **Next:** nothing is planned. Open: S4 (postponed), S7 (in progress), and the manual checks listed with B2, B4, S1, S5 and M8.

## Order of work

1. **Foundation:** T1
2. **Login:** B1, M6, M5
3. **Player:** B3, B4, M2, M3, M4, then B2, then B5
4. **Browsing:** B6, B7, B8, M7, C2, C3, M1
5. **Sign-out:** S1, S2, S3
6. **Deployment and infrastructure:** T3, M8, S4, S5, S7, S6
7. **Second review fixes:** B9, B10, B11, B12, then M9, M10, M11, S8
8. **Logging:** L1
9. **Cleanup:** C1, C4, C5, C6, C7, C8, C9, S9, T2

---

## Test setup

### T1: Test setup in a real browser
- Use Vitest browser mode with Playwright: add `@vitest/browser-playwright` (same version as `vitest`) and `playwright` as dev dependencies. No `happy-dom` or `jsdom`.
- `vite.config.ts`: enable `test.browser` in headless mode with Chromium and Firefox instances. Run the existing tests there too.
- Use the real DOM, `localStorage` and `<audio>` element. Add a very short audio file as a test fixture, and use a missing or invalid URL for error cases.
- Fake only the AWS side (`AuthService` and `S3Browser`), so tests need no account or network access to AWS. The fake `presignUrl` returns the fixture URL and can be delayed to reproduce races.
- Allow autoplay in the Chromium test instance (`--autoplay-policy=no-user-gesture-required`) and set the matching preference for Firefox. Cover blocked autoplay by making `play()` reject in that one test.
- Collect coverage from the Chromium run only, because the `v8` provider needs Chromium.
- `.github/workflows/build.yml`: run `npx playwright install --with-deps chromium firefox` before the tests.
- WebKit is left out. Add it if you use Safari or iOS, after checking that it runs on your machine.
- **Done when:** a test drives `AudioPlayer` through load, playback and error with a real audio element, locally and in CI.

## Bugs

### B1: First login of a new user hangs
- `auth.ts`: add `newPasswordRequired` to `authenticateUser`. Return a result such as `{ status: 'newPasswordRequired' }` and keep the `CognitoUser` instance.
- Add `completeNewPassword(password)` using `completeNewPasswordChallenge`. Do not send back read-only attributes such as `email_verified`.
- `app.ts`: add a "set new password" view with a confirmation field and show policy errors.
- Handle the other unimplemented challenges with a clear error instead of hanging.
- **Done when:** a newly created user can set a password and reaches the file list.

### B2: Presigned URLs expire early
- `auth.ts`: let callers request credentials with a minimum remaining lifetime, and fetch new ones if the cached ones are too old.
- `s3.ts`: sign with those credentials, set `expiresIn` to the smaller of one hour and the remaining lifetime, and return `{ url, expiresAt }`.
- `player.ts`: schedule the refresh from `expiresAt`. On an audio `error` event, re-sign once and resume at the same position, with a retry limit.
- Check that the refresh delay can never be zero or negative repeatedly, which would cause a refresh loop.
- **Done when:** tests cover short-lived credentials, and a playback session of over one hour works on the real deployment.

### B3: Races between track loads
- `player.ts`: keep a generation counter. Increment it in `loadTrack` and `stop`, and abandon any load or refresh whose generation is outdated after each `await`.
- Merge the duplicated load code in `loadTrack` and `refreshUrl` into one helper.
- Always cancel the existing timer before scheduling a new one.
- **Done when:** tests show that the last selected track wins and nothing plays after `stop()`.

### B4: Waiting for `canplay` can hang
- In the shared helper, wait for `loadedmetadata`, reject on `error`, add a timeout, and remove all listeners afterwards.
- Abort the wait when a newer load starts.
- `app.ts`: show a message when a track cannot be played.
- **Done when:** a missing file produces an error message. Check restore after reload on a phone.

### B5: Next/previous depend on visible folder
- Add a playback queue holding the audio files of the folder where the track was started.
- Use the queue for next, previous and auto-advance.
- On restore, list the parent folder of the saved track to rebuild the queue.
- Decision for you: after a reload, should the browser also open that folder? Suggested: yes.
- **Done when:** playback continues while browsing elsewhere, and next works after a reload.

### B6: Listing stops at 1000 entries
- `s3.ts`: use `paginateListObjectsV2` and combine files and folders from all pages.
- **Done when:** a test with two fake pages returns both.

### B7: Stale listing overwrites newer one
- `app.ts`: number each navigation and ignore results from older ones, including after sign-out.
- **Done when:** a test with out-of-order responses shows the latest folder.

### B8: Listing errors look like empty folders
- Add an `error` field to the browser state, with a message and a retry button.
- Return to the login view if the session cannot be refreshed. Keep network errors on the retry path.
- **Done when:** a rejected listing shows an error, and an expired session shows the login form.

## Security

### S1: Sign-out keeps refresh token valid
- `auth.ts`: load the session, then call `signOut` with a callback so the token is revoked. Clear local data even if revocation fails, for example when offline.
- `infrastructure/lib/auth.ts`: set `enableTokenRevocation: true` explicitly.
- Limit: temporary AWS credentials and presigned URLs already issued stay valid until they expire.
- **Done when:** the old refresh token is rejected after sign-out.

### S2: S3 client keeps credentials after sign-out
- Recreate the `S3Client` on logout, or call `location.reload()` after sign-out. The reload is simpler and clears all memory state.
- **Done when:** signing in as a second user fetches new credentials.

### S3: Player state survives sign-out
- Remove the stored state on explicit sign-out, keeping the volume.
- Alternative if you want to resume after signing in again: store the state per username.
- Keep the state when a session merely expires.
- **Done when:** a second user does not see the first user's track.

### S4: No CSP or security headers
**Postponed** until `frontend2` is deployed to the bucket root and replaces the old frontend. Then no separate `v2/*` behavior is needed, and the old frontend cannot break. Moving to the root is not part of this plan yet.

- `infrastructure/lib/static-content.ts`: add a `ResponseHeadersPolicy` with HSTS, `X-Content-Type-Options`, frame protection, referrer policy and CSP, and apply it to the default behavior.
- Add assertions for the headers to the infrastructure tests.
- This CSP worked with the built app in Chromium and Firefox, with faked AWS responses:
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' https://cognito-idp.<region>.amazonaws.com https://cognito-identity.<region>.amazonaws.com https://<bucket>.s3.<region>.amazonaws.com; media-src https://<bucket>.s3.<region>.amazonaws.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
- For a bucket with a dot in its name, the AWS SDK uses `https://s3.<region>.amazonaws.com/<bucket>/` instead. Handle this only if such buckets must be supported.
- **Done when:** login, listing and playback work with no CSP violations in the browser console.

### S5: Weak password policy
- Raise `minimumLength` to at least 12 in `infrastructure/lib/auth.ts`.
- Existing passwords keep working. The rule applies when a password is set.
- **Done when:** the stack is deployed and a short password is rejected.

### S6: MFA is off
- Set MFA to optional with authenticator apps.
- Both frontends need to handle the code prompt at login, and users need a way to enroll. Enrollment is most of the work.
- Check that the old frontend still works for enrolled users.

### S7: CORS allows any origin
- Update the README CORS examples to list your domain and `http://localhost:5173`, then apply it to the media bucket manually.
- Keep the old frontend's local development origin if you still use it.
- **Done when:** listing and playback work from both origins.

### B9: A failed sign-out breaks all later sign-ins
- `auth.ts`, `logout()`: `this.signingOut = this.signingOut.then(() => signOut())` stays rejected after one failure. Every later `logout()` and `login()` then rejects at once.
- Catch the error inside the chain and log it, so the chain always recovers. Local data must still be cleared.
- `app.ts`: `void this.auth.logout()` in `signOut()` and in the cancel handler also leaves an unhandled rejection. Handle it there too.
- **Done when:** a test where `signOut()` rejects once shows that the next login works and no unhandled rejection occurs.

### B10: Failed URL refresh retries forever, session expiry not noticed
- `player.ts`, `refreshUrl()`: the retry every 30 s has no limit and never calls `onError`.
- Limit the retries and call `onError` when they are used up.
- Report `SessionExpiredError` through a separate callback, and let `App` call `expireSession()`.
- **Done when:** a test where `presignUrl` rejects with `SessionExpiredError` shows the login form, and one with a network error stops after the limit.

### B11: Restore overwrites or misreports a track the user just started
- `app.ts`, `restorePlayerState()`: if the user starts a track while `restore()` presigns, the restore becomes stale and returns normally. The app then shows "Restored at …" for a track that was not restored.
- Let `loadTrack` report that it was superseded, or compare `currentTrackKey` after the `await`. Show no notice in that case.
- **Done when:** a test with a delayed restore and a click on a track shows the clicked track and no restore notice.

### B12: Reload while offline looks like a logout
- `app.ts`, `init()`: every error from `restoreSession()`, including network errors, goes to the login form without a message.
- Only `SessionExpiredError` should do that. Other errors should show a message with a retry button.
- **Done when:** a test with a rejected `restoreSession()` (network error) shows a retry, and one with `SessionExpiredError` shows the login form.

### S8: Credentials race after sign-out, duplicate credential fetches
- `auth.ts`, `getCredentials()`: `getIdToken()` is awaited, `logout()` runs, then the old token recreates `credProvider` and the cached credentials for the signed-out user. Take a session counter before the `await` and compare it afterwards.
- Concurrent calls each fetch from the Identity Pool. Cache the promise of the running fetch.
- **Done when:** tests show that a call that overlaps a sign-out leaves no cached credentials, and that two concurrent calls fetch once.

### S9: Saved track stays in `localStorage` after session expiry
- This is on purpose (S3), so that the next sign-in resumes. Another user of the same browser can see the track key, though.
- Document it in `frontend2/README.md`. No code change planned.

### L1: Log messages when tokens, credentials and signed URLs are refreshed
- Today only `AudioPlayer.refreshUrl()` logs ("Refreshing presigned URL for …"). Failures are logged by the player and the app, but successes and the other refreshes are not.
- Log with one prefix per class, like the existing `[AudioPlayer]` and `[App]`, so the browser console can be filtered. Use `console.log` for normal refreshes, and `console.warn` or `console.error` for failures and retries.
- **Cognito tokens (`auth.ts`):** listen to the Amplify `Hub` channel `auth` for `tokenRefresh` and `tokenRefresh_failure`, and log both. Log when a session is restored or ends (sign-in, sign-out, session expired).
- **AWS credentials (`auth.ts`, `getCredentials()`):** log when new credentials are fetched from the Identity Pool, with the reason (none cached, ID token changed, cached ones too short-lived) and the expiry time. Do not log when the cache is used.
- **Presigned URLs (`s3.ts`, `player.ts`):** log each new URL with the key, its expiry time and the reason (first load, scheduled refresh, recovery after a playback error, retry after a failed refresh). Also log the scheduled refresh time and each retry with its number, e.g. "retry 2 of 3". Replace the current plain message.
- **Never log secrets:** no tokens, no credentials (access key, secret key, session token) and no presigned URLs, because the URL contains the signature. Log the S3 key, expiry times and counts only.
- Put the format into one small helper, so that all messages look alike, e.g. a timestamp-free line such as `[Auth] Fetched new AWS credentials (expire at 14:32:10, reason: token changed)`. The browser adds the time itself.
- Check that the tests stay quiet: spy on `console` in the tests that expect a message, and keep it silent in the others.
- **Done when:** a long playback session shows a log line for each token, credential and URL refresh, including failures and retries, and a test checks that no secret or URL appears in any message.

## Smaller bugs

| ID | Change | Done when |
|----|--------|-----------|--------|
| M1 | Reset `isSeeking` on `pointerup` and `pointercancel`, and seek on `change`. Make sure resetting does not move the thumb before `change` fires. | Clicking the thumb does not freeze the bar. |
| M2 | Do not save position while a track is loading. | Reloading during a load keeps the old position. |
| M3 | Catch rejections from `resume()` and show a message. | No unhandled rejection in the console. |
| M4 | Use `removeAttribute('src')` and `load()` in `stop()`. | Sign-out raises no audio error. |
| M5 | Call `render()` at the start of `init()`. | "Loading…" appears during restore. |
| M6 | Update the error message in place, keeping the username. Separate login errors from restore errors. | Username stays after a wrong password. |
| M7 | Play only audio extensions (`mp3`, plus any others you store). Other files stay visible, but are not playable. (Changed from hiding them.) | Cover images and text files cannot be played, and are not in the queue. |
| M8 | `deploy.js`: upload hashed assets with a long `max-age` and `immutable`, and `index.html` with `no-cache`. | Response headers show both values. |
| M9 | `player-bar.ts`, `updateSeekBar()`: reset the seek bar to 0 when the duration is not valid, e.g. while a new track loads. | The thumb is at 0 after changing the track. |
| M10 | `login-view.ts`: add `autocapitalize="none"`, `autocorrect="off"` and `spellcheck="false"` to the username input. Cognito usernames are case-sensitive. | The first letter is not capitalised on a phone. |
| M11 | `browser-view.ts`: after a navigation, move focus to the new list or the breadcrumb, because `replaceChildren` drops it to `<body>`. | Keyboard users keep their place after opening a folder. |

## Code style and maintenance

| ID | Change |
|----|--------|--------|
| C1 | Split `app.ts` into login view, browser view, player bar, state storage and DOM helpers. Do this after the behavior fixes. |
| C2 | Toggle the `playing` class on existing rows instead of rebuilding the list. |
| C3 | Put a `<button>` inside each list row, add `aria-label`s to the controls and seek bar, and keep a visible focus style. |
| C4 | Remove `seekTo()`, the unused export of `clampVolume`, and fix `duration ?? 0` (`NaN` is not nullish, use `Number.isFinite`). `config.ts` and `environment.ts` stay as they are (decision), because merging them would change the config file format used in CI and your private branch. |
| C5 | Enable type-aware `typescript-eslint` rules, including `no-floating-promises`. Drop `--ext .ts`. These rules would also catch the unhandled promises in B9 and B11. |
| C7 | `isAudioFile()`: replace the `includes('.')` guard with one regex, which also stops `.mp3` hidden files from counting. Use `errorMessage()` instead of `(err as Error).message` in `login-view.ts`. Do not set empty attributes such as `class=""` in `el()`. Check the element in `main.ts` instead of `getElementById('app')!`. Extract the repeated UI calls in `restorePlayerState()` into a helper. |
| C8 | `package.json`: let `build` or `deploy` run the tests, so a deploy cannot ship with failing tests. |
| C9 | `browser-view.ts` or `s3.ts`: sort the files with `localeCompare(…, undefined, { numeric: true })`, so `track2` comes before `track10`. |
| C6 | `frontend2/README.md`: correct the class name and the credential caching description. Root `README.md`: add the `frontend2` configuration steps. |

## Quality

### T2: Broader test coverage
- Add tests for `AuthService`, `S3Browser.list`, state persistence and the main `App` flows. Tests for each bug fix belong to that fix.

### T3: Infrastructure test checks nothing
- `infrastructure/test/infrastructure.test.ts` only matches `"Resources": {}`, which any stack satisfies.
- Replace it with assertions for the password policy, token revocation and response headers.

## Checks for every change
- `npm run test:coverage` and `npm run build` in `frontend2`. Tests run in real browsers (T1), which need `npx playwright install chromium firefox` once per machine.
- `npm run cdk synth` and `npm test` in `infrastructure` for infrastructure changes.
- Manual check on the deployed `v2/` app for login, playback and restore. Infrastructure changes also need a check of the old frontend.
