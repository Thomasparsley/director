import { describe, expect, it, vi } from "vitest";

import { RefreshErrorResults } from "../errors/identityApiErrors";

import { makeFakeClock, makeFakeJar, makeFakeLock, makeJarApi, makeTab } from "./__testing__/crossTabDoubles";
import type { FakeJar } from "./__testing__/crossTabDoubles";
import { makeFakeApi, makeFakeStore, makeSession } from "./__testing__/sessionDoubles";
import { createCrossTabExchange } from "./crossTabExchange";
import { createIdentitySession } from "./sessionService";
import { SessionRecoveryOutcomes, SessionStatuses } from "./types";

/** Two tabs of one browser profile: one jar, one lock, one backend, each with its own store. */
function twoTabs(jarState: Partial<FakeJar>, withLock = true, apiOptions: { setsExpiry?: boolean } = {}) {
  const clock = makeFakeClock();
  const jar = makeFakeJar(jarState);
  const locks = makeFakeLock();
  const shared = withLock ? locks : undefined;
  const api = makeJarApi(jar, { clock, ...apiOptions });
  const a = makeTab({ jar, locks: shared, api, clock });
  const b = makeTab({ jar, locks: shared, api, clock });
  return { clock, jar, api, a, b, locks };
}

describe("createIdentitySession - one exchange per browser profile", () => {
  describe("refreshAccessToken", () => {
    it("sends one request when two tabs refresh at the same moment; the second adopts", async () => {
      const { clock, jar, api, a, b } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(a.store.applyExpiry).toHaveBeenCalledTimes(1);
      expect(b.store.applyExpiry).not.toHaveBeenCalled();
      expect(b.store.adoptSharedExpiry).toHaveBeenCalledTimes(1);
      expect(b.store.expiresAtMs.value).toBe(jar.expiresAtMs);
      expect(b.store.expiresAtMs.value).toBe(clock.now() + 30 * 60_000);
    });

    it("serialises three tabs into one request", async () => {
      const { clock, jar, api, a, b, locks } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });
      const c = makeTab({ jar, locks, api, clock });

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken(), c.session.refreshAccessToken()]);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(locks.maxConcurrent()).toBe(1);
    });

    it("still sends a forced refresh that nobody advanced, even with the expiry far away", async () => {
      const { api, a } = twoTabs({ expiresAtMs: 1_000_000 + 24 * 3_600_000 });

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(a.store.adoptSharedExpiry).not.toHaveBeenCalled();
    });

    it("does not mistake an old sibling refresh, which a stale ref missed, for a new one", async () => {
      const { jar, api, a } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });
      // A sibling renewed some time ago. This tab's ref still shows the old expiry; only the
      // jar knows the new one, and it was there before this tab queued.
      jar.expiresAtMs = 1_000_000 + 600_000;
      expect(a.store.accessCookie.value.expiresAtMs).toBe(1_000_000 + 5_000);

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(a.store.adoptSharedExpiry).not.toHaveBeenCalled();
    });

    it("exchanges rather than adopts for a legacy marker without an expiry", async () => {
      const { api, a, b } = twoTabs({ expiresAtMs: null }, true, { setsExpiry: false });

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);

      // The lock still serialises them, but with nothing to read each tab sends its own.
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(a.store.adoptSharedExpiry).not.toHaveBeenCalled();
      expect(b.store.adoptSharedExpiry).not.toHaveBeenCalled();
    });

    it("runs the exchange directly without Web Locks", async () => {
      const { api, a, b } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 }, false);

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);

      // Nothing queues the tabs, so both read the same jar before either request lands.
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
    });

    it("keeps the lock usable after a transient failure", async () => {
      const { api, a, b } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });
      api.sendRefreshAccessTokenRequest.mockResolvedValueOnce({ success: false, error: RefreshErrorResults.FailedToSendRequest });

      const [first, second] = await Promise.allSettled([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);

      expect(first.status).toBe("rejected");
      expect(second.status).toBe("fulfilled");
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
    });

    it("settles expired when the refresh is rejected inside the lock", async () => {
      const { jar, a } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });
      jar.hasRefresh = false;

      await a.session.refreshAccessToken();

      expect(a.store.clearToken).toHaveBeenCalled();
      expect(a.store.status.value).toBe(SessionStatuses.Expired);
    });

    it("takes the exchange once per call: it is not re-entrant", async () => {
      const store = makeFakeStore();
      const api = makeFakeApi();
      api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: true, value: { refreshAfter: "2030-01-01T00:00:00.000Z" } });
      const runExclusive = vi.fn((work: Parameters<ReturnType<typeof createCrossTabExchange>["runExclusive"]>[0]) =>
        work({ refreshedByPeer: () => false, recoveredByPeer: () => false }),
      );
      const session = createIdentitySession({
        store: store as unknown as Parameters<typeof createIdentitySession>[0]["store"],
        api: api as unknown as Parameters<typeof createIdentitySession>[0]["api"],
        fetchUser: vi.fn(),
        crossTab: { runExclusive: runExclusive as never },
      });

      await session.refreshAccessToken();
      expect(runExclusive).toHaveBeenCalledTimes(1);

      await session.recoverFromRefreshToken();
      expect(runExclusive).toHaveBeenCalledTimes(2);
    });

    it("never deadlocks on a real FIFO lock: one call, one hold", async () => {
      const { a, locks } = twoTabs({ expiresAtMs: 1_000_000 + 5_000 });

      // A nested `runExclusive` would queue behind itself and this would never settle.
      await a.session.refreshAccessToken();

      expect(locks.requested).toHaveLength(1);
    });
  });

  describe("recoverFromRefreshToken", () => {
    it("trades the refresh token once when two tabs wake together; both recover", async () => {
      const { api, a, b } = twoTabs({ present: false, expiresAtMs: null });

      const outcomes = await Promise.all([a.session.recoverFromRefreshToken(), b.session.recoverFromRefreshToken()]);

      expect(outcomes).toEqual([SessionRecoveryOutcomes.Recovered, SessionRecoveryOutcomes.Recovered]);
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(b.store.adoptSharedExpiry).toHaveBeenCalledTimes(1);
    });

    it("counts a reappeared access cookie as recovered, with no request", async () => {
      const { jar, api, a } = twoTabs({ present: false, expiresAtMs: null });
      // Another tab's exchange landed between this tab's view and its turn.
      jar.present = true;
      jar.expiresAtMs = 1_000_000 + 60_000;

      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Recovered);

      expect(api.sendRefreshAccessTokenRequest).not.toHaveBeenCalled();
    });

    it("still reports a rejection and an unreachable server", async () => {
      const { jar, api, a } = twoTabs({ present: false, expiresAtMs: null });

      api.sendRefreshAccessTokenRequest.mockResolvedValueOnce({ success: false, error: RefreshErrorResults.FailedToSendRequest });
      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Unreachable);

      jar.hasRefresh = false;
      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Rejected);
    });

    it("exchanges without a lock, both tabs sending their own request", async () => {
      const { api, a, b } = twoTabs({ present: false, expiresAtMs: null }, false);

      await Promise.all([a.session.recoverFromRefreshToken(), b.session.recoverFromRefreshToken()]);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
    });
  });

  it("changes nothing for a session built without a crossTab dependency", async () => {
    const store = makeFakeStore();
    const api = makeFakeApi();
    api.sendRefreshAccessTokenRequest.mockResolvedValue({ success: true, value: { refreshAfter: "2030-01-01T00:00:00.000Z" } });
    const { session } = makeSession(store, api);

    await session.refreshAccessToken();

    expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
    expect(store.adoptSharedExpiry).not.toHaveBeenCalled();
  });
});
