import { describe, expect, it } from "vitest";

import { parseAccessTokenCookie, parseBooleanCookie, parseEpochMsCookie, readJarCookie } from "./cookieValue";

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

describe("readJarCookie", () => {
  it("reads one cookie out of several", () => {
    expect(readJarCookie("a=1; has_acc_tkn=true; b=2", "has_acc_tkn")).toBe("true");
  });

  it("matches the whole name, not a prefix or suffix", () => {
    expect(readJarCookie("xhas_acc_tkn=no; has_acc_tkn_x=no", "has_acc_tkn")).toBeUndefined();
  });

  it.each([
    ["an empty header", ""],
    ["undefined", undefined],
    ["null", null],
    ["a header without the name", "a=1; b=2"],
    ["an entry with no equals sign", "has_acc_tkn"],
  ])("returns undefined for %s", (_label, header) => {
    expect(readJarCookie(header, "has_acc_tkn")).toBeUndefined();
  });

  it("returns an empty value as an empty string", () => {
    expect(readJarCookie("has_acc_tkn=", "has_acc_tkn")).toBe("");
  });

  it("decodes a URI-encoded value", () => {
    expect(readJarCookie("n=a%20b%3Dc", "n")).toBe("a b=c");
  });

  it("falls back to the raw value when decoding fails", () => {
    expect(readJarCookie("n=100%", "n")).toBe("100%");
    expect(readJarCookie("n=%E0%A4%A", "n")).toBe("%E0%A4%A");
  });

  it("keeps an equals sign inside the value", () => {
    expect(readJarCookie("n=a=b", "n")).toBe("a=b");
  });

  it("takes the first of two duplicates", () => {
    expect(readJarCookie("n=first; other=x; n=second", "n")).toBe("first");
  });
});

describe("parseAccessTokenCookie", () => {
  it("reads the marker and the expiry together", () => {
    expect(parseAccessTokenCookie("true", "1764600000000")).toEqual({ present: true, expiresAtMs: 1_764_600_000_000 });
  });

  it("accepts the values as `useCookie` decodes them (boolean and number)", () => {
    expect(parseAccessTokenCookie(true, 1_764_600_000_000)).toEqual({ present: true, expiresAtMs: 1_764_600_000_000 });
  });

  it("keeps a legacy marker without an expiry present, with no expiry", () => {
    expect(parseAccessTokenCookie("true", undefined)).toEqual({ present: true, expiresAtMs: null });
  });

  it("is absent when there is no marker", () => {
    expect(parseAccessTokenCookie(undefined, undefined)).toEqual({ present: false, expiresAtMs: null });
  });

  it("treats a malformed marker as absent and a malformed expiry as null", () => {
    expect(parseAccessTokenCookie("yes", "soon")).toEqual({ present: false, expiresAtMs: null });
  });

  it("reports an expiry that arrives without a marker as it is", () => {
    expect(parseAccessTokenCookie(undefined, 1_764_600_000_000)).toEqual({ present: false, expiresAtMs: 1_764_600_000_000 });
  });
});
