import { describe, expect, it } from "vitest";

import { parseBooleanCookie, parseEpochMsCookie } from "./cookieValue";

describe("parseBooleanCookie", () => {
  describe("returns true", () => {
    it("returns true for JSON-encoded true", () => {
      expect(parseBooleanCookie("true")).toBe(true);
    });

    it("returns true for a real boolean true (as `useCookie` decodes it via destr)", () => {
      expect(parseBooleanCookie(true)).toBe(true);
    });
  });

  describe("returns false", () => {
    it("returns false for a real boolean false", () => {
      expect(parseBooleanCookie(false)).toBe(false);
    });

    it("returns false for undefined", () => {
      expect(parseBooleanCookie(undefined)).toBe(false);
    });

    it("returns false for null", () => {
      expect(parseBooleanCookie(null)).toBe(false);
    });

    it("returns false for empty string", () => {
      expect(parseBooleanCookie("")).toBe(false);
    });

    it("returns false for JSON-encoded false", () => {
      expect(parseBooleanCookie("false")).toBe(false);
    });

    it("returns false for JSON-encoded number", () => {
      expect(parseBooleanCookie("1")).toBe(false);
    });

    it("returns false for JSON-encoded string", () => {
      expect(parseBooleanCookie("\"true\"")).toBe(false);
    });

    it("returns false (does not throw) for a malformed, non-JSON value", () => {
      expect(parseBooleanCookie("tru")).toBe(false);
    });
  });
});

describe("parseEpochMsCookie", () => {
  it("reads a number (as `useCookie` decodes it via destr)", () => {
    expect(parseEpochMsCookie(1_764_600_000_000)).toBe(1_764_600_000_000);
  });

  it("reads a digit string (as a raw cookie read hands it back)", () => {
    expect(parseEpochMsCookie("1764600000000")).toBe(1_764_600_000_000);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty string", ""],
    ["a non-numeric string", "soon"],
    ["an ISO date", "2026-12-01T12:00:00Z"],
    ["a fractional number", 1_764_600_000_000.5],
    ["zero", 0],
    ["a negative number", -1],
    ["a negative digit string", "-1764600000000"],
    ["NaN", Number.NaN],
    ["a boolean", true],
  ])("returns null for %s", (_label, value) => {
    expect(parseEpochMsCookie(value)).toBeNull();
  });
});
