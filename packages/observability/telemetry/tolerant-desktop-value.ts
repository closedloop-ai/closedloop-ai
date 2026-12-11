import { z } from "zod";

function objectValues<T extends Record<string, string>>(values: T) {
  return new Set(Object.values(values));
}

export function tolerantDesktopTelemetryValue<
  T extends { Unknown: string } & Record<string, string>,
>(values: T) {
  const knownValues = objectValues(values);
  return z.preprocess((value) => {
    if (typeof value !== "string") {
      return value;
    }
    return knownValues.has(value) ? value : values.Unknown;
  }, z.enum(values));
}

export const DESKTOP_TELEMETRY_TRUNCATION_MARKER = "[truncated]";

export function clampedDesktopTelemetryString(maxChars: number) {
  const headChars = maxChars - DESKTOP_TELEMETRY_TRUNCATION_MARKER.length;
  return z.preprocess((value) => {
    if (typeof value !== "string" || value.length <= maxChars) {
      return value;
    }
    return `${value.slice(0, headChars)}${DESKTOP_TELEMETRY_TRUNCATION_MARKER}`;
  }, z.string().max(maxChars));
}
