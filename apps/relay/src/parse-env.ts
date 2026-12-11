import { parsePositiveEnvMs as parseSharedPositiveEnvMs } from "@closedloop-ai/shared-platform/parse-env-ms";
import { log } from "@repo/observability/log";

export function parseOptionalBoundedEnvInt(
  name: string,
  min: number
): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    log.warn(`Invalid ${name}, ignoring (using built-in default)`, {
      value: raw,
      min,
    });
    return undefined;
  }
  return value;
}

export function parsePositiveEnvMs(name: string, defaultMs: number): number {
  return parseSharedPositiveEnvMs(name, defaultMs, log.warn);
}
