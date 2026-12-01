import { identityOptions } from "../utils/identityOptions";

// The app owns its identity plugin: extending @directorkit/identity registers nothing, so this
// file is what boots the session. `defineIdentityPlugin` (auto-imported from the layer) builds the
// instance, bootstraps its session (on the server before render, on the client after hydration)
// and provides it, so `useIdentity()` finds it. The options live in `utils/identityOptions.ts`.
export default defineIdentityPlugin(identityOptions);
