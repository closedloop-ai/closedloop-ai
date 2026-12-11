import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { isDesktopSessionToken } from "@repo/auth/desktop-session-jwt";
import { auth, getAuth, verifyToken } from "@repo/auth/server";
import { ApiKeySource } from "@repo/database";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { apiKeysService } from "@/app/api-keys/service";
import { organizationsService } from "@/app/organizations/service";
import { usersService } from "@/app/users/service";
import type { VerifiedApiKeyContextWithMetadata } from "./api-key-context";
import {
  copyRequiredApiKeyScopes,
  type RequiredApiKeyScopes,
} from "./api-key-scopes";
import {
  type AnyAuthContextResult,
  AuthContextFailure,
  ORG_UNVERIFIABLE,
  type ResolvedAuthContext,
  UNAUTHENTICATED,
} from "./auth-context-failure";
import {
  getDesktopManagedPopRequestFailure,
  resolveDesktopManagedPopMode,
} from "./desktop-managed-pop";
import { resolveDesktopSessionContext } from "./desktop-session-auth";
import { resolveOrgHeader } from "./resolve-org-header";

export async function resolveAnyAuthContext(
  request: Request,
  options?: { requiredScopes?: RequiredApiKeyScopes }
): Promise<AnyAuthContextResult> {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (token?.startsWith("sk_live_")) {
    return toResult(
      await resolveApiKeyTokenContext(token, {
        request,
        requiredScopes: options?.requiredScopes ?? [ApiKeyScope.Read],
      })
    );
  }

  if (token && isDesktopSessionToken(token)) {
    const desktopContext = await resolveDesktopSessionContext(token);
    if (!desktopContext) {
      return UNAUTHENTICATED;
    }
    return {
      ok: true,
      context: {
        organizationId: desktopContext.organizationId,
        userId: desktopContext.user.id,
      },
    };
  }

  const requestResult = await resolveClerkRequestContext(request);
  if (isConclusive(requestResult)) {
    return requestResult;
  }

  if (token) {
    const bearerResult = await resolveClerkBearerTokenContext(token, request);
    if (isConclusive(bearerResult)) {
      return bearerResult;
    }
  }

  return resolveClerkContext(request);
}

export async function resolveApiKeyTokenContext(
  token: string,
  options:
    | RequiredApiKeyScopes
    | {
        request?: Request;
        requiredScopes?: RequiredApiKeyScopes;
      } = {}
): Promise<ResolvedAuthContext | null> {
  const resolvedOptions = Array.isArray(options)
    ? { requiredScopes: options }
    : options;
  const requiredScopes = copyRequiredApiKeyScopes(
    resolvedOptions.requiredScopes ?? [ApiKeyScope.Read]
  );
  if (!requiredScopes) {
    log.error("resolveApiKeyTokenContext: requiredScopes must not be empty");
    return null;
  }
  const keyContext = await apiKeysService.verifyKeyWithMetadata(token, {
    updateLastUsedAt: false,
  });
  if (!keyContext) {
    return null;
  }

  if (!requiredScopes.every((scope) => keyContext.scopes.includes(scope))) {
    return null;
  }

  const popAccepted = await isDesktopManagedPopAccepted(
    keyContext,
    resolvedOptions.request
  );
  if (!popAccepted) {
    return null;
  }

  return {
    organizationId: keyContext.organizationId,
    userId: keyContext.userId,
  };
}

async function isDesktopManagedPopAccepted(
  keyContext: VerifiedApiKeyContextWithMetadata,
  request: Request | undefined
): Promise<boolean> {
  if (
    keyContext.source !== ApiKeySource.DESKTOP_MANAGED ||
    !(keyContext.boundPublicKey && keyContext.gatewayId)
  ) {
    waitUntil(apiKeysService.touchLastUsedAt(keyContext.apiKeyId));
    return true;
  }

  if (request) {
    const popFailure = await getDesktopManagedPopRequestFailure({
      keyContext,
      request,
    });
    if (popFailure) {
      return false;
    }
    waitUntil(apiKeysService.touchLastUsedAt(keyContext.apiKeyId));
    return true;
  }

  const mode = await resolveDesktopManagedPopMode(keyContext);
  if (mode !== "enforce") {
    waitUntil(apiKeysService.touchLastUsedAt(keyContext.apiKeyId));
    return true;
  }

  return false;
}

function resolveClerkRequestContext(
  request: Request
): Promise<AnyAuthContextResult> {
  try {
    const requestAuth = getAuth(request as Parameters<typeof getAuth>[0], {
      acceptsToken: "any",
    });
    if (!(requestAuth.userId && requestAuth.orgId)) {
      return Promise.resolve(UNAUTHENTICATED);
    }

    return resolveClerkIdentityContext(
      requestAuth.userId,
      requestAuth.orgId,
      request
    );
  } catch {
    return Promise.resolve(UNAUTHENTICATED);
  }
}

async function resolveClerkBearerTokenContext(
  token: string,
  request?: Request
): Promise<AnyAuthContextResult> {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return UNAUTHENTICATED;
  }

  let claims: Awaited<ReturnType<typeof verifyToken>>;
  try {
    claims = await verifyToken(token, { secretKey });
  } catch {
    return UNAUTHENTICATED;
  }
  const clerkUserId = typeof claims.sub === "string" ? claims.sub : null;
  const clerkOrgId = typeof claims.org_id === "string" ? claims.org_id : null;
  if (!(clerkUserId && clerkOrgId)) {
    return UNAUTHENTICATED;
  }
  return resolveClerkIdentityContext(clerkUserId, clerkOrgId, request);
}

async function resolveClerkContext(
  request?: Request
): Promise<AnyAuthContextResult> {
  const { userId: clerkUserId, orgId: clerkOrgId } = await auth();
  if (!(clerkUserId && clerkOrgId)) {
    return UNAUTHENTICATED;
  }

  return await resolveClerkIdentityContext(clerkUserId, clerkOrgId, request);
}

async function resolveClerkIdentityContext(
  clerkUserId: string,
  clerkOrgId: string,
  request?: Request
): Promise<AnyAuthContextResult> {
  let effectiveClerkOrgId = clerkOrgId;

  if (request) {
    const orgResolution = await resolveOrgHeader(
      request,
      clerkUserId,
      clerkOrgId
    );
    if (orgResolution.kind === "unverifiable") {
      return ORG_UNVERIFIABLE;
    }
    if (orgResolution.kind === "forbidden") {
      return UNAUTHENTICATED;
    }
    effectiveClerkOrgId = orgResolution.clerkOrgId;
  }

  const organization =
    await organizationsService.findByClerkId(effectiveClerkOrgId);
  if (!organization) {
    return UNAUTHENTICATED;
  }

  const user = await usersService.findByClerkIdAndOrg(
    clerkUserId,
    organization.id
  );
  if (!user?.active) {
    return UNAUTHENTICATED;
  }

  return {
    ok: true,
    context: { organizationId: organization.id, userId: user.id },
  };
}

function toResult(context: ResolvedAuthContext | null): AnyAuthContextResult {
  return context ? { ok: true, context } : UNAUTHENTICATED;
}

function isConclusive(result: AnyAuthContextResult): boolean {
  return result.ok || result.failure === AuthContextFailure.OrgUnverifiable;
}
