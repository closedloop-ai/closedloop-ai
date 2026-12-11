import {
  ANALYTICS_REDACTION_MARKER,
  SENSITIVE_QUERY_PARAM_KEYS,
} from "./sensitive-query-params";

const PLUS_SIGNS = /\+/g;

export function redactAnalyticsUrl(url: string): string {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : url.slice(hashAt);

  const queryAt = beforeHash.indexOf("?");
  if (queryAt === -1) {
    return url;
  }

  const base = beforeHash.slice(0, queryAt);
  const parts = beforeHash.slice(queryAt + 1).split("&");

  let redactedAny = false;
  const rewritten = parts.map((part) => {
    const redacted = redactQueryPart(part);
    if (redacted !== part) {
      redactedAny = true;
    }
    return redacted;
  });

  if (!redactedAny) {
    return url;
  }
  return `${base}?${rewritten.join("&")}${hash}`;
}

function redactQueryPart(part: string): string {
  const equalsAt = part.indexOf("=");
  if (equalsAt === -1) {
    return part;
  }
  const rawKey = part.slice(0, equalsAt);
  const rawValue = part.slice(equalsAt + 1);
  if (rawValue === "" || rawValue === ANALYTICS_REDACTION_MARKER) {
    return part;
  }
  if (!SENSITIVE_QUERY_PARAM_KEYS.has(decodeQueryKey(rawKey))) {
    return part;
  }
  return `${rawKey}=${ANALYTICS_REDACTION_MARKER}`;
}

function decodeQueryKey(rawKey: string): string {
  const withSpaces = rawKey.replace(PLUS_SIGNS, " ");
  try {
    return decodeURIComponent(withSpaces);
  } catch {
    return rawKey;
  }
}
