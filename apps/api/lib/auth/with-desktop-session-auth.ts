import "server-only";

import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import { failure } from "@repo/api/src/types/common";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { type NextRequest, NextResponse } from "next/server";
import { runWithFeatureFlagOverrides } from "../feature-flags/feature-flag-request-scope-auth";
import { readResponseErrorCode } from "../observability/request-error-code";
import { readRouteParams } from "../observability/request-route-path";
import {
  recordRequestAuthenticatedIdentity,
  recordRequestClientAttribution,
  recordRequestErrorCause,
  runWithRequestSpanAttribution,
} from "../observability/request-span-attribution";
import {
  getBearerToken,
  logRequestCompleted,
  unauthorizedResponse,
} from "../route-utils";
import { resolveDesktopSessionContext } from "./desktop-session-auth";
import type {
  AuthContext,
  AuthenticatedHandler,
  AuthenticatedJsonResponse,
  RouteContext,
} from "./with-auth";

export function withDesktopSessionAuth<
  TResponse,
  TRoute extends string = string,
>(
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
        const token = getBearerToken(request);
        if (!token) {
          response = unauthorizedResponse();
          return response;
        }

        const resolved = await resolveDesktopSessionContext(token);
        if (!resolved) {
          response = unauthorizedResponse();
          return response;
        }

        recordRequestAuthenticatedIdentity({
          organizationId: resolved.organizationId,
          userId: resolved.user.id,
        });

        const authContext: AuthContext = {
          user: resolved.user,
          clerkUserId: resolved.user.clerkId,
          clerkOrgId: resolved.clerkOrgId,
          orgRole: undefined,
          authMethod: "desktop_session",
          desktopSessionId: resolved.desktopSessionId,
          apiKeyScopes: undefined,
        };

        response = await runWithFeatureFlagOverrides(
          request,
          { clerkUserId: resolved.user.clerkId, email: resolved.user.email },
          () => handler(authContext, request, routeContext.params)
        );
        return response;
      } catch (error) {
        log.error("Desktop session authentication failed", {
          error: parseError(error),
        });
        recordRequestErrorCause(error, SpanErrorSource.AuthWrapper);
        response = NextResponse.json(failure("Authentication failed"), {
          status: 500,
        });
        return response;
      } finally {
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
