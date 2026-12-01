import type { Result } from "#layers/director-common/app/types/result";

import type { LoginResult, RefreshErrorResults } from "../errors/identityApiErrors";
import type {
  ConsumeChallengeResult,
  CreateStepUpChallengeResult,
  LoginCredentialsRequest,
  LoginResponseResult,
  RefreshTokenResponse,
  StepUpChallengeRequest,
  ValidateAndConsumeChallengeResult,
  ValidateChallengeResult,
} from "./api";
import type { IdentityUser } from "./user";

/**
 * The seam between the layer and the app's backend: every project supplies its own
 * implementation through `IdentityOptions.api`, because every project's API looks
 * different. The session state machine only ever calls these four operations — how
 * they are transported (REST, GraphQL, a mock) is the implementer's business.
 *
 * `makeIdentityApiClient` ships a REST implementation of the three token operations
 * for backends that follow the default `/login`, `/token-refresh`, `/logout` contract;
 * spread it and add `fetchUser` to compose a full `IdentityApi`.
 */
export interface IdentityApi<TUser = IdentityUser> extends IdentityTokenApi {
  /**
   * Fetches the currently-authenticated user (the "me" call). Kept separate from the
   * token operations because it typically speaks the app's data transport, not the
   * identity REST endpoints.
   */
  fetchUser: () => Promise<LoginResult<TUser>>
}

/** The token-lifecycle subset of {@link IdentityApi}, as implemented by `makeIdentityApiClient`. */
export interface IdentityTokenApi {
  sendLoginRequest: (credentials: LoginCredentialsRequest) => Promise<LoginResponseResult>
  sendRefreshAccessTokenRequest: () => Promise<Result<RefreshTokenResponse, RefreshErrorResults>>
  sendLogoutRequest: () => Promise<void>
}

/**
 * Optional companion interface for MFA / step-up challenge flows. Pass it in as `IdentityOptions.challengeApi`
 * when the backend supports challenges; `createIdentityChallenge` is built from it.
 */
export interface IdentityChallengeApi {
  sendCreateStepUpChallengeRequest: (request: StepUpChallengeRequest) => Promise<CreateStepUpChallengeResult>
  sendValidateChallengeRequest: (challengeId: string, code: string) => Promise<ValidateChallengeResult>
  sendConsumeChallengeRequest: (challengeId: string) => Promise<ConsumeChallengeResult>
  sendValidateAndConsumeChallengeRequest: (challengeId: string, code: string) => Promise<ValidateAndConsumeChallengeResult>
}
