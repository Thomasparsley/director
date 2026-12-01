import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub } from "../../test/nuxtApp";
import { PasskeyErrorResults } from "../errors/passkeyErrors";
import type { IdentityPasskeyApi, PasskeyCeremony } from "../types/passkeyApi";
import { noopIdentityLogger } from "../utils/logger";

import { createPasskeyClient } from "./createPasskeyClient";
import type { CreatePasskeyClientOptions } from "./createPasskeyClient";

function makePasskeyApi(): IdentityPasskeyApi {
  return {
    sendRegisterOptionsRequest: vi.fn().mockResolvedValue({
      success: true,
      value: { challengeId: "reg-1", options: { rp: "opts" } },
    }),
    sendRegisterCompleteRequest: vi.fn().mockResolvedValue({ success: true, value: undefined }),
    sendLoginOptionsRequest: vi.fn().mockResolvedValue({
      success: true,
      value: { challengeId: "login-1", options: { challenge: "c" } },
    }),
  } as unknown as IdentityPasskeyApi;
}

function makeCeremony(supported = true): PasskeyCeremony {
  return {
    supportsPasskeys: vi.fn(() => supported),
    createPasskey: vi.fn().mockResolvedValue({ success: true, value: { id: "new" } }),
    getPasskeyAssertion: vi.fn().mockResolvedValue({ success: true, value: { id: "signed" } }),
  };
}

function anIdentity(adopt: Partial<{ applyExpiry: () => void, authenticate: () => Promise<unknown> }> = {}) {
  return {
    session: {
      adopt: {
        applyExpiry: vi.fn(),
        authenticate: vi.fn().mockResolvedValue({ success: true, value: undefined }),
        ...adopt,
      },
    },
  } as unknown as CreatePasskeyClientOptions["identity"];
}

function build(overrides: Partial<CreatePasskeyClientOptions> = {}) {
  return createPasskeyClient({
    passkeyApi: makePasskeyApi(),
    passkeyCeremony: makeCeremony(),
    logger: noopIdentityLogger,
    identity: anIdentity(),
    ...overrides,
  });
}

describe("createPasskeyClient", () => {
  beforeEach(() => resetNuxtAppStub());

  it("enrols through the passkey API and ceremony it was given", async () => {
    const passkeyApi = makePasskeyApi();
    const passkeyCeremony = makeCeremony();

    const result = await build({ passkeyApi, passkeyCeremony }).enrol();

    expect(result.success).toBe(true);
    expect(passkeyApi.sendRegisterOptionsRequest).toHaveBeenCalledOnce();
    expect(passkeyCeremony.createPasskey).toHaveBeenCalledWith({ rp: "opts" });
    expect(passkeyApi.sendRegisterCompleteRequest).toHaveBeenCalledWith("reg-1", { id: "new" });
  });

  it("signs an assertion through the passkey API and ceremony it was given", async () => {
    const passkeyApi = makePasskeyApi();
    const passkeyCeremony = makeCeremony();

    const result = await build({ passkeyApi, passkeyCeremony }).authenticate("ada");

    expect(passkeyApi.sendLoginOptionsRequest).toHaveBeenCalledWith("ada");
    expect(passkeyCeremony.getPasskeyAssertion).toHaveBeenCalledWith({ challenge: "c" });
    expect(result).toEqual({
      success: true,
      value: { challengeId: "login-1", assertionResponse: { id: "signed" } },
    });
  });

  it("reports availability from the ceremony it was given", () => {
    expect(build({ passkeyCeremony: makeCeremony(true) }).isAvailable()).toBe(true);
    expect(build({ passkeyCeremony: makeCeremony(false) }).isAvailable()).toBe(false);
  });

  it.each([
    ["no API", { passkeyApi: undefined }],
    ["no ceremony", { passkeyCeremony: undefined }],
  ] as const)("answers NotConfigured, and is unavailable, with %s", async (_name, missing) => {
    const client = build(missing);

    expect(client.isAvailable()).toBe(false);
    expect(await client.enrol()).toEqual({ success: false, error: PasskeyErrorResults.NotConfigured });
    expect(await client.authenticate()).toEqual({ success: false, error: PasskeyErrorResults.NotConfigured });
  });

  it("adopts a session through the identity instance it was given", async () => {
    const identity = anIdentity();

    const adopted = await build({ identity }).adoptSession("2030-01-01T00:30:00.000Z");

    expect(adopted).toBe(true);
    expect(identity.session.adopt.applyExpiry).toHaveBeenCalledWith("2030-01-01T00:30:00.000Z");
    expect(identity.session.adopt.authenticate).toHaveBeenCalledOnce();
  });

  it("logs a failed user fetch through the logger it was given", async () => {
    const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const identity = anIdentity({ authenticate: vi.fn().mockResolvedValue({ success: false, error: "nope" }) });

    const adopted = await build({ logger, identity }).adoptSession("2030-01-01T00:30:00.000Z");

    expect(adopted).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
