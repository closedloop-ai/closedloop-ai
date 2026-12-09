import {
  LONE_SURROGATE_RE,
  NUL_CHARACTER,
} from "@repo/api/src/types/postgres-text";

const LONE_SURROGATE_GLOBAL_RE = new RegExp(
  LONE_SURROGATE_RE,
  `${LONE_SURROGATE_RE.flags.replace("g", "")}g`
);
const UNICODE_REPLACEMENT_CHAR = String.fromCharCode(0xff_fd);

const MAX_SANITIZE_JSON_DEPTH = 200;

export function sanitizePostgresText(value: string): string {
  return value
    .replaceAll(NUL_CHARACTER, "")
    .replace(LONE_SURROGATE_GLOBAL_RE, UNICODE_REPLACEMENT_CHAR);
}

export class PostgresJsonDepthExceededError extends Error {
  constructor() {
    super("agent_sessions_payload_nested_too_deeply");
    this.name = "PostgresJsonDepthExceededError";
  }
}

export class PostgresJsonKeyCollisionError extends Error {
  constructor() {
    super("agent_sessions_payload_sanitized_key_collision");
    this.name = "PostgresJsonKeyCollisionError";
  }
}

type SanitizePostgresJsonOptions = {
  rejectKeyCollisions?: boolean;
};

export function sanitizePostgresJson<T>(
  value: T,
  options?: SanitizePostgresJsonOptions
): T {
  return sanitizeJsonValue(
    value,
    0,
    options?.rejectKeyCollisions ?? false
  ) as T;
}

function sanitizeJsonValue(
  value: unknown,
  depth: number,
  rejectKeyCollisions: boolean
): unknown {
  if (typeof value === "string") {
    return sanitizePostgresText(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_SANITIZE_JSON_DEPTH) {
    throw new PostgresJsonDepthExceededError();
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeJsonValue(item, depth + 1, rejectKeyCollisions)
    );
  }
  const sanitized: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    const safeKey = sanitizePostgresText(key);
    if (rejectKeyCollisions && Object.hasOwn(sanitized, safeKey)) {
      throw new PostgresJsonKeyCollisionError();
    }
    const safeValue = sanitizeJsonValue(nested, depth + 1, rejectKeyCollisions);
    if (safeKey === "__proto__") {
      Object.defineProperty(sanitized, safeKey, {
        value: safeValue,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      sanitized[safeKey] = safeValue;
    }
  }
  return sanitized;
}
