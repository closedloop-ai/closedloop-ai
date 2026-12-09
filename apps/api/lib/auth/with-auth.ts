import "server-only";

import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import { withPostHogRequestContext } from "@repo/analytics/node";
import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  AuthErrorCode,
  ORG_UNVERIFIABLE_MESSAGE,
} from "@repo/api/src/types/auth-error";
import type { ApiResult } from "@repo/api/src/types/common";
import { failure } from "@repo/api/src/types/common";
import type { User } from "@repo/api/src/types/user";
import { auth } from "@repo/auth/server";
import { log } from "@repo/observability/log";
import { type NextRequest, NextResponse } from "next/server";
import { runWithFeatureFlagOverrides } from "../feature-flags/feature-flag-request-scope-auth";
import { drainOrgAdminDenials } from "../observability/admin-denial-telemetry";
import { readResponseErrorCode } from "../observability/request-error-code";
import { readRouteParams } from "../observability/request-route-path";
import {
  recordRequestAuthenticatedIdentity,
  recordRequestClientAttribution,
  recordRequestErrorCause,
  runWithRequestSpanAttribution,
} from "../observability/request-span-attribution";
import {
  forbiddenResponse,
  logRequestCompleted,
  serviceUnavailableResponse,
  unauthorizedResponse,
} from "../route-utils";
import type { ArtifactEditAuthMethod } from "./artifact-edit-auth-method";
import { findOrCreateUser } from "./find-or-create-user";
import { resolveOrgHeader } from "./resolve-org-header";

export type RouteContext<_TRoute extends string = string> = {
  params: Promise<Record<string, string>>;
};

export type AuthContext = {
  user: User;
  clerkUserId: string;
  clerkOrgId: string;
  orgRole?: string;
  authMethod: ArtifactEditAuthMethod;
  clerkSessionId?: string;
  apiKeyId?: string;
  desktopSessionId?: string;
  apiKeyScopes?: ApiKeyScope[];
};

export type AuthenticatedJsonResponse<TResponse> = NextResponse<
  ApiResult<TResponse>
>;

/**
 * Route handler function type using Next.js RouteContext.
 *
 * @template TResponse - The response data type
 * @template TRoute - The route literal (e.g., '/projects/[id]') for type-safe params
 */
export type AuthenticatedHandler<TResponse, TRoute extends string = string> = (
  context: AuthContext,
  request: NextRequest,
  params: RouteContext<TRoute>["params"]
) => Promise<AuthenticatedJsonResponse<TResponse>>;

export function withAuth<TResponse, TRoute extends string = string>(
  handler: AuthenticatedHandler<TResponse, TRoute>
): (
  request: NextRequest,
  context: RouteContext<TRoute>
) => Promise<AuthenticatedJsonResponse<TResponse>> {
  return (
    request: NextRequest,
    routeContext: RouteContext<TRoute>
  ): Promise<AuthenticatedJsonResponse<TResponse>> =>
    runWithRequestSpanAttribution(async () => {
      const startMs = globalThis.performance.now();
      let response: AuthenticatedJsonResponse<TResponse> | undefined;
      try {
        recordRequestClientAttribution(request.headers);
        const {
          userId: clerkUserId,
          orgId: clerkOrgId,
          orgRole,
          sessionId: clerkSessionId,
        } = await auth();

        if (!(clerkUserId && clerkOrgId)) {
          response = unauthorizedResponse();
          return response;
        }

        const orgResolution = await resolveOrgHeader(
          request,
          clerkUserId,
          clerkOrgId,
          orgRole ?? undefined
        );
        if (orgResolution.kind === "forbidden") {
          response = forbiddenResponse({ code: AuthErrorCode.OrgForbidden });
          return response;
        }
        if (orgResolution.kind === "unverifiable") {
          response = serviceUnavailableResponse(ORG_UNVERIFIABLE_MESSAGE, {
            code: AuthErrorCode.OrgUnverifiable,
          });
          return response;
        }
        const effectiveClerkOrgId = orgResolution.clerkOrgId;
        const effectiveOrgRole = orgResolution.orgRole;

        const user = await findOrCreateUser(clerkUserId, effectiveClerkOrgId);

        if (!user?.active) {
          response = unauthorizedResponse();
          return response;
        }

        recordRequestAuthenticatedIdentity({
          organizationId: user.organizationId,
          userId: user.id,
        });

        const authContext: AuthContext = {
          user,
          clerkUserId,
          clerkOrgId: effectiveClerkOrgId,
          orgRole: effectiveOrgRole,
          authMethod: "session",
          apiKeyScopes: undefined,
          clerkSessionId,
        };

        response = await withPostHogRequestContext(request.headers, () =>
          runWithFeatureFlagOverrides(
            request,
            { clerkUserId, email: user.email },
            () => handler(authContext, request, routeContext.params)
          )
        );
        return response;
      } catch (error) {
        recordRequestErrorCause(error, SpanErrorSource.AuthWrapper);
        response = authErrorResponse("Authentication failed", error);
        return response;
      } finally {
        drainOrgAdminDenials();
        logRequestCompleted(
          request,
          startMs,
          response?.status ?? 500,
          await readResponseErrorCode(response),
          await readRouteParams(routeContext)
        );
      }
    });
}

function authErrorResponse(
  message: string,
  error: unknown,
  status = 500
): NextResponse<ApiResult<never>> {
  log.error(message, { error });
  return NextResponse.json(failure(message), { status });
}
