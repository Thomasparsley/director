import { afterEach, describe, expect, it, vi } from "vitest";

import {
  browserLockManager,
  createCrossTabExchange,
  identityLockName,
  passThroughCrossTab,
} from "./crossTabExchange";
import type { AccessTokenView, LockManagerLike } from "./crossTabExchange";
import { makeFakeLock } from "./__testing__/crossTabDoubles";

const NOW = 1_000_000;

/** A jar the test moves by hand, and a view that only follows it when `reloadTokens` runs. */
function setup(initial: AccessTokenView, locks: LockManagerLike | undefined = makeFakeLock()) {
  const jar = { ...initial };
  let seen: AccessTokenView = { ...initial };
  const reloadTokens = vi.fn(() => {
    seen = { ...jar };
  });
  const exchange = createCrossTabExchange({
    locks,
    lockName: "lock",
    now: () => NOW,
    reloadTokens,
    readAccessToken: () => seen,
  });
  return { jar, exchange, reloadTokens };
}

describe("identityLockName", () => {
  it("defaults to the identity instance", () => {
    expect(identityLockName()).toBe("directorkit.identity:identity:token-exchange");
  });

  it("carries the instance name", () => {
    expect(identityLockName("admin")).toBe("directorkit.identity:admin:token-exchange");
  });
});

describe("browserLockManager", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hands back navigator.locks", () => {
    const locks = makeFakeLock();
    vi.stubGlobal("navigator", { locks });

    expect(browserLockManager()).toBe(locks);
  });

  it("is undefined without Web Locks", () => {
    vi.stubGlobal("navigator", {});

    expect(browserLockManager()).toBeUndefined();
  });

  it("is undefined without a navigator at all", () => {
    vi.stubGlobal("navigator", undefined);

    expect(browserLockManager()).toBeUndefined();
  });
});

describe("createCrossTabExchange", () => {
  it("runs the work under the named lock", async () => {
    const locks = makeFakeLock();
    const { exchange } = setup({ present: true, expiresAtMs: null }, locks);

    await expect(exchange.runExclusive(() => Promise.resolve("done"))).resolves.toBe("done");

    expect(locks.requested).toEqual(["lock"]);
  });

  it("runs the work directly when there are no locks", async () => {
    const { exchange } = setup({ present: true, expiresAtMs: null }, undefined);

    await expect(exchange.runExclusive(() => Promise.resolve(7))).resolves.toBe(7);
  });

  it("lets only one exchange hold the lock at a time", async () => {
    const locks = makeFakeLock();
    const { exchange } = setup({ present: true, expiresAtMs: null }, locks);
    const order: string[] = [];

    const first = exchange.runExclusive(async () => {
      order.push("first:start");
      await Promise.resolve();
      await Promise.resolve();
      order.push("first:end");
    });
    const second = exchange.runExclusive(async () => {
      order.push("second:start");
    });
    await Promise.all([first, second]);

    expect(order).toEqual(["first:start", "first:end", "second:start"]);
    expect(locks.maxConcurrent()).toBe(1);
  });

  it("releases the lock when the work throws", async () => {
    const { exchange } = setup({ present: true, expiresAtMs: null });

    await expect(exchange.runExclusive(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");

    await expect(exchange.runExclusive(() => Promise.resolve("next"))).resolves.toBe("next");
  });

  describe("refreshedByPeer", () => {
    it("is true when the expiry is in the future and strictly newer than before queueing", async () => {
      const { jar, exchange } = setup({ present: true, expiresAtMs: NOW + 1_000 });

      const seen = await exchange.runExclusive((peer) => {
        jar.expiresAtMs = NOW + 60_000;
        return Promise.resolve(peer.refreshedByPeer());
      });

      expect(seen).toBe(true);
    });

    it("is false when nobody advanced the expiry, however far away it is", async () => {
      const { exchange } = setup({ present: true, expiresAtMs: NOW + 24 * 3_600_000 });

      const seen = await exchange.runExclusive(peer => Promise.resolve(peer.refreshedByPeer()));

      expect(seen).toBe(false);
    });

    it("is false when the new expiry is already in the past", async () => {
      const { jar, exchange } = setup({ present: true, expiresAtMs: NOW - 5_000 });

      const seen = await exchange.runExclusive((peer) => {
        jar.expiresAtMs = NOW - 1_000;
        return Promise.resolve(peer.refreshedByPeer());
      });

      expect(seen).toBe(false);
    });

    it("is false for a legacy marker with no expiry", async () => {
      const { jar, exchange } = setup({ present: true, expiresAtMs: null });

      const seen = await exchange.runExclusive((peer) => {
        jar.present = true;
        return Promise.resolve(peer.refreshedByPeer());
      });

      expect(seen).toBe(false);
    });

    it("counts any future expiry as new when none was known before queueing", async () => {
      const { jar, exchange } = setup({ present: false, expiresAtMs: null });

      const seen = await exchange.runExclusive((peer) => {
        jar.present = true;
        jar.expiresAtMs = NOW + 60_000;
        return Promise.resolve(peer.refreshedByPeer());
      });

      expect(seen).toBe(true);
    });

    it("compares against the jar as it was before queueing, not a stale view", async () => {
      // A sibling renewed earlier (jar T2) but this tab's view still says T1. The view taken
      // before queueing re-reads the jar, so T2 is the baseline and T2 is not "newer".
      const { jar, exchange } = setup({ present: true, expiresAtMs: NOW + 1_000 });
      jar.expiresAtMs = NOW + 60_000;

      const seen = await exchange.runExclusive(peer => Promise.resolve(peer.refreshedByPeer()));

      expect(seen).toBe(false);
    });

    it("re-reads the jar each time it is asked", async () => {
      const { exchange, reloadTokens } = setup({ present: true, expiresAtMs: NOW + 1_000 });
      reloadTokens.mockClear();

      await exchange.runExclusive((peer) => {
        peer.refreshedByPeer();
        peer.refreshedByPeer();
        return Promise.resolve();
      });

      // Once to capture the view before queueing, once per question.
      expect(reloadTokens).toHaveBeenCalledTimes(3);
    });
  });

  describe("recoveredByPeer", () => {
    it("is true once a usable access token is present", async () => {
      const { jar, exchange } = setup({ present: false, expiresAtMs: null });

      const seen = await exchange.runExclusive((peer) => {
        jar.present = true;
        return Promise.resolve(peer.recoveredByPeer());
      });

      expect(seen).toBe(true);
    });

    it("is false while there is none", async () => {
      const { exchange } = setup({ present: false, expiresAtMs: null });

      const seen = await exchange.runExclusive(peer => Promise.resolve(peer.recoveredByPeer()));

      expect(seen).toBe(false);
    });
  });
});

describe("passThroughCrossTab", () => {
  it("runs the work and is never beaten to it by a peer", async () => {
    const seen = await passThroughCrossTab.runExclusive(peer =>
      Promise.resolve([peer.refreshedByPeer(), peer.recoveredByPeer()]),
    );

    expect(seen).toEqual([false, false]);
  });
});
