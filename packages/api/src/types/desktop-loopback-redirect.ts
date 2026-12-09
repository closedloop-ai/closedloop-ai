const LOOPBACK_REDIRECT_HOSTNAMES: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "[::1]",
  "::1",
]);

export function isAllowedDesktopLoopbackRedirectUri(uri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return false;
  }
  if (parsed.protocol !== "http:") {
    return false;
  }
  return LOOPBACK_REDIRECT_HOSTNAMES.has(parsed.hostname);
}
