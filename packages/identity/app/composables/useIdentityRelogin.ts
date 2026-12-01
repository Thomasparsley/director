import { onScopeDispose } from "vue";

import type { ReloginHandler } from "../session/reloginCoordinator";

import { useIdentity } from "./useIdentity";

/**
 * Registers the component's re-login prompt with the instance's coordinator, and unregisters it
 * when the component's scope is disposed.
 *
 * Auth recovery (a transport 401 the session could not heal) and the default expiry handler ask
 * the coordinator to prompt; the `handler` paints the sign-in dialog and resolves `true` once
 * the user is back in, `false` if they gave up. It works with or without keep-alive. With no
 * registered handler the answer is "declined" and the session settles locally.
 *
 * `name` picks the instance (default `"identity"`): each named instance has its own coordinator.
 *
 * Returns the unregister function, for an app that wants to drop the handler sooner. A server
 * render never prompts, so there nothing is registered.
 */
export function useIdentityRelogin(handler: ReloginHandler, name?: string): () => void {
  if (import.meta.server) {
    return () => {};
  }

  const unregister = useIdentity(name).session.relogin.register(handler);
  onScopeDispose(unregister);
  return unregister;
}
