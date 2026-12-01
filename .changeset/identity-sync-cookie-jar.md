---
"@directorkit/identity": patch
---

Read the cookie jar synchronously. `reloadCookie()` and `reloadExpiryCookie()` now copy
`document.cookie` into the marker refs before they return, so a sibling tab's renewal is seen
on browsers that fire no cookie-store events (Safari, Firefox). The three shared cookie refs are
created `readonly`, so assigning one never writes a host-only cookie beside the server's
`Domain=` cookie; `clearToken()` expires the three markers through `document.cookie` instead.
New: `readJarCookie` and `parseAccessTokenCookie` (tier 0), and `accessCookie` and
`adoptSharedExpiry()` on the session store.
