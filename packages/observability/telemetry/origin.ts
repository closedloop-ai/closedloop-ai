export const Origin = {
  Desktop: "desktop",
  Api: "api",
  Relay: "relay",
  Mcp: "mcp",
  Realtime: "realtime",
  DocSync: "doc-sync",
  Unknown: "unknown",
} as const;

export type Origin = (typeof Origin)[keyof typeof Origin];

export const KNOWN_ORIGINS: readonly Origin[] = Object.values(Origin).filter(
  (v) => v !== Origin.Unknown
);

function resolveOrigin(): Origin {
  const ddService = process.env.DD_SERVICE;
  const normalized = ddService?.startsWith("cl-")
    ? ddService.slice(3)
    : ddService;

  const matched = KNOWN_ORIGINS.find((o) => o === normalized);

  if (matched !== undefined) {
    return matched;
  }

  if (typeof window === "undefined") {
    console.warn(
      JSON.stringify({
        level: "warn",
        status: "warn",
        event: "telemetry.origin_fallback",
        message:
          "observability: DD_SERVICE did not match a known origin; defaulting to 'unknown'",
        DD_SERVICE: ddService,
        stripped: normalized,
      })
    );
  }

  return Origin.Unknown;
}

export const ORIGIN: Origin = resolveOrigin();
