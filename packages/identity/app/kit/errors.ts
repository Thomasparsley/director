/** The result vocabularies (tier 0): what each call can fail with, as values an app switches on. */

export { ChallengeErrors, LoginErrorResults, RefreshErrorResults } from "../errors/identityApiErrors";
export type {
  ChallengeError,
  LoginErrorDetail,
  LoginErrorOnlyResult,
  LoginFailure,
  LoginResult,
} from "../errors/identityApiErrors";

export { PasskeyErrorResults } from "../errors/passkeyErrors";
export type { PasskeyFailure, PasskeyResult } from "../errors/passkeyErrors";
