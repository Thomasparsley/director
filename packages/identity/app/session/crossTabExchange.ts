/**
 * One token exchange per browser profile.
 *
 * Refresh tokens rotate, so every exchange (a forced refresh, a wake resync, a session recovery)
 * spends the token once. With N tabs open, N uncoordinated exchanges race, and a rotation that
 * loses its cookie kills the session for all of them. This serialises the exchanges behind a Web
 * Lock and lets the queued ones notice that a sibling tab already did the work.
 *
 * The cookie jar and a Web Lock are both scoped to the origin and shared by every tab of one
 * browser profile, so no per-window bookkeeping is needed: the lock orders the tabs, the jar
 * carries the result. Locks do not cross origins: `example.com` and `www.example.com` serialise
 * separately, and so do their cookies' owners.
 *
 * Tier 0: no Vue, no Nuxt, no store. Everything it touches is passed in: a store hands it
 * `syncTokens` as `reloadTokens` and `readAccessToken` as is.
 */
import { defaultIdentityName } from "./instanceKeys";
import type { AccessTokenView } from "./storeContract";

/** The slice of `navigator.locks` this module needs. A FIFO promise queue satisfies it. */
export interface LockManagerLike {
  request: <T>(name: string, callback: () => Promise<T>) => Promise<T>
}

export type { AccessTokenView };

/** Handed to the work that runs inside the lock; both questions re-read the jar. */
export interface PeerView {
  /**
   * A sibling tab renewed the access token while this one queued: the expiry is in the future
   * AND strictly newer than the one seen before queueing. A forced refresh that nobody advanced
   * is therefore never mistaken for a peer's, however far away its expiry is.
   */
  refreshedByPeer: () => boolean
  /** A usable access token is present (a sibling recovered the session, or it reappeared). */
  recoveredByPeer: () => boolean
}

export interface CrossTabExchange {
  /**
   * Runs `work` as the only token exchange of this browser profile. NOT re-entrant: no work may
   * call `runExclusive` again from inside the lock, or it queues behind itself and never runs.
   */
  runExclusive: <T>(work: (peer: PeerView) => Promise<T>) => Promise<T>
}

export interface CrossTabExchangeDeps {
  /** `undefined` when the browser has no Web Locks: the work then runs directly. */
  locks: LockManagerLike | undefined
  lockName: string
  now: () => number
  /** Re-reads the cookie jar into whatever `readAccessToken` reads. Synchronous. */
  reloadTokens: () => void
  readAccessToken: () => AccessTokenView
}

/** The peer of nobody: used when nothing is shared, so every exchange is the caller's own. */
export const soloPeerView: PeerView = {
  refreshedByPeer: () => false,
  recoveredByPeer: () => false,
};

/** Runs the work as is. The default for `createIdentitySession`, so single-tab setups change nothing. */
export const passThroughCrossTab: CrossTabExchange = {
  runExclusive: work => work(soloPeerView),
};

export function createCrossTabExchange({
  locks,
  lockName,
  now,
  reloadTokens,
  readAccessToken,
}: CrossTabExchangeDeps): CrossTabExchange {
  function peerViewSince(before: AccessTokenView): PeerView {
    return {
      refreshedByPeer() {
        reloadTokens();
        const { expiresAtMs } = readAccessToken();
        // No expiry cookie (a legacy marker) says nothing about who renewed: exchange.
        if (expiresAtMs === null || expiresAtMs <= now()) {
          return false;
        }
        return before.expiresAtMs === null || expiresAtMs > before.expiresAtMs;
      },
      recoveredByPeer() {
        reloadTokens();
        return readAccessToken().present;
      },
    };
  }

  return {
    runExclusive(work) {
      // Captured from the jar BEFORE queueing, not from whatever a reactive ref last held: a
      // stale ref would make an old sibling refresh look newer than the view and be adopted.
      reloadTokens();
      const before = readAccessToken();
      const peer = peerViewSince(before);

      if (!locks) {
        return work(peer);
      }
      return locks.request(lockName, () => work(peer));
    },
  };
}

/** `navigator.locks`, or `undefined` where Web Locks do not exist (old browsers, SSR, insecure origins). */
export function browserLockManager(): LockManagerLike | undefined {
  return (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
}

/**
 * One lock per identity instance: instances with different names never wait on each other.
 * Two instances that deliberately share one refresh cookie must share a lock too: pass both the
 * same `crossTab.lockName`.
 */
export function identityLockName(instanceName: string = defaultIdentityName): string {
  return `directorkit.identity:${instanceName}:token-exchange`;
}
