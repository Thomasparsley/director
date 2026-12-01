/**
 * What an instance does about its first session, on each side of the render.
 *
 * Tier 0: no Nuxt import. The one Nuxt thing the client half touches, the hook registry, is
 * described structurally ({@link BootstrapHost}), so both functions run in a unit spec from
 * fakes. `defineIdentityPlugin` picks the side and calls the matching one; an app that writes
 * its own plugin calls them itself.
 *
 * The policy is the one the layer's own plugin always had. Three rules, none of them
 * negotiable, because getting one wrong is a page that flickers or a refresh token that is lost:
 *
 * - **SSR never rotates a refresh token.** An access token that is gone while the refresh cookie
 *   lives is `DeferToClient`: return early, and leave the session `unknown`. Only the browser owns
 *   the cookie jar the successor token has to land in.
 * - **An unreachable backend settles nothing.** The server bootstraps with
 *   `settleAnonymousOnFailure: false`, so "the call got no answer" leaves the session `unknown`
 *   (the client asks again) rather than rendering a logged-out page. A token the API *rejected*
 *   is an answer and does settle `anonymous`.
 * - **The client bootstraps after hydration, without blocking.** Only while the session is still
 *   `unknown`, and on `app:suspense:resolve`, never before: a session that flips while Vue is
 *   hydrating makes the first client render disagree with the server's markup.
 */
import type { IdentityInstance } from "./identityInstance";
import { planSsrSession, SessionBootstrapPlans } from "./bootstrapPlan";
import type { IdentitySessionStore } from "./storeContract";
import { SessionStatuses } from "./types";

/** The slice of a Nuxt app the client policy needs: the hook it registers on. */
export interface BootstrapHost {
  hooks: {
    hookOnce: (name: "app:suspense:resolve", callback: () => void) => unknown
  }
}

/** What the server policy reads of the instance: it only ever bootstraps. */
type ServerBootstrappable = { session: Pick<IdentityInstance["session"], "bootstrap"> };

/** What the client policy reads of the instance: the status to check, and the bootstrap. */
type ClientBootstrappable = { session: Pick<IdentityInstance["session"], "bootstrap" | "status"> };

/**
 * SSR: resolve the session from the incoming cookies so the first paint and the hydration payload
 * already reflect the real login state. Blocking is right here, the server must settle before it
 * renders. `store` is the instance's own store (`createNuxtSessionStore({ cookieNames, name })`),
 * whose cookie refs read the incoming request's cookie header.
 */
export async function bootstrapIdentityOnServer(
  instance: ServerBootstrappable,
  store: Pick<IdentitySessionStore, "hasAccessToken" | "hasRefreshToken">,
): Promise<void> {
  const hasToken = store.hasAccessToken.value;
  const hasRefreshToken = store.hasRefreshToken.value;

  // The cookies-to-branch decision is a pure function, readable as a table and tested as one
  // (`bootstrapPlan.ts`). `DeferToClient` is the returning visitor whose access token has died
  // under a still-live refresh cookie: the exchange rotates the token, and only the browser owns
  // the jar. The session stays `unknown`, NOT `anonymous`, which would settle it and stop the
  // client from trying.
  const { plan } = planSsrSession({ hasAccessToken: hasToken, hasRefreshToken });
  if (plan === SessionBootstrapPlans.DeferToClient) {
    return;
  }

  await instance.session.bootstrap({
    hasToken,
    settleAnonymousOnFailure: false,
    canRecover: false,
  });
}

/**
 * Client: when the payload never settled the session (a client-only route, SSR could not reach the
 * backend, or SSR handed over a refresh-cookie recovery), bootstrap WITHOUT blocking app boot,
 * once, after the first client render. Route guards that need the answer sooner call
 * `whenSettled()`, which starts the same single-flight bootstrap on demand.
 *
 * Registers nothing when the session is already settled.
 */
export function bootstrapIdentityOnClient(instance: ClientBootstrappable, nuxtApp: BootstrapHost): void {
  if (instance.session.status.value !== SessionStatuses.Unknown) {
    return;
  }
  nuxtApp.hooks.hookOnce("app:suspense:resolve", () => {
    void instance.session.bootstrap();
  });
}
