import "server-only";

import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { failure } from "@repo/api/src/types/common";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { type NextRequest, NextResponse } from "next/server";
import { apiKeysService } from "@/app/api-keys/service";
import { usersService } from "@/app/users/service";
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
  getBearerToken,
  logRequestCompleted,
  unauthorizedResponse,
} from "../route-utils";
import type { VerifiedApiKeyContextWithMetadata } from "./api-key-context";
import { hasApiKeyScopes } from "./api-key-scopes";
import { getDesktopManagedPopRequestFailure } from "./desktop-managed-pop";
import type {
  AuthContext,
  AuthenticatedHandler,
  AuthenticatedJsonResponse,
  RouteContext,
} from "./with-auth";

type ApiKeyAuthOptions = {
  requiredScopes?: ApiKeyScope[];
};

type ResolveApiKeyResult =
  | {
      context: VerifiedApiKeyContextWithMetadata;
      response: null;
    }
  | { context: null; response: NextResponse };

export function withApiKeyAuth<TResponse, TRoute extends string = string>(
  handler: AuthenticatedHandler<TResponse, TRoute>,
  options?: ApiKeyAuthOptions
): (
  request: NextRequest,
  context: RouteContext<TRoute>
) => Promise<AuthenticatedJsonResponse<TResponse>> {
  return (
    request: NextRequest,
    routeContext: RouteContext<TRoute>
  ): Promise<AuthenticatedJsonResponse<TResponse>> =>
    runWithRequestSpanAttribution(() =>
      handleApiKeyAuthenticatedRequest(handler, options, request, routeContext)
    );
}

async function resolveApiKeyContext(
  token: string
): Promise<ResolveApiKeyResult> {
  const context = await apiKeysService.verifyKeyWithMetadata(token, {
    updateLastUsedAt: false,
  });
  if (!context) {
    return unauthorizedResult();
  }
  return { context, response: null };
}

function unauthorizedResult(): ResolveApiKeyResult {
  return { context: null, response: unauthorizedResponse() };
}

async function handleApiKeyAuthenticatedRequest<
  TResponse,
  TRoute extends string,
>(
  handler: AuthenticatedHandler<TResponse, TRoute>,
  options: ApiKeyAuthOptions | undefined,
  request: NextRequest,
  routeContext: RouteContext<TRoute>
): Promise<AuthenticatedJsonResponse<TResponse>> {
  const startMs = globalThis.performance.now();
  let response: AuthenticatedJsonResponse<TResponse> | undefined;
  try {
    recordRequestClientAttribution(request.headers);
    const token = getBearerToken(request);

    if (!token?.startsWith("sk_live_")) {
      response = unauthorizedResponse();
      return response;
    }

    const apiKeyResult = await resolveApiKeyContext(token);
    if (apiKeyResult.response) {
      response = apiKeyResult.response as AuthenticatedJsonResponse<TResponse>;
      return response;
    }
    const keyContext = apiKeyResult.context;

    const user = await usersService.findById(
      keyContext.userId,
      keyContext.organizationId
    );

    if (!user) {
      response = unauthorizedResponse();
      return response;
    }

    const popFailure = await getDesktopManagedPopRequestFailure({
      keyContext,
      request,
    });
    if (popFailure) {
      response = NextResponse.json(failure(popFailure.message), {
        status: popFailure.status,
      });
      return response;
    }
    waitUntil(apiKeysService.touchLastUsedAt(keyContext.apiKeyId));

    recordRequestAuthenticatedIdentity({
      organizationId: user.organizationId,
      userId: user.id,
    });

    const authContext: AuthContext = {
      user,
      clerkUserId: user.clerkId,
      clerkOrgId: keyContext.organizationClerkId,
      orgRole: undefined,
      authMethod: "api_key",
      apiKeyId: keyContext.apiKeyId,
      apiKeyScopes: keyContext.scopes,
    };

    if (
      options?.requiredScopes &&
      !hasApiKeyScopes(authContext, options.requiredScopes)
    ) {
      response = forbiddenResponse();
      return response;
    }

    response = await handler(authContext, request, routeContext.params);
    return response;
  } catch (error) {
    log.error("API key authentication failed", { error });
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
}
