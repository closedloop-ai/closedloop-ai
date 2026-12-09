import { API_KEY_SCOPES, type ApiKeyScope } from "../types/api-key.ts";

export const API_KEY_SCOPES_UNRESOLVABLE_EVENT = "api_key_scopes_unresolvable";

export const API_KEY_SCOPES_UNRESOLVABLE_CODE = "api_key_scopes_unresolvable";

export const ApiKeyScopeResolutionStatus = {
  Resolved: "resolved",
  Unresolvable: "unresolvable",
} as const;
export type ApiKeyScopeResolutionStatus =
  (typeof ApiKeyScopeResolutionStatus)[keyof typeof ApiKeyScopeResolutionStatus];

export const ApiKeyScopeUnresolvableReason = {
  Absent: "absent",
  Empty: "empty",
  AllUnrecognized: "all_unrecognized",
} as const;
export type ApiKeyScopeUnresolvableReason =
  (typeof ApiKeyScopeUnresolvableReason)[keyof typeof ApiKeyScopeUnresolvableReason];

export type ApiKeyScopeResolution =
  | {
      status: typeof ApiKeyScopeResolutionStatus.Resolved;
      scopes: ApiKeyScope[];
    }
  | {
      status: typeof ApiKeyScopeResolutionStatus.Unresolvable;
      reason: ApiKeyScopeUnresolvableReason;
      rawScopeCount: number;
    };

const RECOGNIZED_API_KEY_SCOPES = new Set<string>(API_KEY_SCOPES);

export function sanitizeApiKeyScopes(scopes: unknown): ApiKeyScope[] {
  if (!Array.isArray(scopes)) {
    return [];
  }
  const recognized = scopes.filter(
    (scope): scope is ApiKeyScope =>
      typeof scope === "string" && RECOGNIZED_API_KEY_SCOPES.has(scope)
  );
  return [...new Set(recognized)];
}

export function resolveApiKeyScopes(scopes: unknown): ApiKeyScopeResolution {
  if (!Array.isArray(scopes)) {
    return {
      status: ApiKeyScopeResolutionStatus.Unresolvable,
      reason: ApiKeyScopeUnresolvableReason.Absent,
      rawScopeCount: 0,
    };
  }

  const sanitized = sanitizeApiKeyScopes(scopes);
  if (sanitized.length > 0) {
    return {
      status: ApiKeyScopeResolutionStatus.Resolved,
      scopes: sanitized,
    };
  }

  return {
    status: ApiKeyScopeResolutionStatus.Unresolvable,
    reason:
      scopes.length === 0
        ? ApiKeyScopeUnresolvableReason.Empty
        : ApiKeyScopeUnresolvableReason.AllUnrecognized,
    rawScopeCount: scopes.length,
  };
}

export function apiKeyScopesInclude(
  granted: readonly ApiKeyScope[],
  required: readonly ApiKeyScope[]
): boolean {
  return required.every((scope) => granted.includes(scope));
}
