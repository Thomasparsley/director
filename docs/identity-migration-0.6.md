# `@directorkit/identity` 0.6.0 — migration guide

This is the guide for moving an app from `@directorkit/identity` 0.5.x to 0.6.0. 0.6.0 is a
breaking release: it turns the layer from an installation into a kit. There are no
deprecation aliases and no compatibility layer, so every consumer rewrites its wiring once,
against this file.

**This file is a skeleton.** It was written before the first breaking change, so that every
change lands against a stated destination. Each row of the table below is `pending` until the
issue that owns it merges; that issue fills in the row's "In 0.6.0" column with final code and
sets the row to `done`. The complete before/after files are added in K8 (#21).

Two things to know before you read the table:

1. **Keep-alive is now opt-in.** An app that relied on `useIdentityKeepAlive` must pass
   `keepAlive` in its identity options, or the composable throws. Re-login is a separate seam
   (`useIdentityRelogin`) and works without keep-alive.
2. **Extending the layer does nothing until the app adds its own plugin file.** The layer no
   longer registers a plugin; the app writes `app/plugins/identity.ts` with
   `defineIdentityPlugin`.

## Why

### ADR-0024: The identity layer is a kit, not an installation

**Status.** Accepted. Implementation is tracked by the epic
[#9](https://github.com/Thomasparsley/director/issues/9); the table below tracks each change.
ADR-0019 is not part of this repository any more, so it is referenced here by name only.

**Context.** ADR-0019 shaped `@directorkit/identity` as an installation. The app extends the
layer, writes `identity` into `app.config`, and a plugin that registers itself boots one
instance. Three consequences followed:

- Configuration is ambient. `useIdentityRuntime()` reads `app.config.identity` and memoises
  itself on the Nuxt app, and nine places reach for it instead of being handed what they need.
  Even `session/store.ts`, which the pure session service depends on, reads app configuration.
  The lazy `api` factory, the getters that throw when unconfigured, the `has…` flags and the
  branch that refuses to boot all exist because a self-registering plugin has to discover its
  configuration from nowhere.
- The reusable parts (the session state machine, the expiry-scheduled token lifecycle, the
  keep-alive controller, the auth-recovery latch, the permission walkers, the rate-limit-aware
  REST clients) can be reached only through that one assembly, or through deep imports that
  were never documented and are free to move.
- The assembly is one instance with hardcoded keys. A bearer-token project cannot use the
  session machine, an app cannot run an impersonation session beside the user's own, and the
  plugin's order and boot cannot move.

The goal of the layer is to give an app blocks and helpers for building identity management
scoped to its project, made of well-tested code. Extending the layer should offer something,
not do something.

**Decision.**

- **Kept from ADR-0019: the seam.** The app supplies its own transport through the
  `IdentityApi` interface (`sendLoginRequest`, `sendRefreshAccessTokenRequest`,
  `sendLogoutRequest`, `fetchUser`). The layer never assumes a backend.
- **Kept from ADR-0019: the trade.** The layer holds state and ships no paint: no components,
  middlewares or forms. Login forms and dialogs stay the app's job.
- **Superseded: configuration lives in `app.config`.** Configuration is values the app passes
  in (`IdentityOptions`, resolved by `resolveIdentityOptions`). Reading `app.config.identity`
  survives only as an opt-in convenience, `resolveIdentityOptionsFromAppConfig()`, for
  consistency with `@directorkit/gql` (ADR-0021).
- **Superseded: the layer ships a plugin that boots itself.** The app owns its plugin file and
  builds it with `defineIdentityPlugin(options, …)`. The layer registers no plugin.
- **Three tiers, and a tier never reaches upward.**
  - Tier 0, primitives: pure logic with no Nuxt import (the session state machine, the store
    contract, the token lifecycle, the keep-alive controller, auth recovery, the cross-tab
    exchange, the permission walkers, the REST clients, the re-login coordinator, options).
  - Tier 1, adapters: the pieces that bind tier 0 to Nuxt (the Nuxt cookie jar, the Nuxt
    session store, the composables that register a component's dialog or re-login handler,
    the wake-signal and authorization bindings).
  - Tier 2, preset: the assembled default (`createIdentity`, `defineIdentityPlugin`, the
    bootstrap policy).
- **Keep-alive is opt-in.** An instance builds the keep-alive host only when the options ask
  for it. Idle then never gates renewal in an app that did not ask.
- **Re-login is its own seam.** Auth recovery and the default expiry handler prompt through a
  re-login coordinator, which an app registers a handler with whether or not it uses
  keep-alive. One pending prompt is shared by all callers; with no handler it declines.
- **Instances are named, and every key derives from the name.** The default name is
  `"identity"`. The Nuxt payload key, the memo keys, the cookie-ref keys and the cross-tab lock
  name (`identityLockName(name)`, overridable by `crossTab.lockName`) all derive from it. The
  factories are generic over the user type.
- **One supported surface.** Everything under `app/kit/**` is supported and documented. Paths
  outside it are unsupported and free to move.

**Consequences.**

- Every consumer rewrites its wiring once. There is no deprecation window.
- The honest cost: adding the layer to `extends` is inert until the app adds a plugin file. The
  README says so at the top.
- An app that relied on keep-alive being built in must now opt in.
- A bearer-token or in-memory project can use the session machine, the lifecycle and the
  cross-tab exchange through a token adapter, without cookies.
- Two instances in one app share no state and no lock. Instances that deliberately share one
  refresh cookie must pass the same `lockName`.
- The tier-0 specs are the safety net. Their assertions do not change in the kit work; only
  their setup may. If a pre-existing assertion has to change, the change stops until it is
  understood.
- ADR-0019 is not edited. This record is the current statement of the decisions it left
  standing and the two it gave up.

## The table

One row per change an existing app has to make. "Today" is what the app writes against 0.5.x;
"In 0.6.0" is what it writes against 0.6.0. The "Issue" column names the kit task (K1 to K8)
and the GitHub issue that owns the row. Every row is `pending`.

| # | Area | Today (0.5.x) | In 0.6.0 | Issue | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Where config lives | `identity` in `app/app.config.ts`, typed with `satisfies IdentityAppConfig` | An `IdentityOptions` object the app passes to the code that builds the instance, normalised by `resolveIdentityOptions(options)`; no Nuxt import | K1 / #14 | pending |
| 2 | Reading config from `app.config` | Always; `useIdentityRuntime()` does it | Only if the app calls the opt-in `resolveIdentityOptionsFromAppConfig()` | K1 / #14 | pending |
| 3 | The API | `api: ({ logger }) => ({ ...makeIdentityApiClient(...), fetchUser })`, a lazy factory called once per app | `api: IdentityApi`, a plain object built by the app | K1 / #14 | pending |
| 4 | Optional APIs | `challengeApi` and `passkeyApi` are factories taking `{ logger }` | `challengeApi` and `passkeyApi` are plain objects in `IdentityOptions` | K1 / #14 | pending |
| 5 | Passkey ceremony | `passkeyCeremony: () => PasskeyCeremony` | `passkeyCeremony` in `IdentityOptions` | K1 / #14 | pending |
| 6 | Factory context | `IdentityApiFactoryContext` (`{ logger }`) handed to the factories | Removed; the app passes the `logger` it wants into each client itself | K1 / #14 | pending |
| 7 | The runtime object | `useIdentityRuntime()`, `IdentityRuntime`, the `has…` flags and the getters that throw when unconfigured | Removed | K1 / #14 | pending |
| 8 | The runtime memo key | `$__identityRuntime` on the Nuxt app | Removed with `useIdentityRuntime` | K1 / #14 | pending |
| 9 | Session and lifecycle blocks | `useIdentityAuthentication()` and `useIdentityTokenLifecycle(options)` read their `api`, `timing` and `logger` from the runtime | Take those as required parameters | K1 / #14 | pending |
| 10 | Permissions | `useIdentityPermissions(...)` reads the permissions adapter from the runtime | `createIdentityPermissions(...)`, with the adapter passed in | K1 / #14 | pending |
| 11 | Activity | `useIdentityActivity()` reads `timing.idleAfterMs` from the runtime | `createIdentityActivity(...)`, with the timing passed in | K1 / #14 | pending |
| 12 | Challenge | `useIdentityChallenge()` reads `challengeApi` and `logger` from the runtime | `createIdentityChallenge(...)`, with both passed in | K1 / #14 | pending |
| 13 | Passkey | `usePasskey()` reads `passkeyApi`, `passkeyCeremony` and `logger` from the runtime | `createPasskeyClient(...)`, with all three passed in | K1 / #14 | pending |
| 14 | Cookie names | The session store reads `cookies` from the runtime | The cookie adapter is given its names (see rows 16 and 19) | K1 / #14 | pending |
| 15 | The config type | `IdentityAppConfig` | `IdentityOptions` | K1 / #14 | pending |
| 16 | The store | `useSessionStore()`: session state and token presence in one Nuxt-bound composable | `createNuxtSessionStore(options)`, or `createIdentitySessionStore({ state, tokens })` for a non-Nuxt store; both implement `IdentitySessionStore` | K2 / #15 | pending |
| 17 | Cookie reload | `reloadCookie()` and `reloadExpiryCookie()` | `syncTokens()` | K2 / #15 | pending |
| 18 | Reading the access token | The `accessCookie` computed on the store | `readAccessToken()`, returning `{ present, expiresAtMs }` | K2 / #15 | pending |
| 19 | How token presence is found | Always from the `has_acc_tkn`, `has_rfrsh_tkn` and `acc_tkn_exp` marker cookies | A token adapter: `createCookieMarkerTokens({ names, jar })` (today's behaviour), `createInMemoryTokens()` or `createWebStorageTokens({ storage, keys })` | K2 / #15 | pending |
| 20 | The cookie jar | Nuxt `useCookie` refs, wired inside the store | `createNuxtCookieJar()`, a `CookieJarPort` | K2 / #15 | pending |
| 21 | Store type in the session service | `SessionServiceDeps.store` is `ReturnType<typeof useSessionStore>` | `SessionServiceDeps.store` is `IdentitySessionStore` | K2 / #15 | pending |
| 22 | Cross-tab exchange inputs | `createCrossTabExchange` reads the store's cookie reload functions and `accessCookie` | `createCrossTabExchange` takes `store.syncTokens` and `store.readAccessToken` | K2 / #15 | pending |
| 23 | Building the instance | `useIdentityInstance()`, called by the layer's plugin | `createIdentity(options)`, or `createIdentityInstance(parts)` when assembling by hand | K3 / #16 | pending |
| 24 | Keep-alive default | Always built; `useIdentityKeepAlive` takes it over once a component mounts | Built only when `options.keepAlive` (its timing) is set | K3 / #16 | pending |
| 25 | Late-bound handlers | `identity.session._keepAlive` and its four setters (`setIdleSource`, `setIdleRefreshDueHandler`, `setExpiredHandler`, `setPromptReloginHandler`) | Removed | K3 / #16 | pending |
| 26 | Keep-alive composable | `useIdentityKeepAlive({ openDialog, closeDialog, promptRelogin })` works on every instance | `useIdentityKeepAlive({ openDialog, closeDialog })`; on an instance built without keep-alive it throws a descriptive error | K3 / #16 | pending |
| 27 | Re-login prompt | `promptRelogin` option of `useIdentityKeepAlive` | `useIdentityRelogin(handler)`, which registers the handler and unregisters it when the component scope is disposed; `createReloginCoordinator()` underneath | K3 / #16 | pending |
| 28 | Who prompts for re-login | Auth recovery and the expiry handler use the keep-alive seam | Both prompt through the coordinator; with no handler registered it answers `false` | K3 / #16 | pending |
| 29 | Wake signals and authorization watch | Created inside `useIdentityInstance()` | Separate blocks, `bindWakeSignals(lifecycle, { document, window })` and `bindLifecycleToAuthorization(instance)`, so an instance without a lifecycle leaves no watcher behind | K3 / #16 | pending |
| 30 | Instance type | `IdentityInstance` is `ReturnType<typeof useIdentityInstance>` | `IdentityInstance<TUser>`, returned by `createIdentityInstance` and `createIdentity` | K3 / #16 | pending |
| 31 | Session memo key | `$__identitySession` | `$__identity:<name>:session` | K4 / #17 | pending |
| 32 | Cookie ref keys | `$__identityAccessTokenCookie`, `$__identityRefreshTokenCookie`, `$__identityAccessTokenExpiryCookie` | `$__identity:<name>:cookie:<cookieName>` | K4 / #17 | pending |
| 33 | Session state key | `useState("identity-session")` | `useState("identity-session:<name>")` (the SSR payload key; changes in one commit) | K4 / #17 | pending |
| 34 | Cross-tab lock name | `identityLockName()`, one name for the whole app | `identityLockName(name)`; `crossTab.lockName` overrides it. Instances sharing one refresh cookie must pass the same `lockName` | K4 / #17 | pending |
| 35 | Reading the instance | `useIdentity()` reads the one `$identityInstance` off the Nuxt app | `useIdentity(name?)`: the instance provided with `provideIdentity`, else the named instance on the Nuxt app, else the default | K4 / #17 | pending |
| 36 | Instance name | Not a concept; one instance per app | `"identity"` by default; each further instance takes its own name | K4 / #17 | pending |
| 37 | User shape | One global `IdentityUser` augmentation | The augmentation stays as the default binding for the auto-imported `useIdentity()`; the factories are generic over `TUser`, so a second instance can have another shape | K4 / #17 | pending |
| 38 | Booting | The layer registers `app/plugins/identity.ts` (`identityInstance`, `enforce: "pre"`, `parallel: true`) | The layer registers no plugin; the app writes `app/plugins/identity.ts` with `defineIdentityPlugin(options, { name?, enforce?, dependsOn?, parallel?, instanceName?, skipBootstrap? })` | K5 / #18 | pending |
| 39 | Extending the layer | Adding the layer plus `identity.api` boots the session | Adding the layer is inert until the app adds its plugin file | K5 / #18 | pending |
| 40 | Missing-config guard | The plugin refuses to boot, with a dev warning, when `identity.api` is unset | Removed; `api` is a required field of `IdentityOptions` | K5 / #18 | pending |
| 41 | Bootstrap policy | Inline in the layer's plugin | `bootstrapIdentityOnServer(instance, store)` and `bootstrapIdentityOnClient(instance, nuxtApp)`, with the policy unchanged | K5 / #18 | pending |
| 42 | Skipping the bootstrap | Not possible | `skipBootstrap: () => boolean` in the `defineIdentityPlugin` options | K5 / #18 | pending |
| 43 | Package contents | `files` ships `app`, including `app/plugins/identity.ts` | `app/plugins/` no longer exists in the package | K5 / #18 | pending |
| 44 | Step-up request | `sendCreateStepUpChallengeRequest(purpose: string)` on `IdentityChallengeApi`; custom clients implement it | `sendCreateStepUpChallengeRequest(request: StepUpChallengeRequest)` where `StepUpChallengeRequest = { purpose: string, value?: string }` | K6 / #19 | pending |
| 45 | Step-up call | `createStepUpChallenge(purpose)` from the challenge composable | `createStepUpChallenge(request)` on `createIdentityChallenge(...)` | K6 / #19 | pending |
| 46 | Step-up request body | `{ purpose }` | `{ purpose }`, or `{ purpose, value }` when `value` is set; `value` is omitted when undefined | K6 / #19 | pending |
| 47 | Step-up orchestration | Each app writes it by hand: create, prompt for the code, validate, return `challengeId` | `runStepUp({ create, prompt })` returns `{ challengeId }` or `null`; `prompt` is the app's own dialog | K6 / #19 | pending |
| 48 | Import paths | Deep imports such as `#layers/director-identity/app/session/…`, `…/app/core/…`, `…/app/utils/…`, `…/app/api/…`, `…/app/errors/…` | Imports from the supported barrels `app/kit/session`, `permissions`, `transport`, `challenge`, `errors`, `nuxt` and `index`; paths outside `app/kit/**` are unsupported | K7 / #20 | pending |
| 49 | Passkey transport | The app imports `transports/passkey` directly | Still imported directly; no kit barrel includes it, so `@simplewebauthn/browser` stays out of every other import | K7 / #20 | pending |
| 50 | Barrel boundary | None | `app/kit/index.ts` exports everything except `app/kit/nuxt.ts` and imports nothing from `#app` | K7 / #20 | pending |

K8 / #21 adds no row of its own. It fills in the complete before/after files for the rows
above, restructures the README, adds the 0.6.0 changeset (a minor bump that links here), and
sets every row to `done`.
