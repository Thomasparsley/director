import { describe, expect, it } from "vitest";

import { RefreshErrorResults } from "../errors/identityApiErrors";
import { TokenRefreshFailedError } from "../errors/identityError";

import { makeFakeClock, makeFakeJar, makeFakeLock, makeJarApi, makeTab } from "./__testing__/crossTabDoubles";
import type { FakeJar } from "./__testing__/crossTabDoubles";
import { SessionExpiredReasons, SessionRecoveryOutcomes, SessionStatuses } from "./types";

type Answer = { success: false, error: RefreshErrorResults };

const stale: Answer = { success: false, error: RefreshErrorResults.Stale };
const missing: Answer = { success: false, error: RefreshErrorResults.Missing };

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !condition(); i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(condition()).toBe(true);
}

/**
 * Tabs of one browser profile over a lock that also says whether it is held, so a spec can tell a
 * request sent inside the lock from one sent outside it. Every request and logout lands in `log`.
 */
function setup(jarState: Partial<FakeJar>, apiOptions: { setsExpiry?: boolean, gate?: () => Promise<void> } = {}) {
  const clock = makeFakeClock();
  const jar = makeFakeJar(jarState);
  const base = makeFakeLock();
  const log: string[] = [];
  const held = { value: false };
  const locks = {
    ...base,
    request: <T>(name: string, callback: () => Promise<T>) =>
      base.request(name, async () => {
        held.value = true;
        try {
          return await callback();
        }
        finally {
          held.value = false;
        }
      }),
  };
  const api = makeJarApi(jar, { clock, ...apiOptions });
  const jarRefresh = api.sendRefreshAccessTokenRequest.getMockImplementation()!;
  api.sendRefreshAccessTokenRequest.mockImplementation(async () => {
    log.push("refresh");
    return jarRefresh();
  });
  api.sendLogoutRequest.mockImplementation(async () => {
    log.push(held.value ? "logout:in-lock" : "logout:outside-lock");
    await Promise.resolve();
    log.push("logout:done");
  });

  /** Scripts the next answers of the refresh endpoint; later calls fall back to the jar API. */
  function answer(...results: Array<Answer | null>): void {
    for (const result of results) {
      api.sendRefreshAccessTokenRequest.mockImplementationOnce(async () => {
        log.push("refresh");
        return result ?? jarRefresh();
      });
    }
  }

  const tab = () => makeTab({ jar, locks, api, clock });
  return { jar, api, locks, log, answer, tab };
}

describe("createIdentitySession - the 401 split", () => {
  describe("refreshAccessToken", () => {
    it("retries a stale answer once and applies the success", async () => {
      const { api, answer, tab, log } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(stale);

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(a.store.applyExpiry).toHaveBeenCalledTimes(1);
      expect(a.store.setExpired).not.toHaveBeenCalled();
      expect(a.store.clearToken).not.toHaveBeenCalled();
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
      expect(log).toEqual(["refresh", "refresh"]);
    });

    it("retries a missing answer once and applies the success", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(missing);

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(a.store.applyExpiry).toHaveBeenCalledTimes(1);
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
    });

    it("releases the lock between the stale answer and its retry", async () => {
      // A legacy backend (no expiry cookie), so b's turn cannot make a's retry adopt.
      const { api, answer, tab, locks } = setup({ expiresAtMs: null }, { setsExpiry: false });
      const a = tab();
      const b = tab();
      answer(stale);

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);

      // a (stale), then b takes its turn, then a's retry: three separate holds of the lock.
      expect(locks.requested).toHaveLength(3);
      expect(locks.maxConcurrent()).toBe(1);
      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(3);
      expect(b.store.applyExpiry).toHaveBeenCalledTimes(1);
      expect(a.store.applyExpiry).toHaveBeenCalledTimes(1);
    });

    it("adopts instead of retrying when a sibling rotated in between", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { api, answer, tab, jar, locks } = setup({ expiresAtMs: 1_000_000 + 5_000 }, { gate: () => gate });
      const a = tab();
      const b = tab();
      answer(stale);

      const done = Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken()]);
      // a's stale answer is in, b holds the lock (its request waits on the gate), a's retry is queued.
      await waitUntil(() => locks.requested.length === 3);
      release();
      await done;

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(b.store.applyExpiry).toHaveBeenCalledTimes(1);
      expect(a.store.applyExpiry).not.toHaveBeenCalled();
      expect(a.store.adoptSharedExpiry).toHaveBeenCalledTimes(1);
      expect(a.store.expiresAtMs.value).toBe(jar.expiresAtMs);
      expect(a.store.setExpired).not.toHaveBeenCalled();
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
    });

    it("settles RefreshRejected on a second stale answer and logs out once, inside the lock", async () => {
      const { api, answer, tab, log } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(stale, stale);

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(api.sendLogoutRequest).toHaveBeenCalledTimes(1);
      expect(log).toEqual(["refresh", "refresh", "logout:in-lock", "logout:done"]);
      expect(a.store.clearToken).toHaveBeenCalled();
      expect(a.store.status.value).toBe(SessionStatuses.Expired);
      expect(a.store.expiredReason.value).toBe(SessionExpiredReasons.RefreshRejected);
    });

    it("keeps the lock until the logout has finished, so a queued sibling waits", async () => {
      const { answer, tab, log, locks } = setup({ expiresAtMs: null }, { setsExpiry: false });
      const a = tab();
      const b = tab();
      const c = tab();
      // Lock order: a (stale), b and c (the jar answers), then a's retry (stale again) -> logout.
      answer(stale, null, null, stale);

      await Promise.all([a.session.refreshAccessToken(), b.session.refreshAccessToken(), c.session.refreshAccessToken()]);

      const logoutAt = log.indexOf("logout:in-lock");
      expect(logoutAt).toBeGreaterThan(-1);
      // Nothing is sent between the logout starting and finishing.
      expect(log[logoutAt + 1]).toBe("logout:done");
      expect(locks.maxConcurrent()).toBe(1);
    });

    it("still settles when the logout request fails", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(stale, stale);
      api.sendLogoutRequest.mockRejectedValue(new Error("offline"));

      await a.session.refreshAccessToken();

      expect(a.store.expiredReason.value).toBe(SessionExpiredReasons.RefreshRejected);
    });

    it("settles RefreshRejected on a second missing answer without clearing or logging out", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(missing, missing);

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
      expect(a.store.clearToken).not.toHaveBeenCalled();
      expect(a.store.status.value).toBe(SessionStatuses.Expired);
      expect(a.store.expiredReason.value).toBe(SessionExpiredReasons.RefreshRejected);
    });

    it("logs out and clears for a final stale answer after a missing one", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(missing, stale);

      await a.session.refreshAccessToken();

      expect(api.sendLogoutRequest).toHaveBeenCalledTimes(1);
      expect(a.store.clearToken).toHaveBeenCalled();
      expect(a.store.status.value).toBe(SessionStatuses.Expired);
    });

    it("does not retry a plain Unauthorized: the session is dead", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer({ success: false, error: RefreshErrorResults.Unauthorized });

      await a.session.refreshAccessToken();

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
      expect(a.store.status.value).toBe(SessionStatuses.Expired);
    });

    it("throws for the retry loop when the retry hits a transient failure", async () => {
      const { api, answer, tab } = setup({ expiresAtMs: 1_000_000 + 5_000 });
      const a = tab();
      answer(stale, { success: false, error: RefreshErrorResults.FailedToSendRequest });

      await expect(a.session.refreshAccessToken()).rejects.toBeInstanceOf(TokenRefreshFailedError);

      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
      expect(a.store.setExpired).not.toHaveBeenCalled();
    });
  });

  describe("recoverFromRefreshToken", () => {
    it("retries a stale answer once and reports Recovered on success", async () => {
      const { api, answer, tab } = setup({ present: false, expiresAtMs: null });
      const a = tab();
      answer(stale);

      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Recovered);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(a.store.clearToken).not.toHaveBeenCalled();
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
    });

    it("reports Rejected with the cookie cleared after two stale answers, logging out once in the lock", async () => {
      const { api, answer, tab, log } = setup({ present: false, expiresAtMs: null });
      const a = tab();
      answer(stale, stale);

      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Rejected);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(2);
      expect(api.sendLogoutRequest).toHaveBeenCalledTimes(1);
      expect(log).toContain("logout:in-lock");
      expect(a.store.clearToken).toHaveBeenCalled();
    });

    it("reports Rejected after two missing answers without clearing or logging out", async () => {
      const { api, answer, tab } = setup({ present: false, expiresAtMs: null });
      const a = tab();
      answer(missing, missing);

      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Rejected);

      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
      expect(a.store.clearToken).not.toHaveBeenCalled();
    });

    it("adopts when a sibling recovered between the stale answer and the retry", async () => {
      const { api, tab, jar } = setup({ present: false, expiresAtMs: null });
      const a = tab();
      // The sibling's recovery lands in the jar while this tab is between its two holds.
      api.sendRefreshAccessTokenRequest.mockImplementationOnce(async () => {
        jar.present = true;
        jar.expiresAtMs = 1_000_000 + 60_000;
        return stale;
      });

      await expect(a.session.recoverFromRefreshToken()).resolves.toBe(SessionRecoveryOutcomes.Recovered);

      expect(api.sendRefreshAccessTokenRequest).toHaveBeenCalledTimes(1);
      expect(a.store.adoptSharedExpiry).toHaveBeenCalledTimes(1);
      expect(api.sendLogoutRequest).not.toHaveBeenCalled();
    });
  });
});
