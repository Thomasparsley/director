import type { IdentityOptions } from "#layers/director-identity/app/kit/config";
// The one supported import outside `app/kit/**`: a kit barrel cannot re-export it without pulling
// `@simplewebauthn/browser` into every consumer (README, "Passkeys").
import { makePasskeyCeremony } from "#layers/director-identity/transports/passkey";

import { makeIdentityMockApi } from "./identityMockApi";
import { makePasskeyMockApi } from "./passkeyMockApi";

/**
 * The playground's identity options, as values. `plugins/identity.ts` passes them to
 * `identityPluginSetup`; `usePlaygroundPasskey` resolves the same object for the blocks it builds
 * by hand. One object, so the two cannot drift.
 *
 * The backend is an in-browser mock (demo / demo): the point is the consumer contract. Hand `api`
 * an object implementing `IdentityApi`, however your project talks to its backend.
 */
export const identityOptions: IdentityOptions = {
  api: makeIdentityMockApi(),

  // Both halves, because the layer reports passkey support only when it has both. The ceremony is
  // imported HERE, by the app, and not by the layer: `@simplewebauthn/browser` would otherwise land
  // in every consumer's TypeScript program (see transports/passkey.ts).
  passkeyApi: makePasskeyMockApi(),
  passkeyCeremony: makePasskeyCeremony(),
};
