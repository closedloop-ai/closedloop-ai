import {
  isSupportedSearchType,
  type SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import { parseSearchQuery } from "@repo/api/src/types/search-query";

const WHITESPACE_RE = /\s+/;

function splitTokens(query: string): string[] {
  return query.split(WHITESPACE_RE).filter((token) => token.length > 0);
}

export function activeTypeKinds(query: string): SearchEntityType[] {
  return parseSearchQuery(query).filters.type?.kinds ?? [];
}

export function addTypeToken(query: string, kind: SearchEntityType): string {
  const tokens = splitTokens(query);
  const token = `type:${kind}`;
  if (tokens.includes(token)) {
    return query;
  }
  return [...tokens, token].join(" ");
}

export function removeTypeToken(query: string, kind: SearchEntityType): string {
  return splitTokens(query)
    .filter((token) => !isTypeTokenFor(token, kind))
    .join(" ");
}

export function toggleTypeToken(query: string, kind: SearchEntityType): string {
  return activeTypeKinds(query).includes(kind)
    ? removeTypeToken(query, kind)
    : addTypeToken(query, kind);
}

const TYPE_TOKEN_PREFIXES = ["type:", "type="] as const;

function isTypeTokenFor(token: string, kind: SearchEntityType): boolean {
  const lower = token.toLowerCase();
  const prefix = TYPE_TOKEN_PREFIXES.find((candidate) =>
    lower.startsWith(candidate)
  );
  if (!prefix) {
    return false;
  }
  const value = lower.slice(prefix.length);
  return isSupportedSearchType(value) && value === kind;
}
