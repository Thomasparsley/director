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
  let pending: Promise<boolean> | null = null;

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
      };
    },

    prompt(reason) {
      if (pending) {
        return pending;
      }
      const handler = handlers.at(-1);
      if (!handler) {
        return Promise.resolve(false);
      }
      pending = ask(handler, reason).finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
