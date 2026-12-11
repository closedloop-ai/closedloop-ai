const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

export function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      HTTP_PROTOCOLS.has(parsed.protocol) &&
      parsed.username === "" &&
      parsed.password === "" &&
      LOOPBACK_HOSTNAMES.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}
