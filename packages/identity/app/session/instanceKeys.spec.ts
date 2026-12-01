import { describe, expect, it } from "vitest";

import { identityLockName } from "./crossTabExchange";
import { defaultIdentityName, identityKeys } from "./instanceKeys";

describe("identityKeys", () => {
  it("names the default instance \"identity\"", () => {
    expect(defaultIdentityName).toBe("identity");
    expect(identityKeys().name).toBe("identity");
    expect(identityKeys("identity").stateKey).toBe(identityKeys().stateKey);
  });

  // The byte-identical guarantee: an app with one instance must see the keys the layer has always
  // used. A change to any of these literals is a change to the SSR payload or the Nuxt app shape.
  it("keeps today's literal keys for the default name", () => {
    const keys = identityKeys();

    expect(keys.sessionMemo).toBe("$__identitySession");
    expect(keys.stateKey).toBe("identity-session");
    expect(keys.instanceKey).toBe("$identityInstance");
    expect(keys.cookieRefSlot("has_acc_tkn")).toEqual({ container: "$__identityCookieRefs", key: "has_acc_tkn" });
    expect(identityLockName()).toBe("directorkit.identity:identity:token-exchange");
  });

  it("derives every key from the name otherwise", () => {
    const keys = identityKeys("impersonation");

    expect(keys.sessionMemo).toBe("$__identity:impersonation:session");
    expect(keys.stateKey).toBe("identity-session:impersonation");
    expect(keys.instanceKey).toBe("$identityInstance:impersonation");
    expect(keys.injectionKey).toBe("identity:instance:impersonation");
    expect(keys.cookieRefSlot("has_acc_tkn")).toEqual({
      container: undefined,
      key: "$__identity:impersonation:cookie:has_acc_tkn",
    });
    expect(identityLockName("impersonation")).toBe("directorkit.identity:impersonation:token-exchange");
  });

  it("gives two names no key in common", () => {
    const a = identityKeys("a");
    const b = identityKeys("b");
    const d = identityKeys();

    const collect = (k: ReturnType<typeof identityKeys>) => [
      k.sessionMemo,
      k.stateKey,
      k.instanceKey,
      k.injectionKey,
      JSON.stringify(k.cookieRefSlot("c")),
    ];
    const all = [...collect(a), ...collect(b), ...collect(d)];

    expect(new Set(all).size).toBe(all.length);
  });

  it.each(["", "   "])("refuses the name %j", (name) => {
    expect(() => identityKeys(name)).toThrow(TypeError);
  });
});
