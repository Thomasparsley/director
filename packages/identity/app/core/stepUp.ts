/**
 * What `create` may answer. Structural on purpose: `createIdentityChallenge(...).createStepUpChallenge`
 * satisfies it as it is, and so does a hand-written creator.
 */
export type StepUpCreateResult
  = | { success: true, value: { challengeId: string, mfaType: string } }
    | { success: false };

/**
 * What the app's dialog resolves with: the outcome of validating the code (what
 * `completeStepUpChallenge` returns), or `null` when the user dismissed it.
 */
export type StepUpPromptResult = { success: true } | { success: false } | null;

export interface RunStepUpOptions {
  /** Creates the challenge for the action being approved, e.g. `() => createStepUpChallenge({ purpose, value })`. */
  create: () => Promise<StepUpCreateResult>
  /**
   * The app's dialog. Asks for the code, validates it and resolves with the outcome, or with
   * `null` on cancel. The kit has no dialog of its own: this is the seam.
   */
  prompt: (challengeId: string, mfaType: string) => Promise<StepUpPromptResult>
}

/**
 * Creates a step-up challenge, has the app prompt for and validate the code, and returns the
 * `challengeId` the approved action then spends. `null` means no approval: the challenge could
 * not be created (the user is never prompted), the user cancelled, or the code did not validate.
 *
 * Tier 0: no Nuxt and no dialog dependency, so any dialog (or none, in a test) fits.
 */
export async function runStepUp({ create, prompt }: RunStepUpOptions): Promise<{ challengeId: string } | null> {
  const created = await create();
  if (!created.success) {
    return null;
  }

  const { challengeId, mfaType } = created.value;
  const outcome = await prompt(challengeId, mfaType);
  return outcome?.success === true ? { challengeId } : null;
}
