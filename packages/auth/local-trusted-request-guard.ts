export const E2E_LOCAL_TRUSTED_ALLOWED_HOSTS_ENV =
  "E2E_LOCAL_TRUSTED_ALLOWED_HOSTS";

export const LocalTrustedRefusal = {
  Host: "host",
  Origin: "origin",
} as const;

export type LocalTrustedRefusal =
  (typeof LocalTrustedRefusal)[keyof typeof LocalTrustedRefusal];

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
]);
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

export function localTrustedRequestRefusal(
  request: { method: string; headers: Headers },
  env: NodeJS.ProcessEnv = process.env
): LocalTrustedRefusal | null {
  const allowed = allowedHostnames(env);
  const host = request.headers.get("host");
  if (!(host && isAllowedHostname(hostnameOf(`http://${host}`), allowed))) {
    return LocalTrustedRefusal.Host;
  }
  if (
    SAFE_METHODS.has(request.method.toUpperCase()) ||
    request.headers.has("authorization")
  ) {
    return null;
  }
  const origin = request.headers.get("origin");
  if (origin === null) {
    return null;
  }
  return isAllowedOrigin(origin, allowed) ? null : LocalTrustedRefusal.Origin;
}

function allowedHostnames(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const extra = (env[E2E_LOCAL_TRUSTED_ALLOWED_HOSTS_ENV] ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  return new Set([...LOOPBACK_HOSTNAMES, ...extra]);
}

function isAllowedOrigin(
  origin: string,
  allowed: ReadonlySet<string>
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  return (
    WEB_PROTOCOLS.has(parsed.protocol) &&
    isAllowedHostname(parsed.hostname, allowed)
  );
}

function isAllowedHostname(
  hostname: string | null,
  allowed: ReadonlySet<string>
): boolean {
  return hostname !== null && allowed.has(hostname.toLowerCase());
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}
