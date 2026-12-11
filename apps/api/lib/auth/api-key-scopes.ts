import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  API_KEY_SCOPES_UNRESOLVABLE_EVENT,
  ApiKeyScopeResolutionStatus,
  apiKeyScopesInclude,
  resolveApiKeyScopes,
} from "@repo/api/src/utils/api-key-scope-resolution";
import { log } from "@repo/observability/log";
import type { AuthContext } from "./with-auth";

export function hasApiKeyScopes(
  context: AuthContext,
  required: ApiKeyScope[]
): boolean {
  if (context.authMethod !== "api_key") {
    return true;
  }

  return apiKeyScopesAllow(context.apiKeyScopes, required, "with_api_key_auth");
}

export function apiKeyScopesAllow(
  scopes: ApiKeyScope[] | undefined,
  required: ApiKeyScope[],
  surface: string
): boolean {
  const resolution = resolveApiKeyScopes(scopes);
  if (resolution.status === ApiKeyScopeResolutionStatus.Unresolvable) {
    log.error(API_KEY_SCOPES_UNRESOLVABLE_EVENT, {
      surface,
      reason: resolution.reason,
      rawScopeCount: resolution.rawScopeCount,
      requiredScopes: required,
    });
    return false;
  }

  return apiKeyScopesInclude(resolution.scopes, required);
}

export type RequiredApiKeyScopes = [ApiKeyScope, ...ApiKeyScope[]];

export function copyRequiredApiKeyScopes(
  scopes: readonly ApiKeyScope[]
): RequiredApiKeyScopes | null {
  const [first, ...rest] = scopes;
  return first === undefined ? null : [first, ...rest];
}

export function assertRequiredApiKeyScopes(
  scopes: readonly ApiKeyScope[],
  surface: string
): RequiredApiKeyScopes {
  const copy = copyRequiredApiKeyScopes(scopes);
  if (!copy) {
    throw new Error(`${surface}: requiredScopes must not be empty`);
  }
  return copy;
}
