import {
  DESKTOP_ANALYTICS_ARRAY_ELEMENT_MAX_LENGTH,
  DESKTOP_ANALYTICS_ARRAY_MAX_ITEMS,
  DESKTOP_ANALYTICS_ARRAY_PROPERTY_KEYS,
  DESKTOP_ANALYTICS_STRING_MAX_LENGTH,
} from "@repo/api/src/types/desktop-analytics";

export function sanitizeAnalyticsProperties(
  properties: Record<string, unknown>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined) {
      continue;
    }
    if (typeof value === "string") {
      sanitized[key] = value.slice(0, DESKTOP_ANALYTICS_STRING_MAX_LENGTH);
      continue;
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      sanitized[key] = null;
      continue;
    }
    if (Array.isArray(value)) {
      if (DESKTOP_ANALYTICS_ARRAY_PROPERTY_KEYS.has(key)) {
        sanitized[key] = value
          .filter((element): element is string => typeof element === "string")
          .slice(0, DESKTOP_ANALYTICS_ARRAY_MAX_ITEMS)
          .map((element) =>
            element.slice(0, DESKTOP_ANALYTICS_ARRAY_ELEMENT_MAX_LENGTH)
          );
      }
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}
