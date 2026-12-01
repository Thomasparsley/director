---
"@directorkit/identity": minor
---

A page load with a live access token no longer renews it at once. The layer kept the
token's expiry only in memory, from the `refreshAfter` of the last login or refresh, so
after a reload it did not know it and renewed a few seconds after start — in every open
tab.

**`cookies.accessTokenExpiry`** (default `acc_tkn_exp`) names a JS-readable cookie the
backend sets to the access token's expiry in epoch milliseconds. The layer reads it first,
ahead of `refreshAfter`, so the renewal is scheduled for `expiry - refreshLeadMs` from the
first paint. Right before a timer-driven refresh it re-reads the cookie, and when another
tab has already renewed — the expiry moved forward out of the lead window — it reschedules
instead of rotating the token a second time.

A missing or unparsable cookie behaves exactly as before, and the timing options apply
unchanged. The value must be milliseconds, not seconds.
