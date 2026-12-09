/**
 * Parse `url` and return the `URL` iff it is `https:`. Throws a caller-supplied
 * (or default) message on a malformed URL or a non-https protocol.
 *
 * @param url raw URL string to validate.
 * @param label human-readable subject used in the thrown error (e.g.
 *   "asset download URL", "Admin API URL"). Defaults to "URL".
 */
export function requireHttps(url: string, label = "URL"): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https (got ${parsed.protocol})`);
  }
  return parsed;
}
