# @directorkit/identity

Blocks and helpers for building identity management in a Nuxt project, made of well-tested code: a
session state machine, an expiry-scheduled token lifecycle with wake resync, an idle keep-alive
controller, transport-level auth recovery, permission walkers and rate-limit-aware REST clients.
The layer also ships one assembled default, so the common case is a plugin file of about fifteen
lines. Extending the layer **offers** something; it does not **do** something.

The layer never assumes a backend. Every app supplies its own transport through the
**`IdentityApi` interface**, a plain object it passes in: REST, GraphQL or an in-browser mock all
plug in the same way. It ships **no components, middlewares or forms**: it holds state; painting
login forms and dialogs is the consuming app's job (the same trade as `@directorkit/dialogs`).

Coming from 0.5? Read the [migration guide](../../docs/identity-migration-0.6.md) first: 0.6.0 is a
breaking release, with no deprecation aliases.

## Install and quick start

Add the layer to the app's `extends` (and its package to the dependencies):

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ["@directorkit/identity"],
});
```

Then write the app's own plugin file. This is the whole assembled default:

```ts
// app/plugins/identity.ts
import { identityPluginSetup } from "#layers/director-identity/app/kit/nuxt";
import { makeIdentityApiClient } from "#layers/director-identity/app/kit/transport";

export default defineNuxtPlugin({
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup({
    api: {
      ...makeIdentityApiClient("https://api.example.com/identity"),
      fetchUser: () => fetchMeSomehow(), // yours: `{ success: true, value: user }` or `{ success: false, error }`
    },
  }),
});
```

Read the instance anywhere with `useIdentity()` (see [Use it](#use-it)).

### The honest cost

**Extending the layer does nothing until the app adds its own plugin file.** The layer registers
no plugin, and its `nuxt.config.ts` registers nothing: the app writes `app/plugins/identity.ts`, and
that file is what builds the instance and boots the session. An app that only extends the layer (and
perhaps sets `identity` in `app.config`) gets no instance, and `useIdentity()` throws
`IdentityInstanceMissingError`.

### The plugin file

Configuration is **values the app passes in**: an `IdentityOptions` object, normalised by
`resolveIdentityOptions(options)` (tier 0, no Nuxt import). Only `api` is required; everything else
has defaults. `identityPluginSetup(options)` resolves the options, builds the instance with
`createIdentity`, bootstraps its session and provides it.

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
    // REQUIRED: how this app talks to its identity backend. A plain object, not a factory;
    // the logger the REST client takes is yours to pass in.
    api: {
      // The shipped REST client covers /login, /token-refresh and /logout...
      ...makeIdentityApiClient(identityApiUrl, { logger: makeMyLogger("Identity:Api") }),
      // ...and the app writes only the "who am I" call, in whatever transport it uses.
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
would run at order 0 instead of `pre`). The layer therefore ships only the `setup`. Every plugin
file in this README carries `enforce: "pre"` and `parallel: true`, and so should yours.

**A plugin that calls `useIdentity()` in its own setup needs `dependsOn: ["identityInstance"]`**
(or `"identityInstance:<name>"` for a named instance). Identity is `parallel`, so Nuxt does not
wait for it, and the instance is provided only after its bootstrap: without the dependency the call
throws `IdentityInstanceMissingError`. List the plugins identity must follow (the GraphQL client, the
plugin that resolves a tenant) in identity's own `dependsOn`.

`identityPluginSetup(options, setupOptions?)`:

| Setup option | Default | Meaning |
| --- | --- | --- |
| `instanceName` | `"identity"` | The instance's name (it wins over `options.name`); see [Named instances](#named-instances). For a named instance use the plugin `name: "identityInstance:<instanceName>"`, so two identity plugins never share a name |
| `skipBootstrap` | none | `() => boolean`, checked once when the plugin runs. On `true` the instance is built and provided but its session is not bootstrapped (a parked request, a tenant still resolving) |

`options` may also be a function `(nuxtApp) => IdentityOptions`, for options that need the Nuxt
app (runtime config, a client an earlier plugin provided). To keep the options in `app.config`
instead, read them yourself with the opt-in `resolveIdentityOptionsFromAppConfig(name?)`, the one
module that calls `useAppConfig()`, and type the entry with `satisfies IdentityOptions` (the layer
deliberately does not augment `nuxt/schema`: a layer ships raw source, and augmentation does not
survive being compiled by the consumer's program).

The bootstrap policy `identityPluginSetup` applies is exported on its own, for an app that writes its
own plugin: `bootstrapIdentityOnServer(instance, store)` and `bootstrapIdentityOnClient(instance,
nuxtApp)`.

### The `IdentityApi` interface

Your `api` object must have these four operations (see `IdentityApi` in `app/kit/transport` for the
exact signatures):

| Operation | Purpose |
| --- | --- |
| `sendLoginRequest(credentials)` | Exchange credentials for a session; may answer `OK` or `MFA_REQUIRED` |
| `sendRefreshAccessTokenRequest()` | Renew the access token; `Unauthorized` means the session is dead |
| `sendLogoutRequest()` | Kill the session server-side |
| `fetchUser()` | Load the currently-authenticated user (the "me" call) |

A backend that follows the default REST contract (`/login`, `/token-refresh`, `/logout`; httpOnly
tokens plus JS-readable `has_acc_tkn` / `has_rfrsh_tkn` marker cookies, and optionally an
`acc_tkn_exp` expiry cookie, see [The expiry cookie](#the-expiry-cookie)) gets the first three for
free from `makeIdentityApiClient`: spread it as above. A backend with a different shape implements
the interface from scratch; the session state machine only ever calls these four operations.

### Optional configuration

```ts
import type { IdentityOptions } from "#layers/director-identity/app/kit/config";
import { makeIdentityChallengeApiClient } from "#layers/director-identity/app/kit/transport";

// Placeholders, yours: myApi (an IdentityApi), identityApiUrl, makeMyLogger.
export const identityOptions = {
  api: myApi,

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

  // Opt in to keep-alive: `true` takes its timing from `timing`; an object overrides any of
  // keepAliveCountdownMs, keepAliveSafetyMarginMs and idleAfterMs. Without it `useIdentityKeepAlive` throws.
  keepAlive: true,

  // One logger per scope; identity is silent without it.
  logger: scope => makeMyLogger(scope),

  // The cross-tab token exchange: the Web Lock's name (it defaults to identityLockName(name))
  // and which lock manager to use; `false` runs the exchange without a lock.
  crossTab: { lockName: "my-app:token-exchange" },

  // The instance's name (default "identity"); see Named instances.
  // name: "bearer",
} satisfies IdentityOptions;
```

### Declare your user type

The layer stores the user opaquely; declare its real shape by augmenting the `IdentityUser`
interface:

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

A second instance can have another shape: `IdentityApi`, `IdentityOptions`, `createIdentity` and
`useIdentity<TUser>(name?)` are generic over the user type.

## Use it

The plugin creates one identity instance and provides it; read it anywhere with `useIdentity()`
(from `app/kit/nuxt`; the composable is also auto-imported).

The instance answers three questions, and groups its members by which one: `viewer` (who is asking),
`permissions` (what they may do) and `session` (how that answer is reached and kept), plus
`login`/`logout`, which sit flat because they are the verbs a person performs rather than things that
happen to them.

```vue
<script setup lang="ts">
import { useIdentity } from "#layers/director-identity/app/kit/nuxt";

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
| `viewer.isSessionSettled` | `false` while the session is still `unknown`; see [Three states, not two](#three-states-not-two) |
| `permissions.hasPermission(arg)`, `permissions.useHasPermission(arg)`, `permissions.hasFullAccess` | Permission checks (see below) |
| `login(credentials)` | Login flow; resolves `OK`, `ALREADY_AUTHORIZED` or `MFA_REQUIRED` |
| `logout()` | Logs out server-side and clears local state unconditionally |
| `session.status`, `session.expiredReason`, `session.isSettled` | The state machine's own view |
| `session.whenSettled()` | Resolves once the session is no longer `unknown`; await this in route guards |
| `session.bootstrap()` | Resolves the initial session (single-flight; the plugin you defined already calls it) |
| `session.fetchMe()` / `session.refetchMe()` | (Re)load the current user into the store |
| `session.recoverAuth()` | Wire into your data layer's auth-error hook (401 interceptor, GraphQL auth exchange) |
| `session.relogin` | The re-login coordinator behind `useIdentityRelogin()` (see below) |
| `session.keepAlive`, `session.lifecycle` | The keep-alive host (only when the options opt in) and the renewal timer |
| `session.adopt` | `{ applyExpiry, authenticate }`: the two calls that take up a login the app completed itself. `createPasskeyClient({ identity })` and the challenge block use it; the instance deliberately hands out nothing wider |

Compare `SessionStatuses.Authenticated` and friends rather than the bare strings: `app/kit/session`
exports a const object per state field (`SessionStatuses`, `SessionExpiredReasons`), so a typo is a
compile error instead of a comparison that is quietly always false.

Session bootstrap is automatic once your plugin is in place (unless it sets `skipBootstrap`): on the
server the plugin settles the session from the incoming marker cookies before rendering; on the
client it recovers "browser restarted, refresh cookie still present" sessions and retries fetches
that failed during SSR. Silent token renewal runs while the session is authorized, scheduled by
absolute expiry and resynced on tab wake, and pauses when it is not.

A tab that comes back to a dead access token (the phone-in-pocket case: timers do not run while the
browser is suspended) does not settle as expired on the spot. The wake resync trades the refresh
cookie for a new access token first, and only a backend that refuses the exchange ends the session,
with `wake-recovery-failed` rather than `wake-expired`, so an app can tell the two apart. A network
failure ends nothing: the session is left as it is and the next wake event tries again.

## The kit surface

Everything the layer offers is exported from seven barrels under `app/kit/`, plus an index:

| Barrel | Holds | Imports Nuxt? |
| --- | --- | --- |
| `app/kit/session` | the state machine, token lifecycle, keep-alive controller, auth recovery, cross-tab exchange, store contract and the three token adapters, session types | no |
| `app/kit/permissions` | the permission walkers | no |
| `app/kit/transport` | the request helper, the three REST clients, the API contracts, `HttpStatusCode` | no |
| `app/kit/challenge` | `runStepUp` and its types | no |
| `app/kit/errors` | the result vocabularies the layer returns, and the errors it throws | no |
| `app/kit/config` | `IdentityOptions`, `resolveIdentityOptions`, the resolved type | no |
| `app/kit/nuxt` | the assembly, the Nuxt cookie jar and store, the blocks that need the Nuxt app, the composables | yes |
| `app/kit/index` | every barrel except `app/kit/nuxt` | no |

Import as `#layers/director-identity/app/kit/<barrel>`. `app/kit/index` and the five barrels besides
`nuxt` import nothing from Nuxt, `#app` or `@simplewebauthn/browser`, so a unit spec, a worker or a
non-Nuxt project can use them; a spec holds that.

**Paths outside `app/kit/**` are unsupported and free to move**, with one exception:
`#layers/director-identity/transports/passkey` (see [Passkeys](#passkeys-optional)). That includes the
auto-imported composables that are not kit exports (`useIdentityAuthentication`,
`useIdentityTokenLifecycle`, `useIdentityRememberMe`, `warnOnSharedCookieNames`, `noopIdentityLogger`): they are the layer's own plumbing, they appear
in your auto-imports only because Nuxt scans `app/composables/**` and `app/utils/**`, and they may change in any release.
The kit's own composables (`useIdentity`, `useIdentityRelogin`, `useIdentityKeepAlive`) are supported
as auto-imports too, but import them from `app/kit/nuxt` and the dependency is visible. The
playground imports identity from `app/kit/**` and that one path only, and a spec holds it.

### The block table

**If an export is not in this table, it does not ship.** A spec compares every runtime export of
every barrel to the rows below (and every type export to the type table after them), so the two
cannot drift. "Needs" is what the block takes; "Nuxt app" means it must run where a Nuxt app is
active (a plugin, a component's `setup`, route middleware).

| Export | Barrel | Needs | Returns | Why it exists |
| --- | --- | --- | --- | --- |
| `createIdentitySession` | `session` | `{ store, api, fetchUser, logger?, canRecoverByDefault?, crossTab? }` | the verbs `login`, `logout`, `bootstrap`, `whenSettled`, `fetchMe`, `refetchMe`, `authenticate`, `refreshAccessToken`, `recoverFromRefreshToken`, `revokeSession`, and `status`, `user`, `isAuthorized` | Every transition between anonymous, authenticating and authenticated lives in one place, with all effects injected, so it runs from fakes. |
| `createTokenLifecycle` | `session` | `{ now, setTimer, clearTimer, sleep, getExpiryMs, hasToken, reloadCookie, refresh, onExpired, config, ... }` | `{ resume, pause, resync, reschedule, refreshNow, isActive }` | One timer armed for the absolute expiry, resynced on wake, so a suspended tab renews against the real clock instead of ticking late. |
| `createKeepAliveController` | `session` | `{ now, setTimer, clearTimer, getExpiryMs, openKeepAliveDialog, closeKeepAliveDialog, refreshNow, expireSession, config, logger? }` | `{ requestKeepAlive, confirm, handleExpired, cancel, isOpen }` | The "are you still there?" countdown is a state machine worth testing without a DOM; the dialog stays yours. |
| `createAuthRecovery` | `session` | `{ getStatus, isAuthorized, refresh, promptRelogin }` | `{ recoverAuth }` | Concurrent failing operations share one recovery (refresh, then a re-login prompt) instead of each opening its own dialog. |
| `createCrossTabExchange` | `session` | `{ locks, lockName, now, reloadTokens, readAccessToken }` | `{ runExclusive }` | A rotating refresh token may be spent once per browser profile, not once per tab. |
| `browserLockManager` | `session` | nothing (reads `navigator.locks`) | a `LockManagerLike`, or `undefined` where there are no Web Locks | The default lock manager, kept out of `resolveIdentityOptions` so the options stay free of browser globals. |
| `identityLockName` | `session` | an optional instance name | the lock's name, `directorkit.identity:<name>:token-exchange` | Two instances take different locks unless the app deliberately gives them the same name. |
| `createReloginCoordinator` | `session` | nothing | `{ register(handler) => unregister, prompt(reason) => Promise<boolean> }` | "Ask the user to sign in again" is a seam owned by nobody: one pending prompt for all callers, `false` with no handler. |
| `createSessionState` | `session` | an optional backing `Ref` (Nuxt passes `useState`) | an `IdentitySessionState`: the status, user and expiry fields and their setters | The state half of a store, in plain refs, so a non-Nuxt project has one. |
| `createIdentitySessionStore` | `session` | `{ state, tokens }` | an `IdentitySessionStore` | Joins the state to a token adapter; the only place the two meet, and the contract the session reads. |
| `createCookieMarkerTokens` | `session` | `{ names, jar }` | `IdentityTokens`, shared across tabs | Token presence from the server's JS-readable marker cookies, which is what the default REST contract does. |
| `createInMemoryTokens` | `session` | nothing | `BearerTokens`, not shared across tabs | A bearer token held in JS with no cookie and no cross-tab exchange. |
| `createWebStorageTokens` | `session` | `{ storage, keys }` | `BearerTokens`, shared across tabs exactly when `storage` is `localStorage` | A bearer token kept in web storage, with the lock when other tabs can see it. |
| `planSsrSession` | `session` | `{ hasAccessToken, hasRefreshToken }` | `{ plan, reason }` | Whether SSR may decide the session or must defer to the browser (which owns the cookie jar a rotated token lands in). |
| `readJarCookie` | `session` | `(cookieHeader, name)` | the cookie's text, or `undefined` | A synchronous read of `document.cookie`, for browsers that fire no cookie-store events. |
| `parseAccessTokenCookie` | `session` | `(marker, expiry)` | `{ present, expiresAtMs }` | The two access-token cookies read together; a missing or unparsable expiry is `null`, not an error. |
| `SessionStatuses` | `session` | nothing | the const object of session statuses | Values an app compares `session.status` against; the type alone cannot be compared with. |
| `SessionExpiredReasons` | `session` | nothing | the const object of expiry reasons | Values a re-login handler's `reason` is compared against. |
| `permissionsSatisfy` | `permissions` | `(available, required)` | `boolean` | A flat permission list against a single or any-of requirement. |
| `scopeChainSatisfies` | `permissions` | `(scope, required)` | `boolean` | Walks `inheritsFrom` to the end, so a derived row that hangs its grant off a parent is not reported as "no grant". |
| `scopeChainHasAnyPermission` | `permissions` | `(scope)` | `boolean` | The coarse "may this reader be here at all?" question for a screen shell. |
| `executeRequest` | `transport` | `(url, options?)` | `Promise<Response>` | One request helper with JSON, no cache, cookie credentials and a bounded timeout, so a hung endpoint rejects instead of stalling the refresh loop. |
| `parseJsonResponse` | `transport` | a `Response` | the parsed body, or `null` | A body that will not parse is an outcome, not an exception. |
| `isTimeoutError` | `transport` | any error | `boolean` | Keeps "the request went out and no answer came back" apart from "the server is unreachable". |
| `readRateLimitRejection` | `transport` | a `Response` | a `RateLimitRejection` (scope and `retryAfterSeconds`) | One reading of a 429, JSON body or `Retry-After` header, for every client. |
| `makeIdentityApiClient` | `transport` | `(baseUrl, { logger?, refreshRefusals?, ... }?)` | `IdentityTokenApi`: `sendLoginRequest`, `sendRefreshAccessTokenRequest`, `sendLogoutRequest` | The default REST contract for the three token calls; the app adds `fetchUser`. |
| `makeIdentityChallengeApiClient` | `transport` | `(baseUrl, { logger? }?)` | `IdentityChallengeApi` | The default `/challenge/*` REST client for MFA and step-up. |
| `makePasskeyApiClient` | `transport` | `(baseUrl, { logger? }?)` | `IdentityPasskeyApi` | The three WebAuthn routes of `Director.Identity.WebAuthn`. |
| `HttpStatusCode` | `transport` | nothing | the const object of status codes | The codes the clients branch on, named. |
| `runStepUp` | `challenge` | `{ create, prompt }` | `{ challengeId }`, or `null` on a failed create, a cancel or a rejected code | Step-up orchestration written once, with no dialog dependency. |
| `LoginErrorResults` | `errors` | nothing | the const object of login failure codes | What a login-family call can fail with, as values to switch on. |
| `RefreshErrorResults` | `errors` | nothing | the const object of refresh failure codes | Includes `Stale` and `Missing`, produced only when `refreshRefusals` is set. |
| `ChallengeErrors` | `errors` | nothing | the const object of challenge failure kinds | The challenge legs' failures, kept apart from the password form's. |
| `PasskeyErrorResults` | `errors` | nothing | the const object of passkey results | Includes `Cancelled`, which is not a failure. |
| `IdentityError` | `errors` | nothing | the abstract base of everything the layer throws | `catch (e) { if (e instanceof IdentityError) ... }` catches the layer, and `kind` switches inside it. |
| `IdentityErrorKinds` | `errors` | nothing | the const object of `IdentityError.kind` values | An exhaustive `switch` that stops compiling when a member is added. |
| `IdentityInstanceMissingError` | `errors` | nothing | thrown by `useIdentity(name?)`, with `instanceName` | The one an app meets first: the plugin never ran, or ran under another name. |
| `IdentityNotConfiguredError` | `errors` | nothing | thrown when an optional seam is used unset, with `configKey` | Names the option to set (`keepAlive`, `identity.api`). |
| `TokenRefreshFailedError` | `errors` | nothing | thrown when a refresh fails in a way that may yet succeed, with `result` | The refresh loop's backoff engages on a throw; a handler can read the transport code. |
| `resolveIdentityOptions` | `config` | an `IdentityOptions` | `ResolvedIdentityOptions` | Defaults and normalisation in one place, with no Nuxt import and no app-config read. |
| `createIdentity` | `nuxt` | `ResolvedIdentityOptions`; a Nuxt app | an `IdentityInstance` | The assembled default: builds the Nuxt-bound blocks and joins them with `createIdentityInstance`. |
| `createIdentityInstance` | `nuxt` | `{ store, session, relogin, lifecycle?, permissions?, keepAlive?, authRecovery?, crossTab? }` | an `IdentityInstance`; builds no timer, listener or watcher | The one explicit assembly, so an app (or a spec) can assemble its own from parts. |
| `identityPluginSetup` | `nuxt` | `(options \| (nuxtApp) => options, { instanceName?, skipBootstrap? }?)` | the `setup` of the app's plugin | Builds, bootstraps and provides an instance, so the plugin file is the options and nothing else. |
| `provideIdentity` | `nuxt` | `(instance, name?)`; a component's `setup` | `boolean`, whether it provided | Publishes an instance to a component subtree, which `useIdentity(name?)` reads first. |
| `useIdentity` | `nuxt` | `(name?)`; a Nuxt app | the `IdentityInstance` of that name | The read side of `provideIdentity` and the plugin; throws for a name it cannot find, never falling back. |
| `createNuxtSessionStore` | `nuxt` | `{ cookieNames, name? }`; a Nuxt app | an `IdentitySessionStore` | The store over `useState` (the SSR payload) and the marker cookies. |
| `createNuxtCookieJar` | `nuxt` | `{ name? }`; a Nuxt app | a `CookieJarPort`: `read`, `expire`, `notify` | Read-only `useCookie` refs, one per cookie and instance, never a host-only cookie beside the server's. |
| `bindWakeSignals` | `nuxt` | `(lifecycle, { document, window })` | `void` | Resyncs the renewal timer on visibility, focus, online and pageshow. |
| `bindLifecycleToAuthorization` | `nuxt` | an instance | `{ stop }` | Resumes the renewal timer while authorized and pauses it otherwise. |
| `resolveIdentityOptionsFromAppConfig` | `nuxt` | `(name?)`; a Nuxt app | `ResolvedIdentityOptions` from `app.config.identity` | The opt-in way to keep options in `app.config`; throws `IdentityNotConfiguredError` without `api`. |
| `bootstrapIdentityOnServer` | `nuxt` | `(instance, store)` | `Promise<void>` | The SSR policy: a lone refresh cookie defers to the browser, and an unreachable backend settles nothing. |
| `bootstrapIdentityOnClient` | `nuxt` | `(instance, nuxtApp)` | `void` | The browser policy: one non-blocking bootstrap after hydration, and only while the session is `unknown`. |
| `createIdentityPermissions` | `nuxt` | `(user, isAuthorized, adapter \| undefined)` | `{ hasPermission, useHasPermission, hasFullAccess }` | The permission checks over the app's own user shape. |
| `createIdentityActivity` | `nuxt` | `{ timing }`; a Nuxt app | `{ isIdle }` | The idle signal keep-alive runs on; always `false` on the server. |
| `createIdentityChallenge` | `nuxt` | `{ api, logger, store, auth }` | `{ completeMfaChallenge, createStepUpChallenge, completeStepUpChallenge }` | MFA and step-up on top of the session; `store` and `auth` need only `applyExpiry` and `authenticate`, which `identity.session.adopt` has. |
| `createPasskeyClient` | `nuxt` | `{ identity, passkeyApi, passkeyCeremony, logger }` | `{ isAvailable, enrol, authenticate, adoptSession }` | Both passkey flows as one call each, taking the identity instance rather than a second store. |
| `useIdentityRelogin` | `nuxt` | `(handler, name?)`; a component | the unregister function | Registers the re-login prompt for a component's lifetime, with or without keep-alive. |
| `useIdentityKeepAlive` | `nuxt` | `({ openDialog, closeDialog }, name?)`; a component; an instance built with `keepAlive` | `{ confirm, cancel }` | Attaches the keep-alive countdown to the app's own dialog; throws `IdentityNotConfiguredError` without the option. |

The types each barrel exports, so an app can name what a block takes and returns:

| Barrel | Types |
| --- | --- |
| `session` | `AccessTokenView`, `AuthRecovery`, `AuthRecoveryDeps`, `BearerTokenUpdate`, `BearerTokens`, `CookieJarPort`, `CookieMarkerTokensOptions`, `CreateIdentitySessionStoreOptions`, `CrossTabExchange`, `CrossTabExchangeDeps`, `FetchUserOutcome`, `IdentityInstance`, `IdentityKeepAliveHost`, `IdentityParts`, `IdentitySession`, `IdentitySessionState`, `IdentitySessionStore`, `IdentityTokenLifecycle`, `IdentityTokens`, `IdentityUser`, `KeepAliveControllerConfig`, `KeepAliveControllerDeps`, `LockManagerLike`, `LoginOutcome`, `PeerView`, `ReloginCoordinator`, `ReloginHandler`, `SessionExpiredReason`, `SessionLogger`, `SessionRecoveryOutcome`, `SessionServiceDeps`, `SessionState`, `SessionStatus`, `SsrSessionDecision`, `SsrSessionSignals`, `TokenLifecycleConfig`, `TokenLifecycleDeps`, `TokenStorage`, `WebStorageTokenKeys`, `WebStorageTokensOptions` |
| `permissions` | `EntityScopedPermissionCollection`, `HasUserPermissionArgument`, `IdentityPermission`, `IdentityPermissionsAdapter` |
| `transport` | `ChallengeLoginOkResponse`, `ConsumeChallengeRequest`, `ConsumeChallengeResult`, `CreateStepUpChallengeResponse`, `CreateStepUpChallengeResult`, `ExecuteRequestOptions`, `IdentityApi`, `IdentityApiClientDeps`, `IdentityApiFetcher`, `IdentityChallengeApi`, `IdentityChallengeApiClientDeps`, `IdentityChallengeFetcher`, `IdentityPasskeyApi`, `IdentityTokenApi`, `LoginCredentialsRequest`, `LoginMfaRequiredResponse`, `LoginOkResponse`, `LoginResponseResult`, `PasskeyApiClientDeps`, `PasskeyAssertionOptions`, `PasskeyAssertionResponse`, `PasskeyCeremony`, `PasskeyChallenge`, `PasskeyRegistrationOptions`, `PasskeyRegistrationResponse`, `RateLimitRejection`, `RateLimitScope`, `RefreshRefusals`, `RefreshTokenResponse`, `ValidateAndConsumeChallengeRequest`, `ValidateAndConsumeChallengeResult`, `ValidateChallengeRequest`, `ValidateChallengeResponse`, `ValidateChallengeResult` |
| `challenge` | `RunStepUpOptions`, `StepUpChallengeRequest`, `StepUpCreateResult`, `StepUpPromptResult` |
| `errors` | `ChallengeError`, `IdentityErrorKind`, `LoginErrorDetail`, `LoginErrorOnlyResult`, `LoginFailure`, `LoginResult`, `PasskeyFailure`, `PasskeyResult` |
| `config` | `IdentityCookieNames`, `IdentityOptions`, `IdentityTimingConfig`, `KeepAliveTiming`, `ResolvedIdentityOptions` |
| `nuxt` | `BootstrapHost`, `CreateIdentityActivityOptions`, `CreateIdentityChallengeOptions`, `CreateNuxtCookieJarOptions`, `CreateNuxtSessionStoreOptions`, `CreatePasskeyClientOptions`, `IdentityPluginSetupOptions`, `PasskeyAssertion`, `UseIdentityKeepAliveOptions`, `WakeSignalTargets` |

## Named instances

An app can hold more than one instance: an impersonation session beside the user's own, a second
backend, two in one test file. Give each its own `name` (default `"identity"`) and every per-app key
derives from it, so two names share no state, no cookie ref, no memo and no lock.

**Each instance needs its own cookie names.** The jar's refs are per instance, but they read the one
cookie in the browser: two instances on the same names are one login, and logging out of one expires
the cookies the other is still reading. In dev, building a second instance on cookie names another
instance already reads warns (it does not throw). Give each instance its own `cookies`, or, for a
token that never touches a cookie, build it on `createInMemoryTokens` (see
[a second instance](#a-second-impersonation-instance) and [a bearer token in memory](#a-bearer-token-in-memory-with-no-refresh-endpoint)).

```ts
// app/plugins/identity-impersonation.ts
export default defineNuxtPlugin({
  name: "identityInstance:impersonation", // the convention: identityInstance:<instanceName>
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup(
    { api: impersonationApi, cookies: { hasAccessToken: "imp_acc", hasRefreshToken: "imp_ref", accessTokenExpiry: "imp_exp" } },
    { instanceName: "impersonation" }, // provided as $identityInstance:impersonation
  ),
});
// anywhere: useIdentity("impersonation"), or useIdentity<MyImpersonationUser>("impersonation")
```

| Key | Default name (`"identity"`, unchanged from 0.5) | Named instance |
| --- | --- | --- |
| Nuxt app property | `$identityInstance` | `$identityInstance:<name>` |
| session memo | `$__identitySession` | `$__identity:<name>:session` |
| cookie ref memo | `$__identityCookieRefs` | `$__identity:<name>:cookie:<cookieName>` |
| SSR payload (`useState`) | `identity-session` | `identity-session:<name>` |
| cross-tab lock | `identityLockName()` | `identityLockName(<name>)` |

`useIdentity(name?)` resolves the instance `provideIdentity` published to the component subtree, then
the named instance on the Nuxt app (route middleware has no component context), and throws for a name
it cannot find; it never hands back the default in place of a missing name. `useIdentityRelogin(handler,
name?)` and `useIdentityKeepAlive(options, name?)` take the same optional name. A plugin that calls
`useIdentity("impersonation")` in its setup needs `dependsOn: ["identityInstance:impersonation"]`.

**Two instances that deliberately share one refresh cookie must pass the same `crossTab.lockName`**,
or their token exchanges will not wait on each other and will race to rotate the same token.
Instances with their own cookies need nothing: their locks differ by name.

## Recipes

### A bearer token in memory, with no refresh endpoint

A project that holds its token in JS has no marker cookies, so it builds its store on
`createInMemoryTokens` instead of `createNuxtSessionStore`. It claims no cookie name, so it triggers
no shared-cookie warning, and it can sit beside a cookie instance. This is the playground's
`/bearer` page, assembled from tier-0 blocks and `createIdentityInstance`:

```ts
// app/plugins/identity-bearer.ts
import { createIdentityInstance } from "#layers/director-identity/app/kit/nuxt";
import {
  createIdentitySession,
  createIdentitySessionStore,
  createInMemoryTokens,
  createReloginCoordinator,
  createSessionState,
} from "#layers/director-identity/app/kit/session";

export default defineNuxtPlugin({
  name: "identityInstance:bearer",
  enforce: "pre",
  parallel: true,
  setup() {
    const tokens = createInMemoryTokens();
    const store = createIdentitySessionStore({ state: createSessionState(), tokens });
    // `makeBearerApi(tokens)` is yours: its login calls tokens.setTokens({ accessToken, expiresAtMs }),
    // its refresh answers `{ success: false, error: RefreshErrorResults.Unauthorized }` (there is none),
    // and its fetchUser reads tokens.getAccessToken().
    const api = makeBearerApi(tokens);
    const session = createIdentitySession({ store, api, fetchUser: () => api.fetchUser() });

    store.setAnonymous(); // an in-memory token cannot survive a reload: nothing to bootstrap

    const instance = createIdentityInstance({ store, session, relogin: createReloginCoordinator() });
    return { provide: { "identityInstance:bearer": instance } };
  },
});
// anywhere: const bearer = useIdentity("bearer");
```

No `lifecycle` part means no renewal timer, which is right when there is no refresh endpoint: the
token lasts until it expires or the page reloads. `createWebStorageTokens({ storage, keys })` is the
same recipe with the token surviving a reload, and a cross-tab exchange when `storage` is
`localStorage`. The playground's `/bearer` page and `e2e/bearer.spec.ts` run this recipe.

### A second impersonation instance

A support agent signs in as a customer while keeping their own session. That is a second plugin file
with its own name and its own cookie names (see [Named instances](#named-instances)), shown there.
Three things to remember: give it cookie names the first instance does not read, read it with
`useIdentity("impersonation")` rather than the unnamed call, and register its re-login handler with
`useIdentityRelogin(handler, "impersonation")`. If the backend answers impersonation with a bearer
token instead of cookies, build it as in the recipe above.

### A boot deferred until the tenant resolves

When the API's base URL depends on the tenant, and the tenant is known only after some request, the
session must not bootstrap before that. Identity follows the tenant plugin, takes its URL from it, and
skips the automatic bootstrap until it is known:

```ts
// app/plugins/identity.ts
export default defineNuxtPlugin({
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  dependsOn: ["tenant"], // the app's plugin that resolves it
  setup: identityPluginSetup(
    () => ({ api: makeTenantApi(useState<string | null>("tenant").value) }),
    { skipBootstrap: () => useState<string | null>("tenant").value === null },
  ),
});
```

The instance is still built and provided, with its session `unknown`. Once the tenant resolves, call
`identity.session.bootstrap()` (single-flight), or `await identity.session.whenSettled()` in a route
guard, which starts it. `skipBootstrap` is checked once, when the plugin runs.

### Two tabs, one refresh

Refresh tokens rotate, so with several tabs open every exchange spends the token once **per tab**
unless something serialises them. With the cookie adapter the assembled default already does:
`createIdentity` runs every forced refresh, wake resync and recovery under a Web Lock, and a tab that
queued behind a sibling adopts the sibling's renewal instead of sending a request. What the app owns:

- Have the backend set the `acc_tkn_exp` cookie (epoch milliseconds), because adoption needs it; see
  [Many tabs](#many-tabs).
- Leave `crossTab` unset. `crossTab: { locks: false }` turns the lock off; `crossTab: { lockName }` renames it.
- Two instances on one refresh cookie pass the same `lockName`.

If you assemble an instance by hand, wire the exchange yourself and hand it to the session:

```ts
const crossTab = createCrossTabExchange({
  locks: browserLockManager(),
  lockName: identityLockName("bearer"),
  now: () => Date.now(),
  reloadTokens: store.syncTokens,
  readAccessToken: store.readAccessToken,
});
const session = createIdentitySession({ store, api, fetchUser, crossTab });
```

A store whose tokens are not shared across tabs (`createInMemoryTokens`) needs no exchange: no other
tab can see its tokens.

### Adopting the 401 split

By default every 401 from `/token-refresh` means the session is dead. A backend that says why it
refused lets the layer tell a dead session from a request it could not match (a sibling tab's rotation
won the race, or the browser left the refresh cookie off). Adopt it in three steps:

1. Have the backend answer a refused refresh with a code (a problem-details `code` member by default):
   one for "the refresh cookie matched no session" and one for "no refresh cookie was sent".
2. Name the codes when you build the client:

   ```ts
   // app/plugins/identity.ts
   export default defineNuxtPlugin({
     name: "identityInstance",
     enforce: "pre",
     parallel: true,
     setup: identityPluginSetup({
       api: {
         ...makeIdentityApiClient(identityApiUrl, {
           refreshRefusals: { stale: "refresh_token_stale", missing: "refresh_token_missing" },
         }),
         fetchUser,
       },
     }),
   });
   ```

3. Handle `RefreshErrorResults.Stale` and `Missing` only if you call the refresh yourself. The session
   already retries each once, under the lock, and ends the session only on a second `Stale`; see
   [401 refusals](#401-refusals) for the table. A backend whose codes differ gets the old behaviour,
   because an unknown code stays `Unauthorized`.

### An app without keep-alive, with re-login only

Keep-alive is opt-in. An app that only wants "your session ended, sign in again" leaves `keepAlive`
out of its options, so idle never gates renewal, and registers a re-login prompt:

```vue
<script setup lang="ts">
// app/layouts/default.vue (or any component that owns your sign-in dialog)
import { useIdentityRelogin } from "#layers/director-identity/app/kit/nuxt";

useIdentityRelogin(async (reason) => {
  return await openMySignInDialog(reason); // resolves true once the user is signed in again
});
</script>
```

Then wire the data layer's auth-error hook to `useIdentity().session.recoverAuth` (a 401 interceptor,
a GraphQL auth exchange). A transport 401 first tries a refresh, then asks this handler; an expiry the
session settles by itself asks it too. With no handler registered the answer is "declined" and an
expired session logs out locally, as it always did. `useIdentityKeepAlive` is not used and would
throw `IdentityNotConfiguredError` here.

## How it behaves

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
`browserLockManager` and `identityLockName` come from `app/kit/session`, and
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
import { useIdentity } from "#layers/director-identity/app/kit/nuxt";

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
logger, and the two session calls it needs. `store` has to offer `applyExpiry` and `auth` has to
offer `authenticate`; the instance's `session.adopt` has both, so it can be passed for each.

```ts
import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createIdentityChallenge, useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

const identity = useIdentity();
const resolved = resolveIdentityOptions(identityOptions);
const { completeMfaChallenge, createStepUpChallenge, completeStepUpChallenge }
  = createIdentityChallenge({
    api: resolved.challengeApi!, // required here: a missing challenge API is the app's wiring mistake
    logger: resolved.logger("Identity:Challenge"),
    store: identity.session.adopt, // needs only applyExpiry
    auth: identity.session.adopt, // needs only authenticate
  });

// After login returned MFA_REQUIRED (challengeId and code come from your MFA dialog):
await completeMfaChallenge(challengeId, code); // validates + consumes, then loads the user

// Step-up for a sensitive action while already authenticated:
const challenge = await createStepUpChallenge({ purpose: "unlock" });
if (challenge.success) {
  await completeStepUpChallenge(challenge.value.challengeId, code);
}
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
import { useIdentityKeepAlive } from "#layers/director-identity/app/kit/nuxt";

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
import { useIdentityRelogin } from "#layers/director-identity/app/kit/nuxt";

useIdentityRelogin(async (reason) => await openMyReloginDialog(reason)); // true once signed in again
```

`recoverAuth()` (when a refresh cannot rescue the session) and the expiry handler ask this
seam to prompt. One pending prompt is shared by every caller. With no handler registered it
declines, and an expired session simply logs out locally, as it always did.

## Passkeys (optional)

Two options, and neither is set by default — an app that never enables passkeys
is unaffected by any of this.

```ts
// app/utils/identityOptions.ts: one object, so the plugin and the passkey client cannot drift
import type { IdentityOptions } from "#layers/director-identity/app/kit/config";
import { makePasskeyApiClient } from "#layers/director-identity/app/kit/transport";
// The one supported import outside `app/kit/**` (see below).
import { makePasskeyCeremony } from "#layers/director-identity/transports/passkey";

export const identityOptions = {
  api: { /* ... */ },
  passkeyApi: makePasskeyApiClient(identityApiUrl),
  passkeyCeremony: makePasskeyCeremony(),
} satisfies IdentityOptions;
```

```ts
// app/plugins/identity.ts
import { identityPluginSetup } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

export default defineNuxtPlugin({
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup(identityOptions),
});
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
// app/composables/usePasskey.ts
import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createPasskeyClient, useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

export function usePasskey() {
  const options = resolveIdentityOptions(identityOptions);

  return createPasskeyClient({
    identity: useIdentity(), // the instance the plugin built; only `session.adopt` is read
    passkeyApi: options.passkeyApi,
    passkeyCeremony: options.passkeyCeremony,
    logger: options.logger("Identity:Passkey"),
  });
}
// const { isAvailable, enrol, authenticate, adoptSession } = usePasskey();
```

- `isAvailable()` — configuration *and* browser capability. Safe to call before either
  exists, so a screen can ask without a try/catch.
- `enrol()` — the two round trips of registration, for a user who is already signed in.
- `authenticate(username?)` — the assertion half of a sign-in. Omit the username for a
  discoverable login: no username box, the authenticator picks, and the assertion says who
  signed.
- `adoptSession(refreshAfter)` — takes up a session the app opened itself (the assertion posted
  to its own endpoint, the server set the cookies): tells the instance when the new access token
  expires, then loads the user. Without it the session state still says anonymous and the route
  guard bounces the page the login just earned.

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
fakes, and Nuxt-touching pieces run against the `#app` stub in `test/nuxtApp.ts`. The playground's `/identity` page plus `playground/e2e/identity.spec.ts`
drive the full consumer contract against an in-browser mock backend (`demo` / `demo`).
