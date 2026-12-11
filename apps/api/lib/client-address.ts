/**
 * The caller's network address as a rate-limit key: the first value of the
 * first forwarding header that carries one, lowercased and capped at 128
 * characters. Null when none does. Self-reported by the request path, so it
 * keys abuse control, never authorization.
 */
export function clientAddressFrom(headers: Headers): string | null {
  for (const header of CLIENT_ADDRESS_HEADERS) {
    const value = headers.get(header)?.split(",")[0]?.trim().toLowerCase();
    if (value) {
      return value.slice(0, CLIENT_ADDRESS_MAX_LENGTH);
    }
  }
  return null;
}

const CLIENT_ADDRESS_HEADERS = [
  "x-vercel-forwarded-for",
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "fly-client-ip",
] as const;

const CLIENT_ADDRESS_MAX_LENGTH = 128;
