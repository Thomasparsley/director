import { PasskeyErrorResults } from "../errors/passkeyErrors";
import type { PasskeyResult } from "../errors/passkeyErrors";
import type { IdentityPasskeyApi, PasskeyAssertionResponse, PasskeyCeremony } from "../types/passkeyApi";
import type { IdentityLogger } from "../utils/logger";

export interface CreatePasskeyClientOptions {
  /**
   * The app's passkey API. Both this and `passkeyCeremony` have to be present for any of the
   * client to work: the API without the ceremony can ask the server for options and do nothing
   * with them, and the ceremony without the API has nowhere to send what it signs. Either one
   * missing, and every flow answers `NotConfigured`.
   */
  passkeyApi: IdentityPasskeyApi | undefined
  /** The browser ceremony, built by the app from `transports/passkey`. */
  passkeyCeremony: PasskeyCeremony | undefined
  logger: IdentityLogger
  /**
   * The identity instance whose session `adoptSession` takes a login into. Only
   * `identity.session.adopt` (`applyExpiry` and `authenticate`) is read.
   */
  identity: {
    session: {
      adopt: {
        applyExpiry: (refreshAfter: string) => void
        authenticate: () => Promise<{ success: true } | { success: false, error: unknown }>
      }
    }
  }
}

/**
 * Enrolling and using a passkey.
 *
 * Both flows are two round trips — ask the server for options, have the authenticator sign
 * over them, send the result back — and this joins the halves so a caller writes one call.
 *
 * What it deliberately does not do is finish a login. `authenticate` returns the signed
 * assertion and its challenge id; handing those to the server for a session is the app's
 * own login flow, the same one the password path goes through. A composable that opened
 * sessions its own way would be a second way in, differing from the first in ways nobody
 * intended.
 */
export function createPasskeyClient({ passkeyApi, passkeyCeremony, logger, identity }: CreatePasskeyClientOptions) {
  const { applyExpiry, authenticate: loadUser } = identity.session.adopt;
  // Both halves, or none of it.
  const configured = passkeyApi !== undefined && passkeyCeremony !== undefined;

  /**
   * Whether offering a passkey makes sense at all.
   *
   * Configuration and browser capability together, because either one missing has the same
   * consequence for the caller: do not show the button. Safe before configuration exists,
   * so a screen can ask without a try/catch.
   */
  function isAvailable(): boolean {
    return configured && passkeyCeremony.supportsPasskeys();
  }

  /** Enrols a new passkey for the signed-in user. */
  async function enrol(): Promise<PasskeyResult<void>> {
    if (!configured) {
      return { success: false, error: PasskeyErrorResults.NotConfigured };
    }

    const options = await passkeyApi.sendRegisterOptionsRequest();
    if (!options.success) {
      logger.warn("Passkey enrolment could not start", options.error);

      return options;
    }

    const signed = await passkeyCeremony.createPasskey(options.value.options);
    if (!signed.success) {
      // Cancellation lands here and is not a failure — see PasskeyErrorResults.Cancelled.
      logger.debug("Passkey ceremony did not complete", signed.error);

      return signed;
    }

    return passkeyApi.sendRegisterCompleteRequest(options.value.challengeId, signed.value);
  }

  /**
   * Runs the assertion half of a sign-in.
   *
   * @param username Omit for a discoverable login — no username box, the authenticator picks.
   */
  async function authenticate(username?: string): Promise<PasskeyResult<PasskeyAssertion>> {
    if (!configured) {
      return { success: false, error: PasskeyErrorResults.NotConfigured };
    }

    const options = await passkeyApi.sendLoginOptionsRequest(username);
    if (!options.success) {
      logger.warn("Passkey sign-in could not start", options.error);

      return options;
    }

    const signed = await passkeyCeremony.getPasskeyAssertion(options.value.options);
    if (!signed.success) {
      logger.debug("Passkey ceremony did not complete", signed.error);

      return signed;
    }

    return {
      success: true,
      value: { challengeId: options.value.challengeId, assertionResponse: signed.value },
    };
  }

  /**
   * Takes up a session the application opened for itself.
   *
   * The counterpart to `authenticate`, and the reason that one can stop at a signature: the app
   * posts the assertion to its own endpoint, the server sets the cookies, and then the layer has
   * to be told — otherwise its session state still says anonymous, the route guard bounces the
   * very page the login just earned, and every request after it is made by a client that does not
   * know it is signed in.
   *
   * The same call serves any login the app completes itself: SSO, a magic link, anything that
   * ends in Director's cookies being set.
   *
   * @param refreshAfter The access token's expiry, as the login response reports it.
   */
  async function adoptSession(refreshAfter: string): Promise<boolean> {
    applyExpiry(refreshAfter);

    const result = await loadUser();

    if (!result.success) {
      logger.warn("A session was opened but the user could not be fetched", result.error);
    }

    return result.success;
  }

  return { isAvailable, enrol, authenticate, adoptSession };
}

/** What the app posts to its own login endpoint to turn a signature into a session. */
export interface PasskeyAssertion {
  challengeId: string
  assertionResponse: PasskeyAssertionResponse
}
