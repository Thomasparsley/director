/**
 * The result vocabularies (tier 0), what each call can fail with as values an app switches on, and
 * the errors the layer throws. An app catches `IdentityError` for any thrown one, or switches on
 * `kind` (`IdentityErrorKinds`) for one in particular.
 */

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

export {
  IdentityError,
  IdentityErrorKinds,
  IdentityInstanceMissingError,
  IdentityNotConfiguredError,
  TokenRefreshFailedError,
} from "../errors/identityError";
export type { IdentityErrorKind } from "../errors/identityError";
