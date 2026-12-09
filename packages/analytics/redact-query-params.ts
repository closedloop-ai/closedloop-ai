import {
  ANALYTICS_REDACTION_MARKER,
  SENSITIVE_QUERY_PARAM_KEYS,
} from "./sensitive-query-params";

export function redactedSearchString(searchParams: URLSearchParams): string {
  const redacted = new URLSearchParams();
  for (const [key, value] of searchParams) {
    redacted.append(
      key,
      SENSITIVE_QUERY_PARAM_KEYS.has(key) ? ANALYTICS_REDACTION_MARKER : value
    );
  }
  return redacted.toString();
}
