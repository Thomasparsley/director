# `@directorkit/identity` 0.6.0 — migration guide

This is the guide for moving an app from `@directorkit/identity` 0.5.x to 0.6.0. 0.6.0 is a
breaking release: it turns the layer from an installation into a kit. There are no
deprecation aliases and no compatibility layer, so every consumer rewrites its wiring once,
against this file.

The release is described in three parts: [why](#why) (ADR-0024), [the table](#the-table) with one
row per change an existing app has to make, and [complete before/after files](#complete-before-and-after-files)
for the pieces an app writes. Every row is `done`: it describes what 0.6.0 ships, checked against
the code. The README's block table lists every export an app may use.

Two things to know before you read the table:

1. **Keep-alive is now opt-in.** An app that relied on `useIdentityKeepAlive` must pass
   `keepAlive` in its identity options, or the composable throws. Re-login is a separate seam
   (`useIdentityRelogin`) and works without keep-alive.
2. **Extending the layer does nothing until the app adds its own plugin file.** The layer no
   longer registers a plugin; the app writes `app/plugins/identity.ts` with
   `identityPluginSetup` inside a literal `defineNuxtPlugin`.

## Why

### ADR-0024: The identity layer is a kit, not an installation

**Status.** Accepted, shipped in 0.6.0. Implementation was tracked by the epic
[#9](https://github.com/Thomasparsley/director/issues/9); the table below records each change.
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
  builds it with `defineNuxtPlugin({ …, setup: identityPluginSetup(options, …) })`. The layer registers no plugin.
- **Three tiers, and a tier never reaches upward.**
  - Tier 0, primitives: pure logic with no Nuxt import (the session state machine, the store
    contract, the token lifecycle, the keep-alive controller, auth recovery, the cross-tab
    exchange, the permission walkers, the REST clients, the re-login coordinator, options).
  - Tier 1, adapters: the pieces that bind tier 0 to Nuxt (the Nuxt cookie jar, the Nuxt
    session store, the composables that register a component's dialog or re-login handler,
    the wake-signal and authorization bindings).
  - Tier 2, preset: the assembled default (`createIdentity`, `identityPluginSetup`, the
    bootstrap policy).
- **Keep-alive is opt-in.** An instance builds the keep-alive host only when the options ask
  for it. Idle then never gates renewal in an app that did not ask.
- **Re-login is its own seam.** Auth recovery and the default expiry handler prompt through a
  re-login coordinator, which an app registers a handler with whether or not it uses
  keep-alive. One pending prompt is shared by all callers; with no handler it declines.
- **Instances are named, and every key derives from the name.** The default name is
  `"identity"`. The Nuxt payload key, the memo keys, the cookie-ref keys and the cross-tab lock
  name (`identityLockName(name)`, overridable by `crossTab.lockName`) all derive from it. The
  default instance keeps today's keys byte for byte, so an app with one instance sees no change.
  The factories are generic over the user type.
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
and the GitHub issue that owns the row. Every row is `done`.

| # | Area | Today (0.5.x) | In 0.6.0 | Issue | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Where config lives | `identity` in `app/app.config.ts`, typed with `satisfies IdentityAppConfig` | An `IdentityOptions` object (`app/config.ts`, tier 0, no Nuxt import) that the app passes in, normalised by `resolveIdentityOptions(options)` into `ResolvedIdentityOptions`. Fields keep today's names (`api`, `challengeApi`, `passkeyApi`, `passkeyCeremony`, `timing`, `cookies`, `permissions`, `logger`) and add `crossTab?: { lockName?, locks? }`. Defaults are today's: `defaultIdentityTiming`, `defaultIdentityCookieNames`, a noop logger, `lockName` = `identityLockName()`, `locks` left `undefined` in the resolved options (`resolveIdentityOptions` reads no browser global); `createIdentity` applies `browserLockManager()`, i.e. `navigator.locks` where there is one, to an `undefined` value, and `false` means no lock. Opt in to keep-alive with `keepAlive: true` or its timing (row 24). The resolved `cookies` field keeps the options' name; the old runtime called it `cookieNames` | K1 / #14 | done |
| 2 | Reading config from `app.config` | Always; `useIdentityRuntime()` does it | Only if the app calls the opt-in `resolveIdentityOptionsFromAppConfig()` (`app/composables/`), the one module that reads `useAppConfig()`. It throws `IdentityNotConfiguredError` when `identity.api` is unset and hands back the objects the app wrote, not Nuxt's reactive proxies. It takes the instance name (`resolveIdentityOptionsFromAppConfig(name?)`) and stamps it onto the result, so what is built from it lines up with the instance a plugin registers. There is one `identity` entry in app config, so a second instance that reads it shares its `api` and cookie names (row 51). The layer's own plugin is gone (rows 38 to 43); nothing in the layer calls it | K1 / #14 | done |
| 3 | The API | `api: ({ logger }) => ({ ...makeIdentityApiClient(...), fetchUser })`, a lazy factory called once per app | `api: IdentityApi`, a plain object built by the app: `api: { ...makeIdentityApiClient(url, { logger }), fetchUser }` | K1 / #14 | done |
| 4 | Optional APIs | `challengeApi` and `passkeyApi` are factories taking `{ logger }` | `challengeApi` and `passkeyApi` are plain objects in `IdentityOptions`. A block that needs one takes it as a parameter: `createIdentityChallenge` requires `api`; `createPasskeyClient` takes `passkeyApi` and `passkeyCeremony` as `T | undefined` and keeps answering `NotConfigured` / `isAvailable() === false` when either is missing | K1 / #14 | done |
| 5 | Passkey ceremony | `passkeyCeremony: () => PasskeyCeremony` | `passkeyCeremony: makePasskeyCeremony()`, a plain `PasskeyCeremony` value in `IdentityOptions`; still built by the app from `transports/passkey` | K1 / #14 | done |
| 6 | Factory context | `IdentityApiFactoryContext` (`{ logger }`) handed to the factories | Removed. There are no factories, so nothing is handed to them. The app builds its clients with whatever logger it likes; `resolveIdentityOptions` does not inject one into `api`. `IdentityOptions.logger` still supplies the layer's own blocks, one logger per scope | K1 / #14 | done |
| 7 | The runtime object | `useIdentityRuntime()`, `IdentityRuntime`, the `has…` flags and the getters that throw when unconfigured | Removed. A missing `api` is a type error (it is required in `IdentityOptions`), or an `IdentityNotConfiguredError` from the app-config resolver | K1 / #14 | done |
| 8 | The runtime memo key | `$__identityRuntime` on the Nuxt app | Removed with `useIdentityRuntime` | K1 / #14 | done |
| 9 | Session and lifecycle blocks | `useIdentityAuthentication()`, `useIdentityTokenLifecycle(options)` and `useIdentityKeepAlive(options)` read their `api`, `timing` and `logger` from the runtime (`useIdentityKeepAlive` through `useIdentityRuntime()`) | Same names; each takes what it needs as required parameters. `useIdentityAuthentication({ api, logger, store, crossTab })`; `useIdentityTokenLifecycle({ store, timing, logger, refresh, recoverSession, … })`; `useIdentityKeepAlive({ openDialog, closeDialog })` (K3 took `timing`, `logger` and `promptRelogin` out, rows 26 and 27). `createIdentity(options)` (K3, row 23) takes the `ResolvedIdentityOptions` and builds all of them; `useIdentityAuthentication` stays memoised per app, so the first caller's parameters win | K1 / #14 | done |
| 10 | Permissions | `useIdentityPermissions(...)` reads the permissions adapter from the runtime | `createIdentityPermissions(user, isAuthorized, adapter)`, with `adapter: IdentityPermissionsAdapter | undefined` passed in. `IdentityPermissionsAdapter` moved to `types/permissions.ts` | K1 / #14 | done |
| 11 | Activity | `useIdentityActivity()` reads `timing.idleAfterMs` from the runtime | `createIdentityActivity({ timing })`, which reads only `timing.idleAfterMs` | K1 / #14 | done |
| 12 | Challenge | `useIdentityChallenge()` reads `challengeApi` and `logger` from the runtime, and the session store and service itself | `createIdentityChallenge({ api, logger, store, auth })`; `store` needs only `applyExpiry` and `auth` only `authenticate`. It no longer throws on first use for want of a challenge API: the parameter is required | K1 / #14 | done |
| 13 | Passkey | `usePasskey()` reads `passkeyApi`, `passkeyCeremony` and `logger` from the runtime, and the session store and service itself | `createPasskeyClient({ passkeyApi, passkeyCeremony, logger, store, auth })`; `usePasskey` is gone. K8 changed the signature again (row 54): it takes the identity instance in place of `store` and `auth` | K1 / #14 | done |
| 14 | Cookie names | The session store reads `cookies` from the runtime | `createNuxtSessionStore({ cookieNames })` (K2; `useSessionStore` before it) takes the names as a required parameter (callers pass `options.cookies`). No module under `app/session/` reads app config any more; the cookie adapter in K2 will take `names` the same way (see rows 16 and 19) | K1 / #14 | done |
| 15 | The config type | `IdentityAppConfig` (`types/appConfig.ts`) | `IdentityOptions` (`app/config.ts`); `types/appConfig.ts` is deleted | K1 / #14 | done |
| 16 | The store | `useSessionStore({ cookieNames })`: session state and token presence in one Nuxt-bound composable (and `ReturnType<typeof useSessionStore>` wherever a type was needed) | `createNuxtSessionStore({ cookieNames })` (tier 1, generic over `TUser`, default `IdentityUser`) builds the same store: the state machine in `useState("identity-session")` and presence from the marker cookies. For a store with no Nuxt in it, `createIdentitySessionStore({ state, tokens })` (tier 0) joins `createSessionState()` (plain refs; it accepts the ref that should back it) with a token adapter. Both return `IdentitySessionStore`, declared in `session/storeContract.ts`. `useSessionStore` and `session/store.ts` are deleted. `createNuxtSessionStore` takes only `cookieNames`, as `useSessionStore` did; K4 added `name?`, which picks the state key (row 33) | K2 / #15 | done |
| 17 | Cookie reload | `reloadCookie()` and `reloadExpiryCookie()` on the store | `syncTokens()`: one synchronous re-read of the whole shared token view (all three markers). The expiry-only variant is gone; the token lifecycle's own injected hooks (`reloadCookie`, `reloadExpiry` in `TokenLifecycleDeps`) keep their names and are both wired to `store.syncTokens()` | K2 / #15 | done |
| 18 | Reading the access token | The `accessCookie` computed on the store | `readAccessToken()`, returning `{ present, expiresAtMs }` (`AccessTokenView`, now declared in `session/storeContract.ts` and still re-exported from `session/crossTabExchange.ts`). It is a view as of the last `syncTokens()` | K2 / #15 | done |
| 19 | How token presence is found | Always from the `has_acc_tkn`, `has_rfrsh_tkn` and `acc_tkn_exp` marker cookies | A token adapter (`IdentityTokens`, tier 0, `session/tokenAdapters.ts`). `createCookieMarkerTokens({ names, jar })` is today's behaviour exactly, with `sharedAcrossTabs: true`; `names` is the resolved `cookies` option. `createInMemoryTokens()` holds the token in JS: the app writes it with `setTokens({ accessToken?, refreshToken?, expiresAtMs? })` (omitted leaves a field alone, `null` clears it); `syncTokens()` does nothing and `sharedAcrossTabs` is `false`. `createWebStorageTokens({ storage, keys: { accessToken, refreshToken, accessTokenExpiry } })` stores the token text and the expiry in epoch milliseconds under those keys, with the same `setTokens`; `sharedAcrossTabs` is `true` exactly when `storage` is `localStorage`. All three take their first view at creation and move on at `syncTokens()` (or on their own writes). The two adapters the app writes carry `expiryWrittenByApp`: the store takes the later of their shared expiry and the tab's own (the `refreshAfter` of the last login or refresh), so an expiry the app wrote at login cannot outlive the refresh that superseded it and loop the renewal timer. The cookie adapter is unchanged: its marker is the server's, and it leads (K3) | K2 / #15 | done |
| 20 | The cookie jar | Nuxt `useCookie` refs, wired inside the store and memoised under `$__identityAccessTokenCookie`, `$__identityRefreshTokenCookie` and `$__identityAccessTokenExpiryCookie` | `createNuxtCookieJar()` (tier 1), a `CookieJarPort { read(name), expire(name), notify(name) }`: read-only `useCookie` refs memoised per app, one per cookie name, under one memo object (`$__identityCookieRefs`) for the default instance and per-instance keys for a named one (K4, row 32); `notify` reads `document.cookie` into the ref synchronously and then calls `refreshCookie`; `expire` clears `document.cookie` and the ref. `read` returns the cookie as text (`useCookie` decodes `true` and digits). The jar creates a ref on the first `read` of a name, so a Nuxt context must be active then; `createCookieMarkerTokens` reads each name once at creation | K2 / #15 | done |
| 21 | Store type in the session service | `SessionServiceDeps.store` is `ReturnType<typeof useSessionStore>`; so are the `store` parameters of `useIdentityAuthentication` and `useIdentityTokenLifecycle` | `SessionServiceDeps.store`, and those parameters, are `IdentitySessionStore`; `createIdentityChallenge` takes `Pick<IdentitySessionStore, "applyExpiry">` (and `createPasskeyClient` did until K8, row 54) | K2 / #15 | done |
| 22 | Cross-tab exchange inputs | `createCrossTabExchange` reads the store's cookie reload functions and `accessCookie` | The exchange's dependencies keep their names (`reloadTokens`, `readAccessToken`); `useIdentityAuthentication` wires them to `store.syncTokens` and `store.readAccessToken`. A store with `sharedAcrossTabs: false` gets no exchange at all (every exchange runs as it is, and `crossTab.locks` is ignored), because no other tab can see its tokens; `true` keeps today's lock | K2 / #15 | done |
| 23 | Building the instance | `useIdentityInstance()`, called by the layer's plugin | `createIdentity(options)` (tier 2, `composables/createIdentity.ts`; `options` is the `ResolvedIdentityOptions`) builds the Nuxt-bound blocks and assembles them with `createIdentityInstance(parts)` (tier 0, `session/identityInstance.ts`, no Nuxt; it builds no timer, listener or watcher). `parts` is `{ store, session, crossTab?, lifecycle?, permissions?, keepAlive?, relogin, authRecovery? }`; an absent optional part leaves its member `undefined` (`session.lifecycle`, `session.keepAlive`), a no-op (`session.recoverAuth`) or the no-adapter default (`permissions`). `createIdentity` warns in dev when an instance of the same name already exists on the app (K4 made that a per-name check). `identityPluginSetup` (row 38) calls `createIdentity`; `useIdentityInstance` is gone | K3 / #16 | done |
| 24 | Keep-alive default | Always built; `useIdentityKeepAlive` takes it over once a component mounts | Built only when the options set `keepAlive: true` (timing from `timing`) or `keepAlive: { keepAliveCountdownMs?, keepAliveSafetyMarginMs?, idleAfterMs? }` (an override over `timing`). The resolved value is `ResolvedIdentityOptions.keepAlive`, `undefined` when not opted in. Without it idle never gates renewal. **An app that relied on `useIdentityKeepAlive` must add `keepAlive` to its options, or the composable throws** | K3 / #16 | done |
| 25 | Late-bound handlers | `identity.session._keepAlive` and its four setters (`setIdleSource`, `setIdleRefreshDueHandler`, `setExpiredHandler`, `setPromptReloginHandler`) | Removed. The late binding moved into the keep-alive host (`session/keepAliveHost.ts`): `identity.session.keepAlive` is `{ timing, logger, expiresAtMs, refreshSession(), expireSession(reason), attach({ isIdle, onIdleRefreshDue, onExpired }) => detach }`, present only when the instance has keep-alive. `identity.session.lifecycle` exposes the renewal timer (a forced refresh is `identity.session.lifecycle?.refreshNow()`) | K3 / #16 | done |
| 26 | Keep-alive composable | `useIdentityKeepAlive({ openDialog, closeDialog, promptRelogin })` works on every instance | `useIdentityKeepAlive({ openDialog, closeDialog })`. Timing and logger come from the instance's host, so the `timing` and `logger` parameters go too. On an instance built without keep-alive it throws `IdentityNotConfiguredError` (`configKey` `"keepAlive"`) naming the option to pass. It attaches to the host and detaches when the component scope is disposed | K3 / #16 | done |
| 27 | Re-login prompt | `promptRelogin` option of `useIdentityKeepAlive` | `useIdentityRelogin(handler)` (tier 1), where `handler(reason) => Promise<boolean> \| boolean` resolves `true` once the user is signed back in. It registers the handler with the instance's coordinator (`identity.session.relogin`) and unregisters it when the scope is disposed; it returns the unregister function. `createReloginCoordinator()` (tier 0) is `{ register(handler) => unregister, prompt(reason) => Promise<boolean> }`: one pending prompt shared by all callers, `false` with no handler, `false` when the handler throws or rejects; the latest registered handler answers and unregistering it hands the seat back to the previous one | K3 / #16 | done |
| 28 | Who prompts for re-login | Auth recovery and the expiry handler use the keep-alive seam | Both prompt through the coordinator; with no handler registered it answers `false`. Auth recovery prompts with `"auth-error"`. The default expiry handler (no keep-alive dialog attached) prompts with the expiry reason and, when the answer is `false`, does the bare local logout it always did (`clearToken()`, `setAnonymous()`), so an app that registers nothing sees no change. A registered handler is the opt-in: it also sees expiries, not only 401s. With keep-alive attached, the dialog takes the expiry first, as before | K3 / #16 | done |
| 29 | Wake signals and authorization watch | Created inside `useIdentityInstance()` | Separate tier-1 blocks, both called by `createIdentity` on the client (as `useIdentityInstance` did): `bindWakeSignals(lifecycle, { document, window })` resyncs the lifecycle on visibility, focus, online and pageshow; `bindLifecycleToAuthorization(instance)` resumes the lifecycle while authorized and pauses it otherwise, and does nothing for an instance without `session.lifecycle`. `useIdentityTokenLifecycle` no longer listens for wake signals, and re-arms on an expiry change as before. A tier-0 assembly via `createIdentityInstance` binds nothing and calls them itself | K3 / #16 | done |
| 30 | Instance type | `IdentityInstance` is `ReturnType<typeof useIdentityInstance>` | `IdentityInstance<TUser>` (default `IdentityUser`, `session/identityInstance.ts`), returned by `createIdentityInstance` and `createIdentity`; `IdentityParts<TUser>` is its input. The surface keeps its five top-level members (`viewer`, `permissions`, `session`, `login`, `logout`); `session` gains `relogin`, `keepAlive` and `lifecycle` (K8 adds `adopt`, row 54) and loses `_keepAlive`. `IdentitySession<TUser>` moved with it. `createIdentitySession`, `useIdentityAuthentication`, `useIdentityTokenLifecycle` and `createNuxtSessionStore` are generic over `TUser` | K3 / #16 | done |
| 31 | Session memo key | `$__identitySession` | The default instance keeps `$__identitySession`; a named instance uses `$__identity:<name>:session` (`session/instanceKeys.ts`, `identityKeys(name).sessionMemo`) | K4 / #17 | done |
| 32 | Cookie ref keys | `$__identityAccessTokenCookie`, `$__identityRefreshTokenCookie`, `$__identityAccessTokenExpiryCookie` (0.4); in 0.5 one memo object, `$__identityCookieRefs`, keyed by cookie name | `createNuxtCookieJar({ name? })`: the default instance keeps `$__identityCookieRefs`; a named instance memoises one ref per cookie under `$__identity:<name>:cookie:<cookieName>`. Two instances never share a ref, even when they read the same cookie name | K4 / #17 | done |
| 33 | Session state key | `useState("identity-session")` | `createNuxtSessionStore({ cookieNames, name? })`: the default instance keeps `identity-session`; a named instance uses `identity-session:<name>`. This is the SSR payload key, and it is derived in one place, so it changes for named instances only and the default is untouched | K4 / #17 | done |
| 34 | Cross-tab lock name | `identityLockName(instanceName = "identity")` already took a name; every caller passed the default | The instance name is now passed through: `resolveIdentityOptions` defaults `crossTab.lockName` to `identityLockName(name)`, so each named instance takes its own lock and `crossTab.lockName` still overrides it. Instances that deliberately share one refresh cookie must pass the same `lockName` | K4 / #17 | done |
| 35 | Reading the instance | `useIdentity()` reads the one `$identityInstance` off the Nuxt app | `useIdentity<TUser = IdentityUser>(name?)`: the instance published with `provideIdentity(instance, name?)` to the component subtree (built on `tryProvide`), else the instance on the Nuxt app (`$identityInstance`, or `$identityInstance:<name>`), else `IdentityInstanceMissingError`. A name that is not found throws; it does not fall back to the default instance. `useIdentityRelogin(handler, name?)` and `useIdentityKeepAlive(options, name?)` take the name too | K4 / #17 | done |
| 36 | Instance name | Not a concept; one instance per app | `IdentityOptions.name`, `"identity"` by default (resolved onto `ResolvedIdentityOptions.name`); each further instance takes its own name. `createIdentity` warns in dev on a duplicate name only | K4 / #17 | done |
| 37 | User shape | One global `IdentityUser` augmentation | The augmentation stays as the default binding for the auto-imported `useIdentity()`. `IdentityApi`, `IdentityPermissionsAdapter`, `IdentityOptions`, `ResolvedIdentityOptions`, `createIdentity`, `createNuxtSessionStore` and `useIdentity` are generic over `TUser` (default `IdentityUser`), inferred from `api`, so a second instance can have another shape | K4 / #17 | done |
| 38 | Booting | The layer registers `app/plugins/identity.ts` (`identityInstance`, `enforce: "pre"`, `parallel: true`), which resolves `identity` from `app.config`, builds the instance, bootstraps the session and provides it | The layer registers no plugin. The app writes `app/plugins/identity.ts`: a literal `defineNuxtPlugin({ name, enforce, dependsOn?, parallel, setup: identityPluginSetup(options, { instanceName?, skipBootstrap? }) })`. The metadata is the app's, written as literals, because Nuxt reads `name`, `enforce`, `dependsOn` and `parallel` only from a literal `defineNuxtPlugin(...)` call at build time; a wrapper such as the earlier `defineIdentityPlugin` lost them (order 0 instead of `pre`), so it was dropped. `identityPluginSetup` (tier 2, `composables/identityPluginSetup.ts`, auto-imported) returns the `setup`. `options` is an `IdentityOptions` object, or `(nuxtApp) => IdentityOptions` for options that need the Nuxt app. The setup resolves the options under the instance name (`instanceName`, which wins over `options.name`, default `"identity"`), builds the instance with `createIdentity`, bootstraps it unless `skipBootstrap()` returns `true`, and provides it as `$identityInstance` (default name) or `$identityInstance:<name>`. Today's plugin values are the ones to write: `name: "identityInstance"`, `enforce: "pre"`, `parallel: true`. For a named instance the convention is `name: "identityInstance:<instanceName>"`. `dependsOn` lists plugins to wait for (a GraphQL client, a tenant resolver); a plugin that calls `useIdentity()` in its setup lists `"identityInstance"`. Every per-instance thing is threaded from the one name: the store and its cookie jar (so SSR reads the instance's own cookies), the provide key and the state key. `useIdentity(name?)` reads it back and throws for a name that was not provided; it never falls back to the default | K5 / #18 | done |
| 39 | Extending the layer | Adding the layer plus `identity.api` boots the session | Adding the layer is inert until the app adds its plugin file: `app/plugins/identity.ts` with `identityPluginSetup` inside a literal `defineNuxtPlugin`. Nothing in the layer registers itself, and the layer's `nuxt.config.ts` registers no plugin. An app that only extends the layer and sets `identity` in `app.config` gets no instance, and `useIdentity()` throws `IdentityInstanceMissingError` | K5 / #18 | done |
| 40 | Missing-config guard | The plugin refuses to boot, with a dev warning, when `identity.api` is unset | Removed. `api` is a required field of `IdentityOptions`, so a missing one is a type error in the app's plugin file. The opt-in `resolveIdentityOptionsFromAppConfig(name?)` still throws `IdentityNotConfiguredError` when `identity.api` is unset | K5 / #18 | done |
| 41 | Bootstrap policy | Inline in the layer's plugin | `bootstrapIdentityOnServer(instance, store)` and `bootstrapIdentityOnClient(instance, nuxtApp)` (tier 0, `session/bootstrapPolicy.ts`, no Nuxt import; the client half needs only `nuxtApp.hooks.hookOnce`), policy verbatim. Server: `store` is the instance's own `createNuxtSessionStore({ cookieNames, name })`; with no access token and a refresh cookie (`DeferToClient`) it returns early and the session stays `unknown`; otherwise it awaits `bootstrap({ hasToken, settleAnonymousOnFailure: false, canRecover: false })`, so an unreachable backend settles nothing. Client: only while the session is `unknown`, it registers one `hookOnce("app:suspense:resolve")` that starts `bootstrap()` without blocking; a settled session registers nothing. `identityPluginSetup` calls the server half on the server and the client half in the browser | K5 / #18 | done |
| 42 | Skipping the bootstrap | Not possible | `skipBootstrap: () => boolean` in the `identityPluginSetup` options. It is called once, when the plugin runs, on both sides of the render. On `true` the instance is still built and provided, but neither bootstrap half runs: the session stays `unknown` until something calls `identity.session.bootstrap()` or `whenSettled()` | K5 / #18 | done |
| 43 | Package contents | `files` ships `app`, including `app/plugins/identity.ts` | `packages/identity/app/plugins/` is deleted, so `files` (`app`, `transports`, `nuxt.config.ts`) ships no plugin. A spec holds that: the directory does not exist, the layer calls `defineNuxtPlugin` nowhere, the playground's plugin is held to the literal form, and `nuxt.config.ts` registers nothing | K5 / #18 | done |
| 44 | Step-up request | `sendCreateStepUpChallengeRequest(purpose: string)` on `IdentityChallengeApi`; custom clients implement it | `sendCreateStepUpChallengeRequest(request: StepUpChallengeRequest)` where `StepUpChallengeRequest = { purpose: string, value?: string }` | K6 / #19 | done |
| 45 | Step-up call | `createStepUpChallenge(purpose)` from the challenge composable | `createStepUpChallenge(request)` on `createIdentityChallenge(...)`; the request goes to the API as is. `completeStepUpChallenge(challengeId, code)` is unchanged | K6 / #19 | done |
| 46 | Step-up request body | `{ purpose }` | `{ purpose }`, or `{ purpose, value }` when `value` is set; `value` is omitted when undefined. The failure mapping is unchanged | K6 / #19 | done |
| 47 | Step-up orchestration | Each app writes it by hand: create, prompt for the code, validate, return `challengeId` | `runStepUp({ create, prompt })` (tier 0, `app/core/stepUp.ts`; no Nuxt, no dialog) returns `{ challengeId }` or `null`. `create` is a thunk, e.g. `() => createStepUpChallenge({ purpose, value })`; `prompt(challengeId, mfaType)` is the app's own dialog and resolves with `{ success: true }` once the code validated, `{ success: false }` when it did not, or `null` on cancel. `null` comes back when creation fails (no prompt), on cancel and on a validation failure. Exports are re-homed to `app/kit/challenge.ts` in K7 | K6 / #19 | done |
| 48 | Import paths | Deep imports such as `#layers/director-identity/app/session/…`, `…/app/core/…`, `…/app/utils/…`, `…/app/api/…`, `…/app/errors/…`, `…/app/config`, `…/app/composables/…` | Imports from the seven barrels `#layers/director-identity/app/kit/session`, `permissions`, `transport`, `challenge`, `errors`, `config` and `nuxt`, or from `app/kit/index` for everything except `nuxt`. Paths outside `app/kit/**` are unsupported and free to move; the one exception is `transports/passkey` (row 49). The playground imports identity from `app/kit/**` only, and a spec greps its tree for anything else. The module augmentation of the user type moves with it: `declare module "#layers/director-identity/app/kit/session" { interface IdentityUser { … } }`, where it was `…/app/types/user`. Every name in #20's export table is exported by the barrel the table gives. The kit also exports the types those signatures mention, and more values than #20's table: `SessionStatuses` and `SessionExpiredReasons` (which app code compares against), `useIdentity` (the read side of `provideIdentity`) and the thrown errors (row 55) | K7 / #20 | done |
| 49 | Passkey transport | The app imports `transports/passkey` directly | Still imported directly, and now a stated exception: `#layers/director-identity/transports/passkey` is the one supported path outside `app/kit/**`. It cannot be re-exported from a barrel, because every file under `app/` joins the consumer's TypeScript program and a barrel importing it would put `@simplewebauthn/browser` in front of every consumer. No barrel imports it (a spec holds that), so `@simplewebauthn/browser` stays out of every other import. `makePasskeyApiClient` and `createPasskeyClient` come from the kit barrels | K7 / #20 | done |
| 50 | Barrel boundary | None | `app/kit/index.ts` exports everything except `app/kit/nuxt.ts`. Nothing reachable from it, nor from `session`, `permissions`, `transport`, `challenge`, `errors` or `config`, imports Nuxt, `#app`, `@simplewebauthn/browser` or `transports/passkey` (the only non-layer imports are `vue` and the erased `Result` type of `@directorkit/common`). Two specs hold it: an import-closure spec and a fixture that imports `app/kit/index.ts` with `#app` and `@simplewebauthn/browser` mocked to throw | K7 / #20 | done |
| 51 | Two instances on the same cookie names | Not a concept; one instance per app | In dev, `createNuxtSessionStore` (so `createIdentity` too) warns once per instance and cookie when another instance on the same Nuxt app already reads one of the marker cookie names, naming both instances and the cookie; it never throws. The cookies are one login in the browser, so logging out of one expires the cookies the other is still reading. Give each instance its own `cookies` (and the same `crossTab.lockName` only when two handles on one refresh cookie are deliberate). Tracked per Nuxt app, in a `WeakMap` keyed by the app, so it adds no property to it. The same instance building its store twice (the plugin's SSR bootstrap) is not a clash | K5 / #18 | done |
| 52 | Step-up types | `StepUpCreateResult` and `StepUpPromptResult` live in `app/core/stepUp.ts`, reachable only by a deep import | Exported as types from `app/kit/challenge` next to `runStepUp`, with `RunStepUpOptions` and `StepUpChallengeRequest`. They are what an app's own `create` thunk and dialog must answer, and a type costs nothing at runtime | K7 / #20 | done |
| 53 | A bearer instance | Not possible: the store was always the cookie-marker store | A second instance named `"bearer"` on `createInMemoryTokens()`, assembled from `createIdentitySessionStore`, `createSessionState`, `createIdentitySession`, `createReloginCoordinator` (`app/kit/session`) and `createIdentityInstance` (`app/kit/nuxt`), and provided as `identityInstance:bearer` by a plugin named `identityInstance:bearer`. It builds no `createNuxtSessionStore`, so it claims no cookie name and triggers no shared-cookie dev warning. The playground's `/bearer` page and `plugins/identityBearer.ts` are the worked example, and the README's first recipe | K7 / #20 | done |
| 54 | Passkey client inputs | `createPasskeyClient({ passkeyApi, passkeyCeremony, logger, store, auth })` (row 13): the app built a second `createNuxtSessionStore` and reached for the auto-imported `useIdentityAuthentication` to have a `store` and an `auth` to pass | `createPasskeyClient({ identity, passkeyApi, passkeyCeremony, logger })`: `identity` is the instance (`useIdentity()`). It reads only `identity.session.adopt`, a new member of the instance's `session` group: `{ applyExpiry, authenticate }`, the same store and session service the instance was built on. `IdentityInstance` still exposes neither the whole store nor the whole session service. `CreatePasskeyClientOptions` loses `store` and `auth` and gains `identity`. A passkey client built from a second store no longer exists, so it cannot drift from the instance. `createIdentityChallenge` is unchanged (`{ api, logger, store, auth }`); `identity.session.adopt` satisfies both `store` and `auth`, so an app passes it for each | K8 / #21 | done |
| 55 | Thrown errors | Reachable only through `#layers/director-identity/app/errors/identityError` | Exported from `app/kit/errors` beside the result vocabularies: `IdentityError` (the abstract base), `IdentityErrorKinds`, `IdentityInstanceMissingError`, `IdentityNotConfiguredError`, `TokenRefreshFailedError`, and the `IdentityErrorKind` type. An app catches `IdentityError`, or switches on `kind`. They are the errors `useIdentity`, `useIdentityKeepAlive`, `resolveIdentityOptionsFromAppConfig` and the refresh loop throw | K8 / #21 | done |
| 56 | Composables outside the kit | `useIdentityAuthentication`, `useIdentityTokenLifecycle` and `useIdentityRememberMe` auto-import, and an app could call them | They still auto-import (Nuxt scans `app/composables/**`) but are not kit exports, so they are unsupported and free to move. App code uses `useIdentity`, `useIdentityRelogin`, `useIdentityKeepAlive` and the blocks in the README's table. A playground spec fails if any file under `playground/` uses a non-kit identity composable through auto-import | K8 / #21 | done |
| 57 | Package version | 0.5.0 | 0.6.0 (a minor bump: the project is pre-1.0 and breaking changes ride the minor). One changeset links to this guide. `@directorkit/common` gets a patch changeset, because K4 changed its published source: `app/utils/injection.ts` imports `hasInjectionContext`, `inject` and `provide` from `vue` explicitly | K8 / #21 | done |

### Row 38 in full: the app's plugin file

`fetchMeSomehow`, `isMaintenanceWindow`, `bearerApi`, `identityApiUrl` and `gqlClient` below are
placeholders for your own code and plugin names; they are not exports of the layer.

```ts
// app/plugins/identity.ts
import { makeIdentityApiClient } from "#layers/director-identity/app/kit/transport";
import { LoginErrorResults } from "#layers/director-identity/app/kit/errors";

export default defineNuxtPlugin({
  // Written out here, as literals: Nuxt reads these four only from a literal defineNuxtPlugin call.
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  dependsOn: ["gqlClient"], // optional: identity after the app's GraphQL client
  setup: identityPluginSetup(
    () => ({
      api: {
        ...makeIdentityApiClient(useRuntimeConfig().public.identityApiUrl),
        fetchUser: async () => {
          const me = await fetchMeSomehow(); // placeholder
          return me
            ? { success: true, value: me }
            : { success: false, error: LoginErrorResults.FailedToFetchMe };
        },
      },
      keepAlive: true, // only if the app uses useIdentityKeepAlive
    }),
    {
      skipBootstrap: () => isMaintenanceWindow(), // placeholder; the session stays unknown
    },
  ),
});
```

A second instance is a second plugin file with its own cookies and its own plugin name:

```ts
// app/plugins/identity-bearer.ts
export default defineNuxtPlugin({
  name: "identityInstance:bearer", // the convention: identityInstance:<instanceName>
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup(
    { api: bearerApi, cookies: { hasAccessToken: "b_acc", hasRefreshToken: "b_ref", accessTokenExpiry: "b_exp" } },
    { instanceName: "bearer" }, // provided as $identityInstance:bearer
  ),
});
// anywhere: useIdentity("bearer")
```

The playground's own file is the short form: the same literal call with `setup: identityPluginSetup(identityOptions)`.

K7 / #20 added rows 48 to 50, 52 and 53; K8 / #21 added rows 54 to 57.

## Complete before and after files

Each pair is the whole file an app has in 0.5.x and the whole file it has in 0.6.0. The
placeholders (`fetchMeSomehow`, `makeMyLogger`, `openMySignInDialog`, `openMyCountdownDialog`,
`askForCode`, `identityApiUrl`) stand for your own code; everything else is a real name.

### 1. The identity options and the plugin (rows 1 to 7, 38, 39)

Before, in 0.5.x: the layer registered the plugin, and `app.config.ts` held the configuration.

```ts
// app/app.config.ts (0.5.x)
import type { IdentityAppConfig } from "#layers/director-identity/app/types/appConfig";
import { makeIdentityApiClient } from "#layers/director-identity/app/utils/identityApi";
import { makePasskeyApiClient } from "#layers/director-identity/app/utils/passkeyApi";
import { LoginErrorResults } from "#layers/director-identity/app/errors/identityApiErrors";
import { makePasskeyCeremony } from "#layers/director-identity/transports/passkey";

export default defineAppConfig({
  identity: {
    // A factory, called once per app with the layer's logger.
    api: ({ logger }) => ({
      ...makeIdentityApiClient(identityApiUrl, { logger }),
      fetchUser: async () => {
        const me = await fetchMeSomehow();
        return me
          ? { success: true, value: me }
          : { success: false, error: LoginErrorResults.FailedToFetchMe };
      },
    }),
    passkeyApi: ({ logger }) => makePasskeyApiClient(identityApiUrl, { logger }),
    passkeyCeremony: () => makePasskeyCeremony(),
    cookies: { hasAccessToken: "has_acc_tkn", hasRefreshToken: "has_rfrsh_tkn", accessTokenExpiry: "acc_tkn_exp" },
  } satisfies IdentityAppConfig,
});
```

After, in 0.6.0: the options are values in a plain module, and the app owns the plugin file. The
app config no longer holds `identity`, and the layer has no `app/plugins/identity.ts`.

```ts
// app/utils/identityOptions.ts (0.6.0)
import type { IdentityOptions } from "#layers/director-identity/app/kit/config";
import { LoginErrorResults } from "#layers/director-identity/app/kit/errors";
import { makeIdentityApiClient, makePasskeyApiClient } from "#layers/director-identity/app/kit/transport";
// The one supported import outside `app/kit/**`.
import { makePasskeyCeremony } from "#layers/director-identity/transports/passkey";

export const identityOptions: IdentityOptions = {
  // A plain object: the app passes the logger to the client itself.
  api: {
    ...makeIdentityApiClient(identityApiUrl, { logger: makeMyLogger("Identity:Api") }),
    fetchUser: async () => {
      const me = await fetchMeSomehow();
      return me
        ? { success: true, value: me }
        : { success: false, error: LoginErrorResults.FailedToFetchMe };
    },
  },
  passkeyApi: makePasskeyApiClient(identityApiUrl, { logger: makeMyLogger("Identity:PasskeyApi") }),
  passkeyCeremony: makePasskeyCeremony(),
  cookies: { hasAccessToken: "has_acc_tkn", hasRefreshToken: "has_rfrsh_tkn", accessTokenExpiry: "acc_tkn_exp" },
  logger: scope => makeMyLogger(scope),
  keepAlive: true, // only if the app uses useIdentityKeepAlive (row 24)
};
```

```ts
// app/plugins/identity.ts (0.6.0)
import { identityPluginSetup } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

export default defineNuxtPlugin({
  // Literals, because Nuxt reads these four only from a literal defineNuxtPlugin call.
  name: "identityInstance",
  enforce: "pre",
  parallel: true,
  // dependsOn: ["gqlClient"], // identity after the app's GraphQL client
  setup: identityPluginSetup(identityOptions),
});
```

A plugin of the app's own that calls `useIdentity()` in its setup now lists
`dependsOn: ["identityInstance"]`.

### 2. The user type (row 48)

```ts
// app/types/identityUser.d.ts (0.5.x)
declare module "#layers/director-identity/app/types/user" {
  interface IdentityUser {
    name: string
    email: string
  }
}

export {};
```

```ts
// app/types/identityUser.d.ts (0.6.0)
declare module "#layers/director-identity/app/kit/session" {
  interface IdentityUser {
    name: string
    email: string
  }
}

export {};
```

### 3. Keep-alive and re-login in a component (rows 24 to 28)

```vue
<!-- app/components/SessionGuard.vue (0.5.x) -->
<script setup lang="ts">
// Keep-alive was always built; timing, logger and promptRelogin were parameters.
const runtime = useIdentityRuntime();
useIdentityKeepAlive({
  timing: runtime.timing,
  logger: runtime.logger("Identity:KeepAlive"),
  openDialog: deadlineMs => openMyCountdownDialog(deadlineMs),
  closeDialog: () => closeMyCountdownDialog(),
  promptRelogin: reason => openMySignInDialog(reason),
});
</script>
```

```vue
<!-- app/components/SessionGuard.vue (0.6.0) -->
<script setup lang="ts">
import { useIdentityKeepAlive, useIdentityRelogin } from "#layers/director-identity/app/kit/nuxt";

// Needs `keepAlive: true` in the identity options, or this throws IdentityNotConfiguredError.
useIdentityKeepAlive({
  openDialog: deadlineMs => openMyCountdownDialog(deadlineMs),
  closeDialog: () => closeMyCountdownDialog(),
});

// Re-login is its own seam now, and works without keep-alive.
useIdentityRelogin(async reason => await openMySignInDialog(reason)); // true once signed in again
</script>
```

### 4. The passkey composable (rows 13, 21, 54)

```ts
// app/composables/usePasskeyClient.ts (0.5.x)
// usePasskey() read everything from the runtime; the app only called it.
export function usePasskeyClient() {
  return usePasskey();
}
```

```ts
// app/composables/usePasskeyClient.ts (0.6.0)
import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createPasskeyClient, useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

export function usePasskeyClient() {
  const options = resolveIdentityOptions(identityOptions);

  return createPasskeyClient({
    identity: useIdentity(), // only `identity.session.adopt` is read
    passkeyApi: options.passkeyApi,
    passkeyCeremony: options.passkeyCeremony,
    logger: options.logger("Identity:Passkey"),
  });
}
```

### 5. MFA and step-up (rows 12, 44 to 47)

```ts
// app/composables/useStepUp.ts (0.5.x)
export function useStepUp() {
  const { createStepUpChallenge, completeStepUpChallenge } = useIdentityChallenge();

  async function approve(userId: string) {
    const challenge = await createStepUpChallenge("delete-user"); // a bare purpose string
    if (!challenge.success) {
      return null;
    }
    const code = await askForCode(challenge.value.mfaType);
    if (!code) {
      return null;
    }
    const validated = await completeStepUpChallenge(challenge.value.challengeId, code);
    return validated.success ? { challengeId: challenge.value.challengeId } : null;
  }

  return { approve };
}
```

```ts
// app/composables/useStepUp.ts (0.6.0)
import { runStepUp } from "#layers/director-identity/app/kit/challenge";
import { resolveIdentityOptions } from "#layers/director-identity/app/kit/config";
import { createIdentityChallenge, useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { identityOptions } from "../utils/identityOptions";

export function useStepUp() {
  const identity = useIdentity();
  const options = resolveIdentityOptions(identityOptions);
  const { createStepUpChallenge, completeStepUpChallenge } = createIdentityChallenge({
    api: options.challengeApi!, // required: a missing challenge API is the app's wiring mistake
    logger: options.logger("Identity:Challenge"),
    store: identity.session.adopt, // needs only applyExpiry
    auth: identity.session.adopt, // needs only authenticate
  });

  // runStepUp writes the orchestration once; `value` binds the approval to its target.
  const approve = (userId: string) => runStepUp({
    create: () => createStepUpChallenge({ purpose: "delete-user", value: userId }),
    prompt: (challengeId, mfaType) => askForCode(mfaType, code => completeStepUpChallenge(challengeId, code)),
  });

  return { approve };
}
```

A custom `IdentityChallengeApi` implements `sendCreateStepUpChallengeRequest(request: StepUpChallengeRequest)`,
where it implemented `sendCreateStepUpChallengeRequest(purpose: string)`.

### 6. A second instance (rows 31 to 37, 51, 53)

Not possible in 0.5.x. In 0.6.0 it is a second plugin file with its own name and its own cookies (or
no cookies, on a token adapter; see the README's recipes).

```ts
// app/plugins/identity-impersonation.ts (0.6.0)
import { identityPluginSetup } from "#layers/director-identity/app/kit/nuxt";

export default defineNuxtPlugin({
  name: "identityInstance:impersonation", // the convention: identityInstance:<instanceName>
  enforce: "pre",
  parallel: true,
  setup: identityPluginSetup(
    { api: impersonationApi, cookies: { hasAccessToken: "imp_acc", hasRefreshToken: "imp_ref", accessTokenExpiry: "imp_exp" } },
    { instanceName: "impersonation" }, // provided as $identityInstance:impersonation
  ),
});
// anywhere: useIdentity("impersonation")
```

### 7. Route guards, permissions and imports (rows 35, 48)

Route guards and permission checks keep their shape: `useIdentity()`, `identity.session.whenSettled()`,
`identity.permissions.hasPermission(...)`. What changes is where names come from. Every deep import
becomes a kit import:

| 0.5.x | 0.6.0 |
| --- | --- |
| `#layers/director-identity/app/utils/identityApi`, `.../utils/identityChallengeApi`, `.../utils/passkeyApi`, `.../api/request` | `#layers/director-identity/app/kit/transport` |
| `#layers/director-identity/app/errors/identityApiErrors`, `.../errors/passkeyErrors`, `.../errors/identityError` | `#layers/director-identity/app/kit/errors` |
| `#layers/director-identity/app/core/permissions` | `#layers/director-identity/app/kit/permissions` |
| `#layers/director-identity/app/session/types`, `.../session/sessionService`, `.../types/user` | `#layers/director-identity/app/kit/session` |
| `#layers/director-identity/app/types/appConfig` | `#layers/director-identity/app/kit/config` (`IdentityOptions`) |
| `#layers/director-identity/app/composables/*` | `#layers/director-identity/app/kit/nuxt` |
| `#layers/director-identity/transports/passkey` | unchanged: the one supported path outside the kit |

### 8. The order to migrate in

1. Move `identity` out of `app.config.ts` into an `IdentityOptions` object (file 1), unwrapping every
   factory into a plain value.
2. Write `app/plugins/identity.ts` (file 1). Until it exists the layer boots nothing.
3. Add `keepAlive: true` if the app used `useIdentityKeepAlive`, and move its `promptRelogin` to
   `useIdentityRelogin` (file 3).
4. Replace each removed composable (`usePasskey`, `useIdentityChallenge`, `useIdentityRuntime`) with
   its factory (files 4 and 5).
5. Rewrite the imports and the user-type augmentation (files 2 and 7).
6. Give a second instance its own plugin, name and cookies (file 6).
7. Run the app's typecheck: every removed name is a compile error, none is a silent change.
