import "server-only";

import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { isDesktopSessionToken } from "@repo/auth/desktop-session-jwt";
import type { NextRequest } from "next/server";
import {
  assertRequiredApiKeyScopes,
  type RequiredApiKeyScopes,
} from "./api-key-scopes";
import { withApiKeyAuth } from "./with-api-key-auth";
import type {
  AuthenticatedHandler,
  AuthenticatedJsonResponse,
} from "./with-auth";
import { withAuth } from "./with-auth";
import { withDesktopSessionAuth } from "./with-desktop-session-auth";

export function withAnyAuth<TResponse, TRoute extends string = string>(
  handler: AuthenticatedHandler<TResponse, TRoute>,
  options?: { requiredScopes?: RequiredApiKeyScopes }
): (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<AuthenticatedJsonResponse<TResponse>> {
  const routeScopes = options?.requiredScopes
    ? assertRequiredApiKeyScopes(options.requiredScopes, "withAnyAuth")
    : undefined;

  return (
    request: NextRequest,
    context: { params: Promise<Record<string, string>> }
  ): Promise<AuthenticatedJsonResponse<TResponse>> => {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : null;

    if (token?.startsWith("sk_live_")) {
      return withApiKeyAuth<TResponse, TRoute>(handler, {
        requiredScopes:
          routeScopes ?? defaultApiKeyScopesForMethod(request.method),
      })(request, context);
    }

    if (token && isDesktopSessionToken(token)) {
      return withDesktopSessionAuth<TResponse, TRoute>(handler)(
        request,
        context
      );
    }

    return withAuth<TResponse, TRoute>(handler)(request, context);
  };
}

function defaultApiKeyScopesForMethod(method: string): RequiredApiKeyScopes {
  if (method === "GET" || method === "HEAD") {
    return [ApiKeyScope.Read];
  }
  if (method === "DELETE") {
    return [ApiKeyScope.Delete];
  }
  return [ApiKeyScope.Write];
}
