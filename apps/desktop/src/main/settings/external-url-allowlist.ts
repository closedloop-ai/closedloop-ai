const EXTERNAL_LINK_HOSTS = new Set([
  "app.closedloop.ai",
  "closedloop.ai",
  "docs.closedloop.ai",
  "github.com",
]);

export function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.username === "" &&
      parsed.password === "" &&
      EXTERNAL_LINK_HOSTS.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

export function isAllowedDesktopVerificationUrl(
  url: string,
  webAppOrigin: string
): boolean {
  let parsed: URL;
  let trusted: URL;
  try {
    parsed = new URL(url);
    trusted = new URL(webAppOrigin);
  } catch {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return false;
  }
  const schemeAllowed =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname));
  if (!schemeAllowed) {
    return false;
  }
  return parsed.origin === trusted.origin;
}

export function isAllowedRendererExternalUrl(url: string): boolean {
  try {
    return WEB_LINK_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

const WEB_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
