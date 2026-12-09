import { log } from "@repo/observability/log";

export function parsePositiveIntegerEnv(
  name: string,
  defaultValue: number,
  minimumValue = 1,
  maximumValue = Number.MAX_SAFE_INTEGER
): number {
  const rawValue = process.env[name];
  if (!rawValue) {
    return defaultValue;
  }

  const parsedValue = Number(rawValue);
  if (
    !Number.isSafeInteger(parsedValue) ||
    parsedValue < minimumValue ||
    parsedValue > maximumValue
  ) {
    log.warn(
      `${name}="${rawValue}" is invalid. Using default value ${defaultValue}.`
    );
    return defaultValue;
  }

  return parsedValue;
}
