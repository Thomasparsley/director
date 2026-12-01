import type { GqlAppConfig } from "#layers/director-gql/app/types/appConfig";

import { pushGqlNotice } from "./utils/gqlNotices";

// Identity is not configured here any more: the app owns its plugin (`plugins/identity.ts`) and
// passes its options in as values.
export default defineAppConfig({
  // @directorkit/gql talks to the playground's own toy server (server/api/graphql.post.ts).
  gql: {
    // SSR fetches over HTTP like any other client, so the server side needs an absolute
    // URL — and it has to be built from the incoming request, since the port is whatever
    // the dev server or the E2E runner picked.
    url: () => import.meta.server
      ? new URL("/api/graphql", useRequestURL().origin).toString()
      : "/api/graphql",

    // The layer never assumes a toast system; it hands failures here and this app decides.
    notify: pushGqlNotice,
  } satisfies GqlAppConfig,
});
