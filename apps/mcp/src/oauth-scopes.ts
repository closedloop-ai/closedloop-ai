import {
  API_KEY_SCOPES,
  type ApiKeyScope,
} from "@repo/api/src/types/api-key.js";
import {
  API_KEY_SCOPES_UNRESOLVABLE_EVENT,
  ApiKeyScopeResolutionStatus,
  resolveApiKeyScopes,
} from "@repo/api/src/utils/api-key-scope-resolution.js";
import { log } from "@repo/observability/log";
import type { VerifiedApiKeyContext } from "./api-key-contract.js";

const SCOPE_SPLIT_REGEX = /\s+/;

export const READ_SCOPE = "read" satisfies ApiKeyScope;
export const WRITE_SCOPE = "write" satisfies ApiKeyScope;
export const DELETE_SCOPE = "delete" satisfies ApiKeyScope;

export const API_KEY_SCOPE_SET = new Set<string>(API_KEY_SCOPES);

export const UNRESOLVABLE_KEY_SCOPES_DESCRIPTION =
  "API key has no resolvable scopes; the key must be reissued";

export const NO_OVERLAP_REFRESH_GRANT_DESCRIPTION =
  "The refresh token grant no longer overlaps the API key scopes; reauthorize";

export function parseScopeParam(scopeParam?: string): string[] {
  if (!scopeParam?.trim()) {
    return [];
  }
  return scopeParam.trim().split(SCOPE_SPLIT_REGEX);
}

export function hasWriteScope(scopes: string[]): boolean {
  return scopes.includes(WRITE_SCOPE);
}

export function isValidTokenScopeClaim(scopes: unknown): scopes is string[] {
  return (
    Array.isArray(scopes) &&
    scopes.length > 0 &&
    scopes.every(
      (scope) => typeof scope === "string" && API_KEY_SCOPE_SET.has(scope)
    )
  );
}

export function hasRequiredScopes(
  grantedScopes: string[],
  requiredScopes: ApiKeyScope[]
): boolean {
  return requiredScopes.every((scope) => grantedScopes.includes(scope));
}

export function effectiveKeyScopes(
  context: VerifiedApiKeyContext
): string[] | null {
  const resolution = resolveApiKeyScopes(context.scopes);
  if (resolution.status === ApiKeyScopeResolutionStatus.Unresolvable) {
    log.error(API_KEY_SCOPES_UNRESOLVABLE_EVENT, {
      surface: "mcp_oauth",
      reason: resolution.reason,
      rawScopeCount: resolution.rawScopeCount,
      userId: context.userId,
      organizationId: context.organizationId,
    });
    return null;
  }
  return resolution.scopes;
}

export function narrowTokenGrantToKeyScopes(
  tokenScopes: string[],
  keyScopes: string[]
): string[] | null {
  const granted = tokenScopes.filter((scope) => keyScopes.includes(scope));
  return granted.length > 0 ? granted : null;
}

export function resolveGrantedScopes(
  requestedScopes: string[],
  keyScopes: string[]
): string[] | null {
  if (requestedScopes.length === 0) {
    return keyScopes;
  }
  const intersection = requestedScopes.filter((s) => keyScopes.includes(s));
  return intersection.length > 0 ? intersection : null;
}

export const RefreshScopeResolutionKind = {
  Ok: "ok",
  UnresolvableKey: "unresolvable_key",
  OverScope: "over_scope",
  NoOverlap: "no_overlap",
} as const;
export type RefreshScopeResolutionKind =
  (typeof RefreshScopeResolutionKind)[keyof typeof RefreshScopeResolutionKind];

export type RefreshScopeResolution =
  | { kind: typeof RefreshScopeResolutionKind.Ok; scopes: string[] }
  | { kind: typeof RefreshScopeResolutionKind.UnresolvableKey }
  | { kind: typeof RefreshScopeResolutionKind.OverScope }
  | { kind: typeof RefreshScopeResolutionKind.NoOverlap };

export function resolveRefreshGrantScopes(
  context: VerifiedApiKeyContext,
  refreshScopes: string[],
  requestedScope: string | undefined
): RefreshScopeResolution {
  const keyScopes = effectiveKeyScopes(context);
  if (!keyScopes) {
    return { kind: RefreshScopeResolutionKind.UnresolvableKey };
  }
  const grantScopes = refreshScopes.filter((scope) =>
    keyScopes.includes(scope)
  );
  if (grantScopes.length === 0) {
    return { kind: RefreshScopeResolutionKind.NoOverlap };
  }
  const requestedScopes = parseScopeParam(requestedScope);
  const scopes = requestedScopes.length > 0 ? requestedScopes : grantScopes;
  if (scopes.some((scope) => !grantScopes.includes(scope))) {
    return { kind: RefreshScopeResolutionKind.OverScope };
  }
  return { kind: RefreshScopeResolutionKind.Ok, scopes };
}

export function refreshScopeRefusalDescription(
  kind: Exclude<
    RefreshScopeResolutionKind,
    typeof RefreshScopeResolutionKind.Ok
  >
): string {
  if (kind === RefreshScopeResolutionKind.UnresolvableKey) {
    return UNRESOLVABLE_KEY_SCOPES_DESCRIPTION;
  }
  if (kind === RefreshScopeResolutionKind.NoOverlap) {
    return NO_OVERLAP_REFRESH_GRANT_DESCRIPTION;
  }
  return "Requested scope exceeds the refresh token grant";
}
export function resolveLocalKeyScopes(record: {
  id: string;
  userId: string;
  organizationId: string;
  scopes: unknown;
}): ApiKeyScope[] | null {
  const resolution = resolveApiKeyScopes(record.scopes);
  if (resolution.status === ApiKeyScopeResolutionStatus.Unresolvable) {
    log.error(API_KEY_SCOPES_UNRESOLVABLE_EVENT, {
      surface: "mcp_local_key_verification",
      reason: resolution.reason,
      rawScopeCount: resolution.rawScopeCount,
      apiKeyId: record.id,
      userId: record.userId,
      organizationId: record.organizationId,
    });
    return null;
  }
  return resolution.scopes;
}

export const DEFAULT_TOOL_REQUIRED_SCOPES: ApiKeyScope[] = [READ_SCOPE];

export function toolRequiredScopes(registration: {
  requiredScopes?: ApiKeyScope[];
  requiresWrite?: boolean;
}): ApiKeyScope[] {
  if (registration.requiredScopes) {
    return registration.requiredScopes;
  }
  if (registration.requiresWrite) {
    return [WRITE_SCOPE];
  }
  return DEFAULT_TOOL_REQUIRED_SCOPES;
}

export function revalidateCachedGrant(
  context: VerifiedApiKeyContext,
  cachedGrantedScopes: string[]
): string[] | null {
  const keyScopes = effectiveKeyScopes(context);
  if (!keyScopes) {
    return null;
  }
  return narrowTokenGrantToKeyScopes(cachedGrantedScopes, keyScopes);
}
