---
"@directorkit/identity": minor
---

An opt-in 401 split for token refresh. `makeIdentityApiClient(baseUrl, { refreshRefusals })` takes
the backend's codes for "the refresh cookie matched no session" (`stale`) and "the browser sent no
refresh cookie" (`missing`), with `readCode` defaulting to a problem-details `code` member, and
reports them as the new `RefreshErrorResults.Stale` and `Missing`. The session retries either once,
taking the lock again so sibling tabs get a turn in between, and adopts instead of retrying when a
sibling renewed the token meanwhile. Only a second `Stale` ends the session: it awaits
`api.sendLogoutRequest()` inside the lock so the server drops the dead `Domain=` cookie, then the
refresh settles `Expired(RefreshRejected)` and a recovery returns `Rejected` with the cookies
cleared. A `Missing` never logs out or clears anything: a final one settles `Expired(RefreshRejected)` with the markers kept. Without `refreshRefusals` every 401 stays `Unauthorized` and
nothing changes. The README gains a "401 refusals" section.
