/**
 * Parse a JS-readable boolean marker cookie (e.g. `has_acc_tkn`). It only ever holds
 * "true"/"false", so we compare directly: a malformed or tampered value yields `false`
 * instead of throwing (an unguarded JSON.parse would crash the identity plugin with an
 * SSR 500).
 */
export function parseBooleanCookie(value: unknown): boolean {
  // `useCookie` decodes the raw "true"/"false" string with `destr`, so on the
  // client the value arrives as a real boolean, while a raw server-side cookie
  // read hands back the string. Accept both so `hasAccessToken` is correct
  // in both places — otherwise the token lifecycle never sees the cookie and
  // silent auto-refresh stops working on the client.
  return value === true || value === "true";
}

/**
 * Parse the JS-readable access-token expiry cookie (e.g. `acc_tkn_exp`): the token's
 * expiry as epoch milliseconds. `useCookie` decodes the digits with `destr`, so the client
 * sees a number while a raw read sees the string; both are accepted. Anything else — a
 * missing, empty, negative, fractional or non-numeric value — is `null`, which callers
 * treat as "the cookie says nothing" and fall back to what they knew before.
 */
export function parseEpochMsCookie(value: unknown): number | null {
  const ms = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

/**
 * Read one cookie out of a `document.cookie` string (`a=1; b=2`). The value is URI-decoded;
 * when decoding fails (a stray `%`) the raw value is returned instead of throwing. When the
 * name appears twice (a host-only and a `Domain=` cookie of the same name) the first wins,
 * which is the one the browser lists first. A missing name, or an empty header, is `undefined`.
 */
export function readJarCookie(cookieHeader: string | null | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const entry of cookieHeader.split(";")) {
    const eq = entry.indexOf("=");
    if (eq === -1 || entry.slice(0, eq).trim() !== name) {
      continue;
    }
    const raw = entry.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}

/**
 * Interpret the access-token marker and expiry cookies together. `present` is the marker
 * (see `parseBooleanCookie`); `expiresAtMs` is the expiry cookie (see `parseEpochMsCookie`),
 * `null` when it is missing or unreadable. A legacy server that sets only the marker gives
 * `{ present: true, expiresAtMs: null }`. This is a pure parse: the two fields do not gate
 * each other, so an expiry without a marker is reported as it is.
 */
export function parseAccessTokenCookie(
  marker: unknown,
  expiry: unknown,
): { present: boolean, expiresAtMs: number | null } {
  return {
    present: parseBooleanCookie(marker),
    expiresAtMs: parseEpochMsCookie(expiry),
  };
}
