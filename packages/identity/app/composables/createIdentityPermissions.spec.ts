import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import type { IdentityPermissionsAdapter } from "../types/permissions";
import type { IdentityUser } from "../types/user";

import { createIdentityPermissions } from "./createIdentityPermissions";

const aUser = { name: "a" } as IdentityUser;

function build(adapter: IdentityPermissionsAdapter | undefined, { signedIn = true } = {}) {
  return createIdentityPermissions(ref(signedIn ? aUser : undefined), ref(true), adapter);
}

describe("createIdentityPermissions", () => {
  it("asks the adapter it was given whether the user has full access", () => {
    const hasFullAccess = vi.fn(() => true);

    const permissions = build({ hasFullAccess });

    expect(permissions.hasFullAccess.value).toBe(true);
    expect(hasFullAccess).toHaveBeenCalledWith(aUser);
    expect(permissions.hasPermission({ permission: "anything" })).toBe(true);
  });

  it("reads the user's permission list through the adapter it was given", () => {
    const permissionsOf = vi.fn(() => ["posts:read"]);

    const permissions = build({ permissionsOf });

    expect(permissions.hasPermission({ permission: "posts:read" })).toBe(true);
    expect(permissions.hasPermission({ permission: "posts:write" })).toBe(false);
    expect(permissionsOf).toHaveBeenCalledWith(aUser);
  });

  it("answers false to everything but the scope chain without an adapter", () => {
    const permissions = build(undefined);

    expect(permissions.hasFullAccess.value).toBe(false);
    expect(permissions.hasPermission({ permission: "posts:read" })).toBe(false);
    expect(permissions.hasPermission({
      permission: "posts:read",
      collection: { permissions: ["posts:read"] },
    })).toBe(true);
  });

  it("answers false for a missing user, whatever the adapter says", () => {
    const permissions = build({ hasFullAccess: () => true }, { signedIn: false });

    expect(permissions.hasFullAccess.value).toBe(false);
    expect(permissions.hasPermission({ permission: "x" })).toBe(false);
  });
});
