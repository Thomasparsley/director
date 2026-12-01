---
"@directorkit/identity": minor
---

One token exchange per browser profile. A forced refresh and a session recovery now run under a
Web Lock (`directorkit.identity:identity:token-exchange`), so with several tabs open the refresh
token is spent once instead of once per tab. A tab that queued behind a sibling re-reads the
cookie jar and, when the expiry cookie is in the future and strictly newer than the one it saw
before queueing, adopts it and sends no request; a recovery adopts once an access token is
present. Without `navigator.locks` the exchange runs directly, and against a backend that sets no
`acc_tkn_exp` the tabs are serialised but each still sends its own request. New (tier 0):
`createCrossTabExchange`, `browserLockManager` and `identityLockName`, and an optional `crossTab`
dependency on `createIdentitySession` whose default changes nothing.
