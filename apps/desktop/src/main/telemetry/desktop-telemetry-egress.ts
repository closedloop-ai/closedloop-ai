export const DESKTOP_TELEMETRY_EGRESS_ENV_VAR =
  "CLOSEDLOOP_DESKTOP_TELEMETRY_EGRESS";

const EGRESS_ENABLE_VALUES = new Set(["1", "true", "yes"]);
const EGRESS_DISABLE_VALUES = new Set(["0", "false", "no"]);

export type ResolveDesktopTelemetryEgressEnabledInput = {
  isPackaged: boolean;
  env: NodeJS.ProcessEnv;
};

export function resolveDesktopTelemetryEgressEnabled({
  isPackaged,
  env,
}: ResolveDesktopTelemetryEgressEnabledInput): boolean {
  const override = env[DESKTOP_TELEMETRY_EGRESS_ENV_VAR]?.trim().toLowerCase();
  if (override) {
    if (EGRESS_ENABLE_VALUES.has(override)) {
      return true;
    }
    if (EGRESS_DISABLE_VALUES.has(override)) {
      return false;
    }
  }
  return isPackaged;
}
