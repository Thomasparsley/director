# @directorkit/identity

Session/auth state for Nuxt apps, as a logic-only Nuxt layer: one owner of session
state (status, user, token expiry) with pure, dependency-injected logic around it —
a session state machine, an expiry-scheduled token lifecycle with wake resync, an
idle keep-alive controller, and transport-level auth recovery.

The layer never assumes a backend. Every app supplies its own transport through the
**`IdentityApi` interface**, a plain object it passes in — REST, GraphQL or an in-browser mock all
plug in the same way. It ships **no components, middlewares or forms**: it holds
state; painting login forms and dialogs is the consuming app's job (the same trade as
`@directorkit/dialogs`, see ADR-0017/ADR-0019).

## Install

Add the layer to the app's `extends` (and its package to the dependencies):

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ["@directorkit/identity"],
});
```

**Extending the layer does nothing until the app adds its own plugin file.** The layer registers
no plugin: the app writes `app/plugins/identity.ts` (below), and that file is what builds the
instance and boots the session. Without it `useIdentity()` throws `IdentityInstanceMissingError`.

## Add the plugin

Configuration is **values the app passes in**: an `IdentityOptions` object, normalised by
`resolveIdentityOptions(options)` (tier 0, no Nuxt import). Only `api` is required;
everything else has defaults. The app's plugin file is a literal `defineNuxtPlugin` whose `setup`
is `identityPluginSetup(options)` (from `app/kit/nuxt`): it resolves the options, builds
the instance with `createIdentity`, bootstraps its session and provides it.

```ts
// app/plugins/identity.ts
import { LoginErrorResults } from "#layers/director-identity/app/kit/errors";
import { identityPluginSetup } from "#layers/director-identity/app/kit/nuxt";
import { makeIdentityApiClient } from "#layers/director-identity/app/kit/transport";

export default defineNuxtPlugin({
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  // dependsOn: ["gqlClient"], // identity after the app's GraphQL client
  setup: identityPluginSetup({
    // REQUIRED — how this app talks to its identity backend. A plain object, not a factory;
    // the logger the REST client takes is yours to pass in.
    api: {
      // The shipped REST client covers /login, /token-refresh and /logout…
      ...makeIdentityApiClient(identityApiUrl, { logger: makeMyLogger("Identity:Api") }),
      // …and the app writes only the "who am I" call, in whatever transport it uses.
      fetchUser: async () => {
        const me = await fetchMeSomehow(); // placeholder: REST, GraphQL, anything
        return me
          ? { success: true, value: me }
          : { success: false, error: LoginErrorResults.FailedToFetchMe };
      },
    },
  }),
});
```

(`identityApiUrl`, `makeMyLogger` and `fetchMeSomehow` are placeholders for your own.)

**Write the `defineNuxtPlugin({ ... })` call yourself, with `name`, `enforce`, `dependsOn` and
`parallel` as literals.** Nuxt reads those four out of the source at build time and only from a
literal `defineNuxtPlugin(...)` call; a helper that wrapped the call would lose them (the plugin
would run at order 0 instead of `pre`). The layer therefore ships only the `setup`.

`identityPluginSetup(options, setupOptions?)`:

| Setup option | Default | Meaning |
| --- | --- | --- |
| `instanceName` | `"identity"` | The instance's name (it wins over `options.name`); see Named instances. For a named instance use the plugin `name: "identityInstance:<instanceName>"`, so two identity plugins never share a name |
| `skipBootstrap` | none | `() => boolean`, checked once when the plugin runs. On `true` the instance is built and provided but its session is not bootstrapped (a parked request, a tenant still resolving) |

The plugin metadata is yours, and the defaults are the ones above: `name` `"identityInstance"`,
`enforce` `"pre"`, `parallel` `true`. List plugins identity must follow in `dependsOn` (the GraphQL
client, or the plugin that resolves a tenant). A plugin that calls `useIdentity()` in its own setup
needs `dependsOn: ["identityInstance"]`.

`options` may also be a function `(nuxtApp) => IdentityOptions`, for options that need the Nuxt
app (runtime config, a client an earlier plugin provided). To keep the options in
`app.config` instead, read them yourself with the opt-in
`resolveIdentityOptionsFromAppConfig(name?)`, the one module that calls `useAppConfig()`, and
type the entry with `satisfies IdentityOptions` (the layer deliberately does not augment
`nuxt/schema` — a layer ships raw source, and augmentation does not survive being compiled by the
consumer's program).

The bootstrap policy `identityPluginSetup` applies is exported on its own, for an app that
writes its own plugin: `bootstrapIdentityOnServer(instance, store)` and
`bootstrapIdentityOnClient(instance, nuxtApp)` (both from `app/kit/nuxt`).

### The `IdentityApi` interface

Your `api` object must have these four operations (see
`app/types/identityApi.ts` for the exact signatures):

| Operation | Purpose |
| --- | --- |
| `sendLoginRequest(credentials)` | Exchange credentials for a session; may answer `OK` or `MFA_REQUIRED` |
| `sendRefreshAccessTokenRequest()` | Renew the access token; `Unauthorized` means the session is dead |
| `sendLogoutRequest()` | Kill the session server-side |
| `fetchUser()` | Load the currently-authenticated user (the "me" call) |

A backend that follows the default REST contract (`/login`, `/token-refresh`,
`/logout`; httpOnly tokens plus JS-readable `has_acc_tkn` / `has_rfrsh_tkn` marker
cookies, and optionally an `acc_tkn_exp` expiry cookie — see below) gets the first three for free from `makeIdentityApiClient` — spread it as
above. A backend with a different shape implements the interface from scratch; the
session state machine only ever calls these four operations.

### Optional configuration

```ts
identity: {
  api: /* … */,

  // MFA / step-up challenge flows (createIdentityChallenge needs it).
  // makeIdentityChallengeApiClient ships the default /challenge/* REST client.
  challengeApi: makeIdentityChallengeApiClient(identityApiUrl, { logger: makeMyLogger("Identity:ChallengeApi") }),

  // Timing overrides, merged over defaultIdentityTiming (all values in ms):
  // refreshLeadMs, refreshMinDelayMs, refreshMaxRetries, refreshRetryBaseMs,
  // idleAfterMs, keepAliveCountdownMs, keepAliveSafetyMarginMs, requestTimeoutMs.
  timing: { idleAfterMs: 5 * 60_000 },

  // JS-readable cookie names, if the backend uses different ones (these are the defaults).
  cookies: {
    hasAccessToken: "has_acc_tkn",
    hasRefreshToken: "has_rfrsh_tkn",
    accessTokenExpiry: "acc_tkn_exp", // the access token's expiry, epoch ms
  },

  // Where permissions live on YOUR user shape (see "Permissions" below).
  permissions: {
    hasFullAccess: user => user.role.hasFullAccess,
    permissionsOf: user => user.role.permissions,
  },

  // One logger per scope; identity is silent without it.
  logger: scope => makeMyLogger(scope),

  // The cross-tab token exchange: the Web Lock's name (it defaults to identityLockName(name))
  // and which lock manager to use — `false` runs the exchange without a lock.
  crossTab: { lockName: "my-app:token-exchange" },
} satisfies IdentityOptions,
```

### Declare your user type

The layer stores the user opaquely; declare its real shape by augmenting the
`IdentityUser` interface:

```ts
// app/types/identityUser.d.ts
declare module "#layers/director-identity/app/kit/session" {
  interface IdentityUser {
    name: string
    email: string
  }
}

export {};
```

### Named instances

An app can hold more than one instance: an impersonation session beside the user's own, a second
backend, two in one test file. Give each its own `name` (default `"identity"`) and every per-app
key derives from it, so two names share no state, no cookie ref, no memo and no lock:

```ts
const bearer = createIdentity(resolveIdentityOptions({ name: "bearer", api, cookies: bearerCookies }));
// ...provide it on the Nuxt app (a plugin: setup: identityPluginSetup(options, { instanceName: "bearer" })) or to a
// component subtree (provideIdentity(bearer, "bearer"))
const identity = useIdentity("bearer");
const typed = useIdentity<MyBearerUser>("bearer"); // another user shape
```

| Key | Default name (`"identity"`, unchanged from 0.5) | Named instance |
| --- | --- | --- |
| Nuxt app property | `$identityInstance` | `$identityInstance:<name>` |
| session memo | `$__identitySession` | `$__identity:<name>:session` |
| cookie ref memo | `$__identityCookieRefs` | `$__identity:<name>:cookie:<cookieName>` |
| SSR payload (`useState`) | `identity-session` | `identity-session:<name>` |
| cross-tab lock | `identityLockName()` | `identityLockName(<name>)` |

`useIdentity(name?)` resolves the instance `provideIdentity` published to the component subtree,
then the named instance on the Nuxt app (route middleware has no component context), and throws
for a name it cannot find; it never hands back the default in place of a missing name.
`useIdentityRelogin(handler, name?)` and `useIdentityKeepAlive(options, name?)` take the same
optional name.

In dev, building a second instance on the default cookie names warns (it does not throw): the
cookies are one login in the browser, so logging out of one expires the cookies the other is still
reading. Give each instance its own `cookies`.

**Two instances that deliberately share one refresh cookie must pass the same
`crossTab.lockName`**, or their token exchanges will not wait on each other and will race to
rotate the same token. Instances with their own cookies need nothing: their locks differ by name.

## The kit surface

Everything the layer offers is exported from seven barrels under `app/kit/`, plus an index:

| Barrel | Holds | Imports Nuxt? |
| --- | --- | --- |
| `app/kit/session` | the state machine, token lifecycle, keep-alive controller, auth recovery, cross-tab exchange, store contract and the three token adapters, session types | no |
| `app/kit/permissions` | the permission walkers | no |
| `app/kit/transport` | the request helper, the three REST clients, the API contracts, `HttpStatusCode` | no |
| `app/kit/challenge` | `runStepUp` and its types | no |
| `app/kit/errors` | the result vocabularies (`LoginErrorResults`, `RefreshErrorResults`, `ChallengeErrors`, `PasskeyErrorResults`) | no |
| `app/kit/config` | `IdentityOptions`, `resolveIdentityOptions`, the resolved type | no |
| `app/kit/nuxt` | the assembly (`createIdentity`, `createIdentityInstance`, `identityPluginSetup`), the Nuxt cookie jar and store, the blocks that need the Nuxt app, `useIdentity`, `useIdentityRelogin`, `useIdentityKeepAlive` | yes |
| `app/kit/index` | every barrel except `app/kit/nuxt` | no |

Import as `#layers/director-identity/app/kit/<barrel>`. `app/kit/index` and the five barrels
besides `nuxt` import nothing from Nuxt, `#app` or `@simplewebauthn/browser`, so a unit spec, a
worker or a non-Nuxt project can use them; a spec holds that.

**Paths outside `app/kit/**` are unsupported and free to move**, with one exception:
`#layers/director-identity/transports/passkey` (see Passkeys). The auto-imported composables
(`app/composables/**`) keep working as auto-imports. The playground imports identity from
`app/kit/**` and that one path only, and a spec greps for it.

## Use it

Your plugin creates one identity instance per app and provides it; read it anywhere
with the auto-imported `useIdentity()`:

The instance answers three questions, and groups its members by which one — `viewer`
(who is asking), `permissions` (what they may do) and `session` (how that answer is
reached and kept) — plus `login`/`logout`, which sit flat because they are the verbs a
person performs rather than things that happen to them.

```vue
<script setup lang="ts">
const identity = useIdentity();

// Destructure OUT of a group. In a component you must: Vue unwraps only top-level
// refs from `<script setup>`, so a `viewer.isAuthorized` reaching the template would
// render the ref object rather than the boolean.
const { user, isAuthorized, isSessionSettled } = identity.viewer;
const { hasPermission } = identity.permissions;

// Log in / out
const result = await identity.login(buildLoginCredentials(usernameOrEmail, password));
if (result.success && result.value.status === "MFA_REQUIRED") {
  // drive your MFA dialog, then complete via createIdentityChallenge()
}
await identity.logout();
</script>
```

What the instance gives you:

| Member | What it does |
| --- | --- |
| `viewer.user`, `viewer.isAuthorized` | Reactive views over the session store |
| `viewer.isSessionSettled` | `false` while the session is still `unknown` — see [Three states, not two](#three-states-not-two) |
| `permissions.hasPermission(arg)`, `permissions.useHasPermission(arg)`, `permissions.hasFullAccess` | Permission checks (see below) |
| `login(credentials)` | Login flow; resolves `OK`, `ALREADY_AUTHORIZED` or `MFA_REQUIRED` |
| `logout()` | Logs out server-side and clears local state unconditionally |
| `session.status`, `session.expiredReason`, `session.isSettled` | The state machine's own view |
| `session.whenSettled()` | Resolves once the session is no longer `unknown` — await this in route guards |
| `session.bootstrap()` | Resolves the initial session (single-flight; the plugin you defined already calls it) |
| `session.fetchMe()` / `session.refetchMe()` | (Re)load the current user into the store |
| `session.recoverAuth()` | Wire into your data layer's auth-error hook (401 interceptor, GraphQL auth exchange) |
| `session.relogin` | The re-login coordinator behind `useIdentityRelogin()` (see below) |
| `session.keepAlive`, `session.lifecycle` | The keep-alive host (only when the options opt in) and the renewal timer |

Compare `SessionStatuses.Authenticated` and friends rather than the bare strings —
`session/types.ts` exports a const object per state field (`SessionStatuses`,
`SessionExpiredReasons`, `SessionRecoveryOutcomes`), so a typo is a compile error
instead of a comparison that is quietly always false.

Session bootstrap is automatic once your plugin is in place (unless it sets `skipBootstrap`): on the server the plugin settles the session from the
incoming marker cookies before rendering; on the client it recovers "browser
restarted, refresh cookie still present" sessions and retries fetches that failed
during SSR. Silent token renewal runs while the session is authorized — scheduled by
absolute expiry, resynced on tab wake — and pauses when it is not.

A tab that comes back to a dead access token (the phone-in-pocket case: timers do not
run while the browser is suspended) does not settle as expired on the spot. The wake
resync trades the refresh cookie for a new access token first, and only a backend that
refuses the exchange ends the session — with `wake-recovery-failed` rather than
`wake-expired`, so an app can tell the two apart. A network failure ends nothing: the
session is left as it is and the next wake event tries again.

### The expiry cookie

The renewal timer needs the access token's expiry. A login or refresh body carries it
(`refreshAfter`), but that lives in memory: after a reload the layer would not know it,
and so would renew a few seconds after every page load — in every open tab. A backend
that also sets a JS-readable (non-httpOnly) cookie holding the expiry as **epoch
milliseconds** fixes that:

```http
Set-Cookie: acc_tkn_exp=1764600000000; Path=/; SameSite=Lax
```

- **Cookie first.** The session's effective expiry (what the renewal timer and the
  keep-alive countdown run from) is the cookie's value whenever it parses, and the last
  `refreshAfter` only when it does not. A page load with a live token therefore schedules
  its renewal for `expiry - refreshLeadMs` instead of renewing at once.
- **Re-read before renewing.** Right before a timer-driven refresh the layer re-reads the
  cookie. If another tab already renewed — the cookie now shows a later expiry that is not
  yet inside the lead window — this tab reschedules from it instead of rotating the token
  a second time. A wake resync re-reads it too; only the keep-alive dialog's "stay
  signed in" forces a refresh regardless.
- **Missing or unparsable is harmless.** No cookie, an empty one, or anything other than
  a positive whole number of milliseconds behaves exactly as a backend without the cookie
  always has. `refreshLeadMs`, `refreshMinDelayMs` and the retry options apply unchanged.
- **Logout and expiry clear it** along with the marker cookies, so a stale value cannot
  outlive the token it described.

The name defaults to `acc_tkn_exp`; set `cookies.accessTokenExpiry` if your backend uses
another one. The value must be milliseconds, not seconds — a seconds value parses as a
date in 1970, reads as long expired, and sends every wake through session recovery.

### Many tabs

Refresh tokens rotate, so every exchange spends the token once. A forced refresh (the
keep-alive dialog's "stay signed in", auth recovery), a wake resync and a session recovery
would each do that once **per open tab**, and one rotation that races or loses its cookie
kills the session for all of them. The layer therefore runs every exchange under a Web Lock,
`directorkit.identity:identity:token-exchange`, so the tabs of one browser profile take turns:

- **Adopt, do not repeat.** A tab that queued behind a sibling re-reads the cookie jar once it
  holds the lock. If the expiry cookie is now in the future **and strictly newer** than the one
  it saw before queueing, the sibling already renewed: the tab adopts that expiry and sends no
  request. A recovery adopts as soon as a usable access token is present, with the same
  `Recovered` outcome as if it had traded the token itself.
- **A forced refresh nobody advanced still goes out.** The comparison is against the jar as it
  was before queueing, so an expiry far in the future, or an old sibling refresh a stale ref
  missed, is not mistaken for a new one.
- **Adoption needs the expiry cookie** (see above). Against a backend that sets no
  `acc_tkn_exp` the lock still serialises the exchanges, but each tab then sends its own
  request, one after another.
- **No Web Locks, no lock.** Where `navigator.locks` does not exist (old browsers, insecure
  origins, the server) the exchange runs directly, exactly as before.
- **Per origin.** Locks, like cookies, are scoped to the origin: `example.com` and
  `www.example.com` do not share one, and the layer does not try to bridge them.

If you build on the tier-0 pieces instead of the Nuxt wiring: `createCrossTabExchange`,
`browserLockManager` and `identityLockName` live in `app/session/crossTabExchange.ts`, and
`createIdentitySession` takes the exchange as `crossTab` (the default runs everything directly).
`runExclusive` is **not re-entrant**: no exchange may call another from inside the lock, or it
queues behind itself and never settles.

### 401 refusals

By default every 401 from `/token-refresh` means "the session is dead": the session clears the
markers and settles as `Expired(RefreshRejected)`. A backend that can say *why* it refused lets
the layer tell that apart from "this request could not be matched", which a sibling tab's
rotation or a browser that left the refresh cookie off the request can cause without any session
having died. Opt in by naming the codes:

```ts
makeIdentityApiClient(baseUrl, {
  refreshRefusals: {
    stale: "refresh_token_stale",
    missing: "refresh_token_missing",
    // optional; the default reads a problem-details `code` member
    readCode: body => (body as { code?: string } | null)?.code,
  },
});
```

| `RefreshErrorResults` | Means | Refresh path | Recovery path |
| --- | --- | --- | --- |
| `Unauthorized` | The session is dead (or the code is unknown, or `refreshRefusals` is not set). | Settles `Expired(RefreshRejected)` at once. | `Rejected` at once. |
| `Stale` | The refresh cookie matched no session; nothing was deleted. | Retried once. A second `Stale` awaits `api.sendLogoutRequest()` inside the lock, then settles `Expired(RefreshRejected)`. | Retried once. A second `Stale` logs out inside the lock, clears the cookies and returns `Rejected`. |
| `Missing` | The browser sent no refresh cookie (a known WebKit bug). | Retried once. A second `Missing` settles `Expired(RefreshRejected)`; **the markers are not cleared and no logout request is sent.** | Retried once. A second `Missing` returns `Rejected`; **nothing is cleared and no logout request is sent.** |
| `FailedToSendRequest`, `FailedToRefresh` | The server was not reached, or answered something unusable. | Throws, so the refresh loop's backoff engages. Never retried here. | `Unreachable`. |

How the retry runs:

- **The lock is let go in between.** The retry takes the Web Lock again as a separate hold, so
  tabs queued behind this one get a turn first. If one of them renewed the token meanwhile, the
  retry adopts that expiry (a recovery adopts a usable access token) instead of sending.
- **At most two requests per exchange**, and a logout only after the final `Stale`. It runs
  inside the lock so the server deletes the dead `Domain=` cookie before a re-login in another
  tab can set new ones.
- **Fails safe.** A backend whose codes differ from the configured ones gets the old behaviour,
  because an unknown code stays `Unauthorized`.

### Three states, not two

`isAuthorized` answers "is this a logged-in user?", and answers `false` for BOTH "no"
and "not known yet". Chrome that renders a logged-out state must not take that `false`
at face value.

An access token typically dies in minutes while the refresh cookie lives for days, so
the ordinary returning visitor arrives carrying the refresh marker alone. The server
deliberately will not spend it — the exchange rotates the token, and only the browser
owns the cookie jar the successor must land in — so the page is server-rendered with
the session still `unknown`. A header that trusted `isAuthorized` there paints "Sign
in" at someone who was logged in the whole time, then swaps in their avatar once
hydration corrects it.

Branch on `viewer.isSessionSettled` and hold a neutral placeholder in the avatar's own
footprint while the session is undecided: nothing is claimed, and nothing reflows when
the answer lands.

```vue
<template>
  <span v-if="!isSessionSettled" class="avatar-placeholder" />
  <UserMenu v-else-if="isAuthorized" :user="user" />
  <SignInLink v-else />
</template>
```

### Answer versus silence

Your `fetchUser` reports failure as a `LoginResult`, and **the code you choose decides
what the server is allowed to conclude**:

- `IsNotAuthorizedForUserData` (and `InvalidCredentials`) mean the API *answered*, and
  the answer is "this request identifies nobody". That settles the session `anonymous`
  — during SSR too, because it is a verdict.
- **Every other code** means no answer arrived: the backend was unreachable, the
  request timed out, the body would not parse. Nothing was learned, so SSR leaves the
  session `unknown` and the browser asks again after hydration.

Collapsing the two is what makes a stale token and an unreachable backend
indistinguishable — one settles a logged-out shell over a live session, the other
leaves the placeholder up for ever. If your "me" call cannot answer at all in a given
context, say `ServerUnavailable`; save `IsNotAuthorizedForUserData` for a real refusal.

### Why a login failed

Every login-family call resolves to a `LoginResult`, whose failed arm is a
`LoginFailure`: the `LoginErrorResults` code, plus whatever detail the server sent
beside it.

```ts
const result = await identity.login(credentials);
if (!result.success) {
  switch (result.error) {
    case LoginErrorResults.InvalidCredentials: return t("wrongPassword");
    // Two different limiters, two different sentences — the second can refuse a *first*
    // attempt, so "too many login attempts" would be the wrong thing to say.
    case LoginErrorResults.TooManyAttempts: return retryIn(result.retryAfterSeconds);
    case LoginErrorResults.TooManyRequests: return busyRetryIn(result.retryAfterSeconds);
    case LoginErrorResults.ServerUnavailable: return t("comeBackLater");
    case LoginErrorResults.RequestTimedOut: return t("noAnswer");
    default: return t("loginFailed");
  }
}
```

The codes that keep the situations apart, and what each one means for the person in
front of the form:

| Code | What actually happened |
| --- | --- |
| `TooManyAttempts` | A login limiter refused. Nothing was judged; waiting helps |
| `TooManyRequests` | A limiter counting *every* request refused — need not be about logging in at all |
| `ServerUnavailable` | 5xx: the backend or its proxy broke, and the credentials were never read |
| `RequestTimedOut` | The request went out and no answer came back |
| `FailedToSendLoginRequest` | The request never opened — the one case where "check your connection" is right |

`retryAfterSeconds` is set when the server named a number: either a JSON 429 body
(`{ scope, retryAfterSeconds }`, the shipped contract's shape, where `scope` is `login`,
`token-refresh` or `global`) or a standard `Retry-After` header, seconds or HTTP-date.
It is absent whenever a proxy, a CDN or an older backend answered instead — so every
message has to read correctly without it.

`InvalidMfaCode` carries `remainingAttempts` the same way, when the challenge response
reported one, so a dialog can count down instead of letting someone find the limit by
hitting it.

The challenge legs distinguish transport from challenge for the same reason. Backends
commonly put `/challenge/*` on the login endpoint's rate-limit partition — an MFA login
then spends two permits per attempt — so a 429 there is reported as `TooManyAttempts`,
not as `ChallengeExpired`: the latter would send the user back to the password form to
spend two more permits and be refused again.

### Route guards

The layer ships no middleware (redirect targets are app policy). Write yours against
`whenSettled()`:

```ts
// app/middleware/authenticated.ts
export default defineNuxtRouteMiddleware(async () => {
  const identity = useIdentity();
  await identity.session.whenSettled();
  if (!identity.viewer.isAuthorized.value) {
    return navigateTo("/login");
  }
});
```

### Permissions

Permission checks work through the `identity.permissions` adapter you configured;
without it, only explicit scope chains can grant access. Permissions are plain
strings at the layer boundary — wrap with your own literal-union type if you want
stricter checking.

```ts
const { hasPermission, useHasPermission } = identity.permissions;

hasPermission({ permission: "EVENT_OWNER" });
hasPermission({ permissions: ["EVENT_OWNER", "LEAGUE_OWNER"] }); // any-of
hasPermission({ permission: "EVENT_OWNER", collection: scopedCollection }); // walks inheritsFrom
const canEdit = useHasPermission({ permission: "EVENT_OWNER" }); // ComputedRef
```

For the coarser "may this reader be here at all?" question — a screen shell deciding
between rendering and a 403 — reach for the chain helper directly:

```ts
import { scopeChainHasAnyPermission } from "#layers/director-identity/app/kit/permissions";

if (!scopeChainHasAnyPermission(event.permissions)) {
  throw createError({ statusCode: 403 });
}
```

Both chain helpers walk `inheritsFrom` to the end, which matters when a backend
answers a scoped query with a derived row: the row itself carries no permissions and
hangs the real grant off its parent, so reading `scope.permissions` alone reports "no
grant" for someone who in fact owns the parent scope.

### MFA / step-up challenges

`createIdentityChallenge` is built from the pieces the app hands it: the challenge API, a
logger, the session store and the session service.

```ts
const { completeMfaChallenge, createStepUpChallenge, completeStepUpChallenge }
  = createIdentityChallenge({ api: options.challengeApi, logger, store, auth });

// After login returned MFA_REQUIRED:
await completeMfaChallenge(challengeId, code); // validates + consumes, then loads the user

// Step-up for a sensitive action while already authenticated:
const challenge = await createStepUpChallenge({ purpose: "unlock" });
await completeStepUpChallenge(challenge.value.challengeId, code);
```

A step-up request is `{ purpose: string, value?: string }`. The backend binds the
challenge to `purpose:value`, so an approval can only be spent on the action and target
it was created for: `{ purpose: "delete-user", value: userId }`.

`runStepUp` writes the orchestration once. It has no dialog dependency; `prompt` is
your dialog, and resolves with the validation outcome or `null` on cancel:

```ts
const approval = await runStepUp({
  create: () => createStepUpChallenge({ purpose: "delete-user", value: userId }),
  prompt: (challengeId, mfaType) => askForCode(mfaType, code => completeStepUpChallenge(challengeId, code)),
});
if (approval) {
  await deleteUser(userId, { challengeId: approval.challengeId });
}
```

It returns `null` when the challenge could not be created (the dialog never opens), when the
user cancels, and when the code does not validate.

### Keep-alive ("are you still there?")

Keep-alive is **opt-in**. Pass `keepAlive` in your identity options (`true` takes the
countdown, safety margin and idle threshold from `timing`; an object overrides any of the
three), and the instance builds the keep-alive host. Without it, idle never blocks renewal and
`useIdentityKeepAlive()` throws.

The idle-countdown state machine is here and unit-tested; the dialog is yours. Call
`useIdentityKeepAlive()` once from an app-mounted component that has your dialog
context, and hand it the two paint callbacks:

```vue
<script setup lang="ts">
const keepAlive = useIdentityKeepAlive({
  openDialog: deadlineMs => openMyCountdownDialog(deadlineMs), // absolute epoch ms
  closeDialog: () => closeMyCountdownDialog(),
});

// Wire your dialog's "I'm still here" button to:
keepAlive.confirm();
</script>
```

From then on, a renewal that falls due while the user is idle
(`timing.idleAfterMs`) opens your dialog instead of renewing silently, counting down
to a deadline already clamped inside the real token expiry
(`timing.keepAliveCountdownMs`, `timing.keepAliveSafetyMarginMs`). Confirming renews;
letting it lapse **revokes the session server-side** and settles it as `expired`,
keeping the user for a re-login prefill. Show your re-login UI off
`session.status === SessionStatuses.Expired`, and `session.expiredReason` says which
of the five endings it was.

### Re-login

Re-login is its own seam, and works with or without keep-alive. Register the prompt from a
component; it is unregistered when the component's scope is disposed:

```ts
useIdentityRelogin(async (reason) => await openMyReloginDialog(reason)); // true once signed in again
```

`recoverAuth()` (when a refresh cannot rescue the session) and the expiry handler ask this
seam to prompt. One pending prompt is shared by every caller. With no handler registered it
declines, and an expired session simply logs out locally, as it always did.

## Passkeys (optional)

Two options, and neither is set by default — an app that never enables passkeys
is unaffected by any of this.

```ts
// app/plugins/identity.ts (the options you pass to identityPluginSetup)
import type { IdentityOptions } from "#layers/director-identity/app/kit/config";
import { makePasskeyApiClient } from "#layers/director-identity/app/kit/transport";
// The one supported import outside `app/kit/**` (see below).
import { makePasskeyCeremony } from "#layers/director-identity/transports/passkey";

export const identityOptions = {
  api: { /* … */ },
  passkeyApi: makePasskeyApiClient(identityApiUrl),
  passkeyCeremony: makePasskeyCeremony(),
} satisfies IdentityOptions;

// export default defineNuxtPlugin({ name: "identityInstance", enforce: "pre", parallel: true, setup: identityPluginSetup(identityOptions) });
```

`#layers/director-identity/transports/passkey` is the **one supported path outside
`app/kit/**`**. No kit barrel re-exports it, and none can: a barrel under `app/` that
imported it would put `@simplewebauthn/browser` in front of every consumer. A spec holds
that. Import `makePasskeyCeremony` (and `supportsPasskeys`, `createPasskey`,
`getPasskeyAssertion`) from there; everything else passkey-related, `makePasskeyApiClient`
and `createPasskeyClient` included, comes from the kit barrels.

`makePasskeyCeremony` is imported by **your app**, not by the layer, and that is not a
style choice. Nuxt puts `<layer>/app/**` into the consuming app's TypeScript program, so a
file in there importing `@simplewebauthn/browser` would make every consumer of this layer
install it just to typecheck — including apps that will never register a passkey. It lives
in `transports/`, outside `app/`, for the same reason `@directorkit/gql` puts
`makeGraphqlWsForwarder` there. That is what makes the optional peer dependency honest.

```bash
pnpm add @simplewebauthn/browser
```

Then:

```ts
const { isAvailable, enrol, authenticate } = createPasskeyClient({
  passkeyApi: options.passkeyApi,
  passkeyCeremony: options.passkeyCeremony,
  logger: options.logger("Identity:Passkey"),
  store,
  auth,
});
```

- `isAvailable()` — configuration *and* browser capability. Safe to call before either
  exists, so a screen can ask without a try/catch.
- `enrol()` — the two round trips of registration, for a user who is already signed in.
- `authenticate(username?)` — the assertion half of a sign-in. Omit the username for a
  discoverable login: no username box, the authenticator picks, and the assertion says who
  signed.

**`authenticate` does not finish the login.** It returns the signed assertion and its
challenge id; turning those into a session is your app's own login flow — the same one the
password path goes through, including whatever it decides about MFA. The server package
leaves that route to the application for the same reason: a second endpoint issuing
sessions its own way is how two subtly different ways in appear.

Every failure is a `PasskeyErrorResults` value, and one of them is not a failure:
`Cancelled` means the person dismissed the browser's prompt. Reporting that as an error is
the first thing every WebAuthn front end gets wrong.

Three of the others are not about the credential either. Passkey sign-in usually shares
its backend's login rate-limit partition with the password endpoint, so `RateLimited`,
`GloballyRateLimited` (both carrying `retryAfterSeconds` when the server named one) and
`ServerUnavailable` are reported separately from `Rejected` — telling someone their
passkey was refused is how a working credential gets deleted over a limiter they tripped
by clicking twice. They are the same two limiters as `TooManyAttempts` and
`TooManyRequests` above, under names that also fit enrolment, which this enum covers and
`LoginErrorResults` does not.

The server half is `Director.Identity.WebAuthn`, whose three routes this client calls.

## Testing

`pnpm test` runs the layer's Vitest suite: the pure factories are tested with plain
fakes, and Nuxt-touching pieces run against the `#app` stub in `test/nuxtApp.ts`
(ADR-0008). The playground's `/identity` page plus `playground/e2e/identity.spec.ts`
drive the full consumer contract against an in-browser mock backend (`demo` / `demo`).
