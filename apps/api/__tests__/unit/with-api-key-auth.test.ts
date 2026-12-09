import { generateKeyPairSync } from "node:crypto";
import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { ApiKeySource } from "@repo/database";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const mockIsFeatureEnabled = vi.hoisted(() => vi.fn());
const mockWaitUntil = vi.hoisted(() => vi.fn());

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));
vi.mock("@repo/observability/error", () => ({
  parseError: (e: unknown) => String(e),
}));
vi.mock("@repo/analytics/server", () => ({
  analytics: {
    isFeatureEnabled: mockIsFeatureEnabled,
  },
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: mockWaitUntil,
}));

vi.mock("@/app/api-keys/service", () => ({
  apiKeysService: {
    touchLastUsedAt: vi.fn(),
    verifyKey: vi.fn(),
    verifyKeyWithMetadata: vi.fn(),
  },
}));
vi.mock("@/app/users/service", () => ({
  usersService: { findById: vi.fn() },
}));

import { apiKeysService } from "@/app/api-keys/service";
import { usersService } from "@/app/users/service";
import { withApiKeyAuth } from "@/lib/auth/with-api-key-auth";
import type { AuthContext } from "@/lib/auth/with-auth";
import { forbiddenResponse, unauthorizedResponse } from "@/lib/route-utils";

const mockVerifyKeyWithMetadata = apiKeysService.verifyKeyWithMetadata as Mock;
const mockTouchLastUsedAt = apiKeysService.touchLastUsedAt as Mock;
const mockFindUser = usersService.findById as Mock;

const REQUEST_URL = "https://api.closedloop.ai/compute-targets/register";

function createRequest(authorization?: string) {
  const headers = new Headers();
  if (authorization) {
    headers.set("authorization", authorization);
  }
  return {
    headers,
    method: "POST",
    url: REQUEST_URL,
  } as unknown as Request;
}

const INTERNAL_ORG_ID = "internal-org-uuid";
const CLERK_ORG_ID = "org_clerk_abc123";

describe("withApiKeyAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsFeatureEnabled.mockResolvedValue(true);
    mockTouchLastUsedAt.mockResolvedValue(undefined);
  });

  it("sets clerkOrgId to the organization's Clerk ID, not the internal DB ID", async () => {
    let capturedContext: AuthContext | undefined;
    const handler = vi.fn((ctx: AuthContext) => {
      capturedContext = ctx;
      return Response.json({ ok: true });
    });

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user-created",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: ["read"],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    });
    mockFindUser.mockResolvedValue({
      id: "user-1",
      clerkId: "clerk_user_1",
      organizationId: INTERNAL_ORG_ID,
      active: true,
    });

    const wrapped = withApiKeyAuth(handler as never);
    await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(capturedContext).toBeDefined();
    expect(capturedContext?.clerkOrgId).toBe(CLERK_ORG_ID);
    expect(capturedContext?.clerkOrgId).not.toBe(INTERNAL_ORG_ID);
    expect(capturedContext?.clerkUserId).toBe("clerk_user_1");
    expect(capturedContext?.authMethod).toBe("api_key");
  });

  it("hands the handler the id of the key that verified (ISS-12552 receipts)", async () => {
    let capturedContext: AuthContext | undefined;
    const handler = vi.fn((ctx: AuthContext) => {
      capturedContext = ctx;
      return Response.json({ ok: true });
    });

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-receipt-owner",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: ["write"],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    });
    mockFindUser.mockResolvedValue({
      id: "user-1",
      clerkId: "clerk_user_1",
      organizationId: INTERNAL_ORG_ID,
      active: true,
    });

    const wrapped = withApiKeyAuth(handler as never);
    await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(capturedContext?.apiKeyId).toBe("api-key-receipt-owner");
  });

  it("returns 401 when the verified key's user row is gone", async () => {
    const handler = vi.fn(async () => new Response());

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user-created",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: [],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    });
    mockFindUser.mockResolvedValue(null);

    const wrapped = withApiKeyAuth(handler as never);
    const response = await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("treats missing PoP headers as bearer-compatible whatever PostHog reports", async () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const handler = vi.fn(async () => new Response());

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-bound",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: ["read", "write"],
      source: ApiKeySource.DESKTOP_MANAGED,
      gatewayId: "gateway-1",
      boundPublicKey: publicKey
        .export({ format: "pem", type: "spki" })
        .toString(),
    });
    mockFindUser.mockResolvedValue({
      id: "user-1",
      clerkId: "clerk_user_1",
      organizationId: INTERNAL_ORG_ID,
      active: true,
    });

    const wrapped = withApiKeyAuth(handler as never);
    const response = await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
    expect(mockWaitUntil).toHaveBeenCalledTimes(2);
  });

  it("does not report non-PoP lookup exceptions as PoP verifier outages", async () => {
    const handler = vi.fn(async () => new Response());

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user-created",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: ["read", "write"],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    });
    mockFindUser.mockRejectedValue(new Error("db unavailable"));

    const wrapped = withApiKeyAuth(handler as never);
    const response = await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Authentication failed",
    });
    expect(response.status).toBe(500);
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a bearer token without the sk_live_ prefix before any key lookup", async () => {
    const handler = vi.fn(async () => new Response());

    const wrapped = withApiKeyAuth(handler as never);
    const response = await wrapped(
      createRequest("Bearer sk_test_notlive") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      await unauthorizedResponse().json()
    );
    expect(mockVerifyKeyWithMetadata).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 403 when the verified key's scopes do not satisfy requiredScopes", async () => {
    const handler = vi.fn(async () => new Response());

    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user-created",
      clerkUserId: "clerk_user_1",
      organizationClerkId: CLERK_ORG_ID,
      userId: "user-1",
      organizationId: INTERNAL_ORG_ID,
      scopes: [ApiKeyScope.Read],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    });
    mockFindUser.mockResolvedValue({
      id: "user-1",
      clerkId: "clerk_user_1",
      organizationId: INTERNAL_ORG_ID,
      active: true,
    });

    const wrapped = withApiKeyAuth(handler as never, {
      requiredScopes: [ApiKeyScope.Write],
    });
    const response = await wrapped(
      createRequest("Bearer sk_live_testkey") as never,
      { params: Promise.resolve({}) } as never
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(
      await forbiddenResponse().json()
    );
    expect(mockFindUser).toHaveBeenCalledWith("user-1", INTERNAL_ORG_ID);
    expect(handler).not.toHaveBeenCalled();
  });
});
