/**
 * The re-login seam: "ask the user to sign in again", owned by nobody in particular.
 *
 * Auth recovery (a transport-level 401) and the expiry handler both need to surface a sign-in
 * prompt, and neither can paint one: the layer ships no components. They ask the coordinator,
 * and whichever component the app mounted registers a handler that paints it. With no handler
 * registered the answer is "declined", which is what a server render or an app that never
 * registered one gets, and the callers settle the session locally.
 *
 * It is separate from keep-alive on purpose: an app without a keep-alive dialog still needs a
 * re-login prompt.
 *
 * Tier 0: no Nuxt, no browser global.
 */
import type { SessionExpiredReason } from "./types";

/**
 * Shows the prompt. Resolves `true` once the user is signed back in and `false` if they gave up.
 * A handler that throws (or rejects) counts as `false`.
 */
export type ReloginHandler = (reason: SessionExpiredReason) => Promise<boolean> | boolean;

export interface ReloginCoordinator {
  /**
   * Registers a handler and returns the function that unregisters it. The most recently
   * registered handler answers; unregistering it hands the seat back to the one before.
   */
  register: (handler: ReloginHandler) => () => void
  /**
   * Asks the user to sign in again. One pending prompt is shared by every caller (the later
   * ones get the first one's answer, whatever reason they pass); `false` with no handler.
   */
  prompt: (reason: SessionExpiredReason) => Promise<boolean>
}

export function createReloginCoordinator(): ReloginCoordinator {
  const handlers: ReloginHandler[] = [];
  /** The prompt in flight, the handler entry that owns it and how to settle it early. */
  let pending: { promise: Promise<boolean>, owner: ReloginHandler, settle: (answer: boolean) => void } | null = null;

  async function ask(handler: ReloginHandler, reason: SessionExpiredReason): Promise<boolean> {
    try {
      return (await handler(reason)) === true;
    }
    catch {
      return false;
    }
  }

  return {
    register(handler) {
      // A fresh wrapper per registration, so registering the same function twice gives two
      // independent entries and each unregister removes exactly its own.
      const entry: ReloginHandler = reason => handler(reason);
      handlers.push(entry);
      return () => {
        const index = handlers.indexOf(entry);
        if (index !== -1) {
          handlers.splice(index, 1);
        }
        // The dialog that owned the pending prompt is gone and may never answer: decline it,
        // so the latch cannot hold every later prompt on a promise that never settles.
        if (pending?.owner === entry) {
          pending.settle(false);
          pending = null;
        }
      };
    },

    prompt(reason) {
      if (pending) {
        return pending.promise;
      }
      const handler = handlers.at(-1);
      if (!handler) {
        return Promise.resolve(false);
      }
      let settle!: (answer: boolean) => void;
      const promise = new Promise<boolean>((resolve) => {
        settle = resolve;
      });
      const current = { promise, owner: handler, settle };
      pending = current;
      void ask(handler, reason).then((answer) => {
        settle(answer);
        if (pending === current) {
          pending = null;
        }
      });
      return promise;
    },
  };
}
