/**
 * The HTTP blocks (tier 0): the request helper, the rate-limit reader and the three REST clients,
 * with the API contracts they implement. No Nuxt import. The passkey browser ceremony is not
 * here; see `transports/passkey.ts` (the README says why it cannot be).
 */

export { executeRequest, isTimeoutError, parseJsonResponse } from "../api/request";
export type { ExecuteRequestOptions } from "../api/request";

export { readRateLimitRejection } from "../api/rateLimit";
export type { RateLimitRejection, RateLimitScope } from "../api/rateLimit";

export { makeIdentityApiClient } from "../utils/identityApi";
export type { IdentityApiClientDeps, IdentityApiFetcher, RefreshRefusals } from "../utils/identityApi";

export { makeIdentityChallengeApiClient } from "../utils/identityChallengeApi";
export type { IdentityChallengeApiClientDeps, IdentityChallengeFetcher } from "../utils/identityChallengeApi";

export { makePasskeyApiClient } from "../utils/passkeyApi";
export type { PasskeyApiClientDeps } from "../utils/passkeyApi";

export { HttpStatusCode } from "../utils/httpStatusCodes";

// The contracts the clients implement and the app writes against.
export type { IdentityApi, IdentityChallengeApi, IdentityTokenApi } from "../types/identityApi";
export type {
  IdentityPasskeyApi,
  PasskeyAssertionOptions,
  PasskeyAssertionResponse,
  PasskeyCeremony,
  PasskeyChallenge,
  PasskeyRegistrationOptions,
  PasskeyRegistrationResponse,
} from "../types/passkeyApi";
export type {
  ChallengeLoginOkResponse,
  ConsumeChallengeRequest,
  ConsumeChallengeResult,
  CreateStepUpChallengeResponse,
  CreateStepUpChallengeResult,
  LoginCredentialsRequest,
  LoginMfaRequiredResponse,
  LoginOkResponse,
  LoginResponseResult,
  RefreshTokenResponse,
  ValidateAndConsumeChallengeRequest,
  ValidateAndConsumeChallengeResult,
  ValidateChallengeRequest,
  ValidateChallengeResponse,
  ValidateChallengeResult,
} from "../types/api";
