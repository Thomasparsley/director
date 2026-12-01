/** Step-up orchestration (tier 0): no Nuxt, no dialog. `core/stepUp.ts` imports nothing at all. */

export { runStepUp } from "../core/stepUp";
// `StepUpCreateResult` and `StepUpPromptResult` are what `create` and `prompt` must answer; an app
// that types its own dialog or its own creator needs them by name.
export type { RunStepUpOptions, StepUpCreateResult, StepUpPromptResult } from "../core/stepUp";
export type { StepUpChallengeRequest } from "../types/api";
