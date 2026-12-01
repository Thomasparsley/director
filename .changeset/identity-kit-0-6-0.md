---
"@directorkit/identity": minor
---

Identity is a kit, not an installation: 0.6.0 is a breaking release with no deprecation aliases, and
every consumer rewrites its wiring once. **Read the
[migration guide](https://github.com/Thomasparsley/director/blob/main/docs/identity-migration-0.6.md)**
(`docs/identity-migration-0.6.md`): 57 rows, each with the 0.5.x form and the 0.6.0 form, and
complete before/after files.

- Extending the layer does nothing until the app writes its own plugin file:
  `defineNuxtPlugin({ name: "identityInstance", enforce: "pre", parallel: true, setup: identityPluginSetup(options) })`.
  The layer registers no plugin.
- Configuration is values the app passes in (`IdentityOptions`, resolved by `resolveIdentityOptions`),
  not `app.config.identity`. `api`, `challengeApi` and `passkeyApi` are plain objects, not factories.
  Reading `app.config` survives as the opt-in `resolveIdentityOptionsFromAppConfig()`.
- One explicit assembly (`createIdentityInstance`, with `createIdentity` as the Nuxt preset), a store
  contract with three token adapters (cookie markers, in memory, web storage), keep-alive opt-in
  (`keepAlive` in the options) and re-login as its own seam (`useIdentityRelogin`).
- Named instances: `useIdentity(name?)`, with every key derived from the name. Each instance needs its
  own cookie names; a dev warning fires when two share them.
- Step-up takes a request object: `createStepUpChallenge({ purpose, value? })`, and `runStepUp` writes
  the orchestration once.
- `createPasskeyClient({ identity, passkeyApi, passkeyCeremony, logger })` takes the identity instance
  in place of `store` and `auth`, through the new narrow `identity.session.adopt`
  (`{ applyExpiry, authenticate }`).
- One supported surface: `app/kit/{session,permissions,transport,challenge,errors,config,nuxt,index}`,
  with every export listed in the README's block table (a spec holds the two together). `app/kit/errors`
  now also exports what the layer throws (`IdentityError`, `IdentityErrorKinds`,
  `IdentityInstanceMissingError`, `IdentityNotConfiguredError`, `TokenRefreshFailedError`). Paths outside
  `app/kit/**` are unsupported and free to move; `transports/passkey` is the one exception.
- The README is restructured around the assembled default, the block table and six recipes.
