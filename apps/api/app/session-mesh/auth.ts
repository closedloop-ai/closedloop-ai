import { SessionMeshForbiddenCode } from "@repo/api/src/types/session-mesh";
import type { RequiredApiKeyScopes } from "@/lib/auth/api-key-scopes";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type { AuthenticatedHandler } from "@/lib/auth/with-auth";
import { isFeatureFlagEnabledForAnyIdentity } from "@/lib/feature-flag-identity";
import { SESSION_MESH_V1_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { forbiddenResponse } from "@/lib/route-utils";
import { meshRequestBudget } from "./request-budget";

export function withSessionMeshAuth<T>(
  handler: AuthenticatedHandler<T>,
  options?: { requiredScopes?: RequiredApiKeyScopes }
) {
  return withAnyAuth<T>(async (context, request, params) => {
    const throttled = meshRequestBudget.check(
      request,
      context.user.organizationId,
      context.user.id
    );
    if (throttled) {
      return throttled;
    }
    const enabled = await isFeatureFlagEnabledForAnyIdentity(
      SESSION_MESH_V1_SERVER_FLAG,
      { userId: context.user.id, clerkUserId: context.clerkUserId },
      "session_mesh_feature_flag_unavailable"
    );
    if (!enabled) {
      return forbiddenResponse({ code: SessionMeshForbiddenCode.Disabled });
    }
    return handler(context, request, params);
  }, options);
}
