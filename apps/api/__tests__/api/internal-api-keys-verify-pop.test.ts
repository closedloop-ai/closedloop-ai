import { generateKeyPairSync } from "node:crypto";
import { API_KEY_SCOPES_UNRESOLVABLE_CODE } from "@repo/api/src/utils/api-key-scope-resolution";
import { ApiKeySource } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/internal/api-keys/verify/route";
import { ApiKeyVerificationStatus } from "@/lib/auth/api-key-verification";

const mockVerifyKeyWithMetadata = vi.hoisted(() => vi.fn());
const mockVerifyKeyOutcome = vi.hoisted(() => vi.fn());
const mockTouchLastUsedAt = vi.hoisted(() => vi.fn());
const mockWaitUntil = vi.hoisted(() => vi.fn());

vi.mock("@/app/api-keys/service", () => ({
  apiKeysService: {
    touchLastUsedAt: mockTouchLastUsedAt,
    verifyKeyWithMetadata: mockVerifyKeyWithMetadata,
    verifyKeyOutcome: async (...args: unknown[]) => {
      const override = mockVerifyKeyOutcome(...args);
      if (override) {
        return override;
      }
      const context = await mockVerifyKeyWithMetadata(...args);
      return context
        ? { status: ApiKeyVerificationStatus.Ok, context }
        : { status: ApiKeyVerificationStatus.Invalid };
    },
  },
}));

vi.mock("@/lib/observability/with-request-completed", () => ({
  withRequestCompleted: <T>(handler: T) => handler,
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: mockWaitUntil,
}));

const INTERNAL_SECRET = "test-internal-secret";

function makeRequest(
  input: { desktopPopRequired?: boolean } = {},
  options: {
    headers?: Record<string, string>;
    internalSecret?: string;
    omitInternalSecret?: boolean;
  } = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...options.headers,
  };
  if (!options.omitInternalSecret) {
    headers["X-Internal-Secret"] = options.internalSecret ?? INTERNAL_SECRET;
  }
  return new Request("https://api.closedloop.ai/internal/api-keys/verify", {
    method: "POST",
    headers,
    body: JSON.stringify({ key: "sk_live_test", ...input }),
  });
}

function validPublicKeyPem(): string {
  const { publicKey } = generateKeyPairSync("ed25519");
  return publicKey.export({ format: "pem", type: "spki" }).toString();
}

describe("POST /internal/api-keys/verify desktop managed PoP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTouchLastUsedAt.mockResolvedValue(undefined);
    mockVerifyKeyOutcome.mockReturnValue(undefined);
  });

  it("preserves bearer compatibility for USER_CREATED keys without PoP headers", async () => {
    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user",
      userId: "user-1",
      organizationId: "org-1",
      scopes: ["write"],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
      clerkUserId: "clerk-user-1",
      organizationClerkId: "clerk-org-1",
    });

    const response = await POST(makeRequest({ desktopPopRequired: true }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        userId: "user-1",
        organizationId: "org-1",
        clerkUserId: "clerk-user-1",
        scopes: ["write"],
      },
    });
    expect(mockTouchLastUsedAt).toHaveBeenCalledWith("api-key-user");
  });

  it("accepts null-bound DESKTOP_MANAGED keys from relay callers without PoP headers", async () => {
    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-null-bound",
      userId: "user-1",
      organizationId: "org-1",
      scopes: ["write"],
      source: ApiKeySource.DESKTOP_MANAGED,
      gatewayId: "gateway-1",
      boundPublicKey: null,
      clerkUserId: "clerk-user-1",
      organizationClerkId: "clerk-org-1",
    });

    const response = await POST(makeRequest({ desktopPopRequired: true }));

    expect(response.status).toBe(200);
  });

  it("preserves non-relay verifier callers for bound DESKTOP_MANAGED keys without PoP headers", async () => {
    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-bound",
      userId: "user-1",
      organizationId: "org-1",
      scopes: ["write"],
      source: ApiKeySource.DESKTOP_MANAGED,
      gatewayId: "gateway-1",
      boundPublicKey: validPublicKeyPem(),
      clerkUserId: "clerk-user-1",
      organizationClerkId: "clerk-org-1",
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    expect(mockTouchLastUsedAt).toHaveBeenCalledWith("api-key-bound");
  });

  it("accepts bound DESKTOP_MANAGED keys from relay callers without PoP headers (monitor mode)", async () => {
    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-bound",
      userId: "user-1",
      organizationId: "org-1",
      scopes: ["write"],
      source: ApiKeySource.DESKTOP_MANAGED,
      gatewayId: "gateway-1",
      boundPublicKey: validPublicKeyPem(),
      clerkUserId: "clerk-user-1",
      organizationClerkId: "clerk-org-1",
    });

    const response = await POST(makeRequest({ desktopPopRequired: true }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        userId: "user-1",
        organizationId: "org-1",
        clerkUserId: "clerk-user-1",
        scopes: ["write"],
      },
    });
    expect(mockTouchLastUsedAt).toHaveBeenCalledWith("api-key-bound");
  });

  it("returns 503 when key verification throws on the validation path", async () => {
    mockVerifyKeyWithMetadata.mockRejectedValue(new Error("db unavailable"));

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: "Failed to verify API key",
    });
  });
});

describe("POST /internal/api-keys/verify refusal reasons", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTouchLastUsedAt.mockResolvedValue(undefined);
    mockVerifyKeyOutcome.mockReturnValue(undefined);
  });

  it("labels an unresolvable stored scope set with a machine-readable code", async () => {
    mockVerifyKeyOutcome.mockReturnValue({
      status: ApiKeyVerificationStatus.UnresolvableScopes,
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: "Unauthorized",
      code: API_KEY_SCOPES_UNRESOLVABLE_CODE,
    });
    expect(mockWaitUntil).not.toHaveBeenCalled();
  });

  it("omits the code entirely for an unknown key", async () => {
    mockVerifyKeyOutcome.mockReturnValue({
      status: ApiKeyVerificationStatus.Invalid,
    });

    const response = await POST(makeRequest());
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ success: false, error: "Unauthorized" });
    expect("code" in body).toBe(false);
  });

  it.each([
    ApiKeyVerificationStatus.UserInactive,
    ApiKeyVerificationStatus.OrganizationInactive,
  ])("answers a %s key with the unknown-key 401 body", async (status) => {
    mockVerifyKeyOutcome.mockReturnValue({ status });

    const response = await POST(makeRequest({ desktopPopRequired: true }));
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toEqual({ success: false, error: "Unauthorized" });
    expect(mockWaitUntil).not.toHaveBeenCalled();
  });
});

describe("POST /internal/api-keys/verify internal secret gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTouchLastUsedAt.mockResolvedValue(undefined);
    mockVerifyKeyOutcome.mockReturnValue(undefined);
    mockVerifyKeyWithMetadata.mockResolvedValue({
      apiKeyId: "api-key-user",
      userId: "user-1",
      organizationId: "org-1",
      scopes: ["write"],
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
      clerkUserId: "clerk-user-1",
      organizationClerkId: "clerk-org-1",
    });
  });

  it("returns 401 when the X-Internal-Secret header is absent", async () => {
    const response = await POST(makeRequest({}, { omitInternalSecret: true }));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: "Unauthorized",
    });
    expect(mockVerifyKeyWithMetadata).not.toHaveBeenCalled();
    expect(mockWaitUntil).not.toHaveBeenCalled();
  });

  it("returns 401 when the X-Internal-Secret header does not match", async () => {
    const response = await POST(
      makeRequest({}, { internalSecret: `${INTERNAL_SECRET}-wrong` })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: "Unauthorized",
    });
    expect(mockVerifyKeyWithMetadata).not.toHaveBeenCalled();
    expect(mockWaitUntil).not.toHaveBeenCalled();
  });

  it("returns 401 when INTERNAL_API_SECRET is not configured", async () => {
    const previousSecret = process.env.INTERNAL_API_SECRET;
    Reflect.deleteProperty(process.env, "INTERNAL_API_SECRET");

    try {
      vi.resetModules();
      const { POST: postWithoutConfiguredSecret } = await import(
        "@/app/internal/api-keys/verify/route"
      );

      const response = await postWithoutConfiguredSecret(makeRequest());

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        success: false,
        error: "Unauthorized",
      });
      expect(mockVerifyKeyWithMetadata).not.toHaveBeenCalled();
      expect(mockWaitUntil).not.toHaveBeenCalled();
    } finally {
      if (previousSecret === undefined) {
        Reflect.deleteProperty(process.env, "INTERNAL_API_SECRET");
      } else {
        process.env.INTERNAL_API_SECRET = previousSecret;
      }
      vi.resetModules();
    }
  });
});
