import { WEB_SEARCH_COST_PER_REQUEST_USD } from "./harness-cost-parity";

export const SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH = [
  "usageExtras",
  "web_search_requests",
] as const;

export const SESSION_WEB_SEARCH_REQUESTS_JSON_PATH = `$.${SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH.join(".")}`;

export const MAX_SESSION_ESTIMATED_COST_USD = 99_999_999.999_999;

export const MAX_SESSION_WEB_SEARCH_REQUESTS = Math.floor(
  MAX_SESSION_ESTIMATED_COST_USD / WEB_SEARCH_COST_PER_REQUEST_USD
);

const SQLITE_INTEGER_TEXT_PREFIX = /^\s*[+-]?\d+/;

export function sessionWebSearchRequests(metadata: unknown): number {
  let cursor: unknown = metadata;
  for (const key of SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH) {
    if (
      typeof cursor !== "object" ||
      cursor === null ||
      Array.isArray(cursor)
    ) {
      return 0;
    }
    cursor = (cursor as Record<string, unknown>)[key];
  }
  const count = sqliteIntegerCast(cursor);
  if (count > MAX_SESSION_WEB_SEARCH_REQUESTS) {
    return 0;
  }
  return count;
}

function sqliteIntegerCast(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.max(0, Math.trunc(value));
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "string") {
    const prefix = SQLITE_INTEGER_TEXT_PREFIX.exec(value);
    if (!prefix) {
      return 0;
    }
    const parsed = Number(prefix[0]);
    if (!Number.isFinite(parsed)) {
      return 0;
    }
    return Math.max(0, parsed);
  }
  return 0;
}

export function sessionWebSearchCostUsd(metadata: unknown): number {
  return sessionWebSearchRequests(metadata) * WEB_SEARCH_COST_PER_REQUEST_USD;
}
