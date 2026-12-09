// (which the Vercel → Datadog log drain parsed into facets until ISS-12796
// deleted it on 2026-10-21). Without a

// the Datadog HTTP intake body and the structured-console JSON line. It does
// NOT touch the human-readable local-dev console line (that path skips
// JSON.stringify), which is by design (dev logs stay readable) but means raw
// meta can still appear in a developer's local terminal; it is not a complete
// source-log redactor for non-JSON sinks.

import { SECRET_VALUE_REPLACE_PATTERN } from "@closedloop-ai/loops-api/secret-value-pattern";

const REDACTED = "[redacted]";

const SENSITIVE_KEY_FRAGMENTS = [
  "apikey",
  "apisecret",
  "apitoken",
  "accesskey",
  "secretkey",
  "privatekey",
  "accesstoken",
  "refreshtoken",
  "sessiontoken",
  "idtoken",
  "authtoken",
  "bearertoken",
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "secret",
  "credential",
  "authorization",
  "cookie",
  "email",
] as const;

const EMAIL_VALUE_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[\s_-]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (!normalized) {
    return false;
  }
  if (normalized.endsWith("token") && !normalized.endsWith("tokens")) {
    return true;
  }
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment)
  );
}

export function redactSensitiveText(value: string): string {
  return value
    .replace(SECRET_VALUE_REPLACE_PATTERN, REDACTED)
    .replace(EMAIL_VALUE_RE, REDACTED);
}

export function redactLogValue(key: string, value: unknown): unknown {
  if (key && hasRedactableContent(value) && isSensitiveKey(key)) {
    return REDACTED;
  }
  if (typeof value === "string") {
    return redactSensitiveText(value);
  }
  return value;
}

function hasRedactableContent(value: unknown): boolean {
  if (value == null) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim() !== "";
  }
  return true;
}
