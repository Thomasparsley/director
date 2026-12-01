import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { bootstrapIdentityOnClient, bootstrapIdentityOnServer } from "./bootstrapPolicy";
import { SessionStatuses } from "./types";
import type { SessionStatus } from "./types";

/**
 * The plugin glue around the policy, not the policy's decisions: `bootstrapPlan.spec.ts` holds
 * the decision table and `ssrBootstrap.spec.ts` what the session flags do. These specs pin what
 * the glue does with each answer: the early return, the status check, the hook.
 */

function makeInstance(status: SessionStatus = SessionStatuses.Unknown) {
  const bootstrap = vi.fn().mockResolvedValue(undefined);
  return { bootstrap, instance: { session: { bootstrap, status: ref(status) } } };
}

function makeStore(markers: { access?: boolean, refresh?: boolean }) {
  return { hasAccessToken: ref(markers.access === true), hasRefreshToken: ref(markers.refresh === true) };
}

function makeHost() {
  const callbacks: Array<() => void> = [];
  const hookOnce = vi.fn((_name: "app:suspense:resolve", callback: () => void) => {
    callbacks.push(callback);
  });
  return { host: { hooks: { hookOnce } }, hookOnce, fire: () => callbacks.splice(0).forEach(callback => callback()) };
}

describe("bootstrapIdentityOnServer", () => {
  it("returns early on DeferToClient: a refresh cookie and no access token is never spent on the server", async () => {
    const { bootstrap, instance } = makeInstance();

    await bootstrapIdentityOnServer(instance, makeStore({ refresh: true }));

    expect(bootstrap).not.toHaveBeenCalled();
    // Nothing settled it: it stays `unknown` for the client to recover, never `anonymous`.
    expect(instance.session.status.value).toBe(SessionStatuses.Unknown);
  });

  it("bootstraps with the token it was handed, and settles nothing when the backend is unreachable", async () => {
    const { bootstrap, instance } = makeInstance();

    await bootstrapIdentityOnServer(instance, makeStore({ access: true, refresh: true }));

    expect(bootstrap).toHaveBeenCalledExactlyOnceWith({
      hasToken: true,
      settleAnonymousOnFailure: false,
      canRecover: false,
    });
  });

  it("bootstraps a visitor with no cookies with hasToken false (the machine then settles anonymous with no call)", async () => {
    const { bootstrap, instance } = makeInstance();

    await bootstrapIdentityOnServer(instance, makeStore({}));

    expect(bootstrap).toHaveBeenCalledExactlyOnceWith({
      hasToken: false,
      settleAnonymousOnFailure: false,
      canRecover: false,
    });
  });

  it("blocks on the bootstrap: the server must settle before it renders", async () => {
    const { bootstrap, instance } = makeInstance();
    let finish!: () => void;
    bootstrap.mockReturnValue(new Promise<void>((resolve) => {
      finish = resolve;
    }));
    let done = false;

    const pending = bootstrapIdentityOnServer(instance, makeStore({ access: true })).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);

    finish();
    await pending;
    expect(done).toBe(true);
  });
});

describe("bootstrapIdentityOnClient", () => {
  it("registers one hook on app:suspense:resolve while the session is unknown, and does not bootstrap before it fires", () => {
    const { bootstrap, instance } = makeInstance(SessionStatuses.Unknown);
    const { host, hookOnce, fire } = makeHost();

    bootstrapIdentityOnClient(instance, host);

    expect(hookOnce).toHaveBeenCalledExactlyOnceWith("app:suspense:resolve", expect.any(Function));
    // Not before the first client render: a session that flips during hydration mismatches the markup.
    expect(bootstrap).not.toHaveBeenCalled();

    fire();

    expect(bootstrap).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    SessionStatuses.Anonymous,
    SessionStatuses.Authenticated,
    SessionStatuses.Authenticating,
    SessionStatuses.Expired,
  ])("registers nothing when the payload already settled the session (%s)", (status) => {
    const { bootstrap, instance } = makeInstance(status);
    const { host, hookOnce, fire } = makeHost();

    bootstrapIdentityOnClient(instance, host);
    fire();

    expect(hookOnce).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("does not block: it returns before the bootstrap runs, and the hook does not wait for it", () => {
    const { bootstrap, instance } = makeInstance();
    bootstrap.mockReturnValue(new Promise<void>(() => {}));
    const { host, fire } = makeHost();

    expect(bootstrapIdentityOnClient(instance, host)).toBeUndefined();
    expect(fire()).toBeUndefined();
    expect(bootstrap).toHaveBeenCalledOnce();
  });
});
