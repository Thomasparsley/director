import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetNuxtAppStub } from "../../test/nuxtApp";
import { defaultIdentityCookieNames } from "../config";
import { ChallengeErrors, LoginErrorResults } from "../errors/identityApiErrors";
import type { ChallengeError } from "../errors/identityApiErrors";
import type { IdentityApi, IdentityChallengeApi } from "../types/identityApi";
import { createNuxtSessionStore } from "./createNuxtSessionStore";
import type { IdentityUser } from "../types/user";
import { noopIdentityLogger } from "../utils/logger";

import { createIdentityChallenge } from "./createIdentityChallenge";
import { useIdentityAuthentication } from "./useIdentityAuthentication";

function makeApi(): IdentityApi {
  return {
    sendLoginRequest: vi.fn(),
    sendRefreshAccessTokenRequest: vi.fn(),
    sendLogoutRequest: vi.fn(),
    fetchUser: vi.fn().mockResolvedValue({ success: true, value: {} as IdentityUser }),
  };
}

/** Every challenge call answers with the same failure, so one spec can drive any leg. */
function makeChallengeApi(error: ChallengeError): IdentityChallengeApi {
  const fail = vi.fn().mockResolvedValue({ success: false, error });
  return {
    sendCreateStepUpChallengeRequest: fail,
    sendValidateChallengeRequest: fail,
    sendConsumeChallengeRequest: fail,
    sendValidateAndConsumeChallengeRequest: fail,
  };
}

function buildChallenge(api: IdentityChallengeApi, identityApi: IdentityApi = makeApi()) {
  resetNuxtAppStub();
  const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
  const auth = useIdentityAuthentication({
    api: identityApi,
    logger: noopIdentityLogger,
    store,
    crossTab: { lockName: "identity", locks: false },
  });
  return createIdentityChallenge({ api, logger: noopIdentityLogger, store, auth });
}

function withChallengeError(error: ChallengeError) {
  return buildChallenge(makeChallengeApi(error));
}

describe("createIdentityChallenge transport failures", () => {
  beforeEach(() => resetNuxtAppStub());

  it("reports a rate limit as TooManyAttempts, not as an expired challenge", async () => {
    // The old mapping fell through to ChallengeExpired, which sends the user back to the
    // password form to spend two more permits on the partition that just refused them.
    const challenge = withChallengeError(ChallengeErrors.rateLimited("login", 34));

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({
      success: false,
      error: LoginErrorResults.TooManyAttempts,
      retryAfterSeconds: 34,
    });
  });

  it("reports a global rate limit as TooManyRequests", async () => {
    const challenge = withChallengeError(ChallengeErrors.rateLimited("global", 5));

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({
      success: false,
      error: LoginErrorResults.TooManyRequests,
      retryAfterSeconds: 5,
    });
  });

  it("reports a broken backend as ServerUnavailable", async () => {
    const challenge = withChallengeError(ChallengeErrors.serverUnavailable());

    const result = await challenge.completeStepUpChallenge("chal-1", "123456");

    expect(result).toEqual({ success: false, error: LoginErrorResults.ServerUnavailable });
  });

  it("keeps a timeout apart from a request that never opened", async () => {
    const challenge = withChallengeError(ChallengeErrors.requestTimedOut());

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({ success: false, error: LoginErrorResults.RequestTimedOut });
  });

  it("reports an unreachable server as a request that could not be sent", async () => {
    const challenge = withChallengeError(ChallengeErrors.networkError());

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({ success: false, error: LoginErrorResults.FailedToSendLoginRequest });
  });

  it("passes a transport failure through the step-up creation leg too", async () => {
    // Nothing has expired here — no challenge exists yet — so the only question is
    // whether the refusal was about the transport.
    const challenge = withChallengeError(ChallengeErrors.rateLimited("login", 12));

    const result = await challenge.createStepUpChallenge({ purpose: "change-password" });

    expect(result).toEqual({
      success: false,
      error: LoginErrorResults.TooManyAttempts,
      retryAfterSeconds: 12,
    });
  });
});

describe("createIdentityChallenge step-up request", () => {
  beforeEach(() => resetNuxtAppStub());

  it("hands the whole request object, value included, to the challenge API", async () => {
    const created = { challengeId: "chal-9", mfaType: "Totp" };
    const api = makeChallengeApi(ChallengeErrors.challengeFailed());
    api.sendCreateStepUpChallengeRequest = vi.fn().mockResolvedValue({ success: true, value: created });

    const result = await buildChallenge(api).createStepUpChallenge({ purpose: "delete-user", value: "user-7" });

    expect(api.sendCreateStepUpChallengeRequest).toHaveBeenCalledWith({ purpose: "delete-user", value: "user-7" });
    expect(result).toEqual({ success: true, value: created });
  });
});

describe("createIdentityChallenge challenge failures", () => {
  beforeEach(() => resetNuxtAppStub());

  it("carries the remaining attempts alongside an invalid code", async () => {
    // The count has always been on the response; flattening it to a bare code is what
    // left the user to discover the limit by hitting it.
    const challenge = withChallengeError(ChallengeErrors.invalidCode(2));

    const result = await challenge.completeMfaChallenge("chal-1", "000000");

    expect(result).toEqual({
      success: false,
      error: LoginErrorResults.InvalidMfaCode,
      remainingAttempts: 2,
    });
  });

  it("reads an already-validated challenge as an expired one", async () => {
    const challenge = withChallengeError(ChallengeErrors.alreadyValidated());

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({ success: false, error: LoginErrorResults.ChallengeExpired });
  });

  it("falls back to MfaChallengeFailed for a challenge that simply failed", async () => {
    const challenge = withChallengeError(ChallengeErrors.challengeFailed());

    const result = await challenge.completeStepUpChallenge("chal-1", "123456");

    expect(result).toEqual({ success: false, error: LoginErrorResults.MfaChallengeFailed });
  });

  it("reports a step-up that could not be created at all as MfaChallengeFailed", async () => {
    const challenge = withChallengeError(ChallengeErrors.challengeFailed());

    const result = await challenge.createStepUpChallenge({ purpose: "change-password" });

    expect(result).toEqual({ success: false, error: LoginErrorResults.MfaChallengeFailed });
  });
});

describe("createIdentityChallenge dependencies", () => {
  beforeEach(() => resetNuxtAppStub());

  it("talks to the challenge API it was given", async () => {
    const ok = vi.fn().mockResolvedValue({
      success: true,
      value: { challengeId: "chal-9", mfaType: "totp" },
    });
    const challengeApi: IdentityChallengeApi = {
      sendCreateStepUpChallengeRequest: ok,
      sendValidateChallengeRequest: vi.fn().mockResolvedValue({ success: true, value: undefined }),
      sendConsumeChallengeRequest: vi.fn(),
      sendValidateAndConsumeChallengeRequest: vi.fn(),
    };
    const challenge = buildChallenge(challengeApi);

    const created = await challenge.createStepUpChallenge({ purpose: "change-password" });
    await challenge.completeStepUpChallenge("chal-9", "123456");

    expect(created).toEqual({ success: true, value: { challengeId: "chal-9", mfaType: "totp" } });
    expect(ok).toHaveBeenCalledWith({ purpose: "change-password" });
    expect(challengeApi.sendValidateChallengeRequest).toHaveBeenCalledWith("chal-9", "123456");
  });

  it("logs through the logger it was given", async () => {
    const challengeApi = makeChallengeApi(ChallengeErrors.invalidCode(1));
    const logger = { log: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    resetNuxtAppStub();
    const store = createNuxtSessionStore({ cookieNames: defaultIdentityCookieNames });
    const auth = useIdentityAuthentication({
      api: makeApi(),
      logger: noopIdentityLogger,
      store,
      crossTab: { lockName: "identity", locks: false },
    });

    await createIdentityChallenge({ api: challengeApi, logger, store, auth })
      .completeMfaChallenge("chal-1", "000000");

    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it("finishes a completed MFA challenge by fetching the user through the auth it was given", async () => {
    const fetchUser = vi.fn().mockResolvedValue({ success: true, value: {} as IdentityUser });
    const challengeApi: IdentityChallengeApi = {
      ...makeChallengeApi(ChallengeErrors.challengeFailed()),
      sendValidateAndConsumeChallengeRequest: vi.fn().mockResolvedValue({
        success: true,
        value: { refreshAfter: "2030-01-01T00:30:00.000Z" },
      }),
    };
    const challenge = buildChallenge(challengeApi, { ...makeApi(), fetchUser });

    const result = await challenge.completeMfaChallenge("chal-1", "123456");

    expect(result).toEqual({ success: true, value: "OK" });
    expect(fetchUser).toHaveBeenCalledOnce();
  });
});
