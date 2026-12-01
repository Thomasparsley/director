import { watch } from "vue";
import type { WatchHandle } from "vue";

import type { IdentityInstance } from "../session/identityInstance";

/**
 * Runs the instance's token lifecycle while the viewer is authorized and pauses it otherwise,
 * starting with the current answer.
 *
 * A separate block, so an instance built without a lifecycle has no watcher at all: with
 * `instance.session.lifecycle` undefined this does nothing and returns a no-op stop handle.
 * The watcher is stopped with the current effect scope, or by the returned handle.
 */
export function bindLifecycleToAuthorization<TUser>(instance: Pick<IdentityInstance<TUser>, "viewer" | "session">): Pick<WatchHandle, "stop"> {
  const { lifecycle } = instance.session;
  if (!lifecycle) {
    return { stop: () => {} };
  }

  return watch(
    instance.viewer.isAuthorized,
    (authorized) => {
      if (authorized) {
        lifecycle.resume();
      }
      else {
        lifecycle.pause();
      }
    },
    { immediate: true },
  );
}
