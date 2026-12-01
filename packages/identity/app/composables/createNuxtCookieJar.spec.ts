import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cookieCalls, cookieSeeds, deferredRefresh, resetNuxtAppStub } from "../../test/nuxtApp";

import { createNuxtCookieJar } from "./createNuxtCookieJar";

const names = ["has_acc_tkn", "acc_tkn_exp"];

function expireJar(): void {
  for (const name of names) {
    document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

describe("createNuxtCookieJar", () => {
  beforeEach(() => {
    resetNuxtAppStub();
    expireJar();
  });
  afterEach(expireJar);

  it("reads a cookie as text, whatever type useCookie decoded it to", () => {
    cookieSeeds["has_acc_tkn"] = true;
    cookieSeeds["acc_tkn_exp"] = 1_900_000_000_000;
    const jar = createNuxtCookieJar();

    expect(jar.read("has_acc_tkn")).toBe("true");
    expect(jar.read("acc_tkn_exp")).toBe("1900000000000");
    expect(jar.read("missing")).toBeUndefined();
  });

  it("creates each ref once per app, read-only and defaulting to undefined", () => {
    const a = createNuxtCookieJar();
    const b = createNuxtCookieJar();
    a.read("has_acc_tkn");
    b.read("has_acc_tkn");
    a.read("has_acc_tkn");

    expect(cookieCalls.count).toBe(1);
    expect(cookieCalls.options[0]).toMatchObject({ name: "has_acc_tkn", readonly: true });
    expect((cookieCalls.options[0]!.default as () => unknown)()).toBeUndefined();
  });

  it("shares a ref between jars: an expire through one is seen by the other", () => {
    cookieSeeds["has_acc_tkn"] = "true";
    const a = createNuxtCookieJar();
    const b = createNuxtCookieJar();
    expect(b.read("has_acc_tkn")).toBe("true");

    a.expire("has_acc_tkn");

    expect(b.read("has_acc_tkn")).toBeUndefined();
  });

  it("expire removes the cookie from the browser's jar too", () => {
    document.cookie = "has_acc_tkn=true; Path=/";
    const jar = createNuxtCookieJar();
    jar.read("has_acc_tkn");

    jar.expire("has_acc_tkn");

    expect(document.cookie).not.toContain("has_acc_tkn=true");
  });

  it("notify copies the browser's cookie into the ref synchronously, with no refreshCookie round-trip", () => {
    deferredRefresh.enabled = true;
    const jar = createNuxtCookieJar();
    expect(jar.read("acc_tkn_exp")).toBeUndefined();

    document.cookie = "acc_tkn_exp=1900000000000; Path=/";
    jar.notify("acc_tkn_exp");

    expect(jar.read("acc_tkn_exp")).toBe("1900000000000");
  });
});
