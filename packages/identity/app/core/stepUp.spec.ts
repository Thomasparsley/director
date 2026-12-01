import { describe, expect, it, vi } from "vitest";

import { runStepUp } from "./stepUp";

const created = { success: true, value: { challengeId: "chal-1", mfaType: "Totp" } } as const;

describe("runStepUp", () => {
  it("returns the challenge id once the prompt validated the code", async () => {
    const prompt = vi.fn().mockResolvedValue({ success: true });

    const result = await runStepUp({ create: async () => created, prompt });

    expect(result).toEqual({ challengeId: "chal-1" });
    expect(prompt).toHaveBeenCalledWith("chal-1", "Totp");
  });

  it("returns null without prompting when the challenge cannot be created", async () => {
    const prompt = vi.fn();

    const result = await runStepUp({ create: async () => ({ success: false }), prompt });

    expect(result).toBeNull();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("returns null when the user cancels", async () => {
    const result = await runStepUp({ create: async () => created, prompt: async () => null });

    expect(result).toBeNull();
  });

  it("returns null when the code fails validation", async () => {
    const result = await runStepUp({ create: async () => created, prompt: async () => ({ success: false }) });

    expect(result).toBeNull();
  });
});
