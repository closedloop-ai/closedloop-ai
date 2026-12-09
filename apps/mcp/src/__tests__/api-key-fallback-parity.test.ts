import { createHash } from "node:crypto";
import {
  type ApiKeyAuthorization,
  ApiKeyAuthorizationStatus,
} from "@repo/database/api-key-authorization";
import { ApiKeySource } from "@repo/database/generated/enums";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VerifiedApiKeyContext } from "../api-key-contract.js";

type ApiKeyUpdateManyArgs = {
  where: {
    id: string;
    OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: Date } }];
  };
  data: { lastUsedAt: Date };
};

const updateCalls: ApiKeyUpdateManyArgs[] = [];

const { readApiKeyAuthorizationMock, logErrorMock } = vi.hoisted(() => ({
  readApiKeyAuthorizationMock: vi.fn(),
  logErrorMock: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: logErrorMock,
  },
}));

vi.mock("@repo/database/api-key-authorization", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/database/api-key-authorization")
  >()),
  readApiKeyAuthorization: readApiKeyAuthorizationMock,
}));

vi.mock("@repo/database", () => {
  const withDb = Object.assign(
    async <T>(
      fn: (db: { apiKey: Record<string, unknown> }) => Promise<T> | T
    ) =>
      fn({
        apiKey: {
          updateMany: (
            args: ApiKeyUpdateManyArgs
          ): Promise<{ count: number }> => {
            updateCalls.push(args);
            return Promise.resolve({ count: 1 });
          },
        },
      }),
    {
      tx: async <T>(
        fn: (db: { apiKey: Record<string, unknown> }) => Promise<T>
      ): Promise<T> => fn({ apiKey: {} }),
    }
  );

  return { withDb };
});

function authorized(scopes: string[]): ApiKeyAuthorization {
  return {
    status: ApiKeyAuthorizationStatus.Authorized,
    key: {
      id: "key_1",
      userId: "user_verified",
      organizationId: "org_verified",
      scopes,
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
      clerkUserId: "clerk_user_verified",
      organizationClerkId: "clerk_org_verified",
    },
  };
}

function resetMockState(): void {
  updateCalls.length = 0;
  logErrorMock.mockReset();
  readApiKeyAuthorizationMock.mockReset();
}

async function loadVerifiers(): Promise<{
  verifyFallbackLocally: (
    plaintextKey: string
  ) => Promise<VerifiedApiKeyContext | null>;
  verifyViaApiService: (
    plaintextKey: string
  ) => Promise<VerifiedApiKeyContext | null>;
}> {
  process.env.INTERNAL_API_SECRET = "test-internal-secret";
  vi.resetModules();

  const [mcpModule, apiModule] = await Promise.all([
    import("../index.js"),
    import("../../../api/app/api-keys/service"),
  ]);

  return {
    verifyFallbackLocally: mcpModule.__testables.verifyApiKeyLocally as (
      plaintextKey: string
    ) => Promise<VerifiedApiKeyContext | null>,
    verifyViaApiService: apiModule.apiKeysService.verifyKey,
  };
}

describe("API key fallback parity", { concurrent: false }, () => {
  beforeEach(() => {
    resetMockState();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T20:07:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the same verified context for an authorized key", async () => {
    readApiKeyAuthorizationMock.mockResolvedValue(
      authorized(["read", "write", "unknown", "read"])
    );

    const { verifyFallbackLocally, verifyViaApiService } =
      await loadVerifiers();

    await expect(verifyViaApiService("sk_live_valid")).resolves.toEqual({
      userId: "user_verified",
      organizationId: "org_verified",
      scopes: ["read", "write"],
    });
    await expect(verifyFallbackLocally("sk_live_valid")).resolves.toEqual({
      userId: "user_verified",
      organizationId: "org_verified",
      scopes: ["read", "write"],
    });
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0]?.where.id).toBe("key_1");
    expect(updateCalls[1]).toEqual(updateCalls[0]);
  });

  it.each([
    ApiKeyAuthorizationStatus.KeyUnusable,
    ApiKeyAuthorizationStatus.UserInactive,
    ApiKeyAuthorizationStatus.OrganizationInactive,
  ])("refuses a %s key in both paths without touching it", async (status) => {
    readApiKeyAuthorizationMock.mockResolvedValue(
      status === ApiKeyAuthorizationStatus.KeyUnusable
        ? { status }
        : {
            status,
            apiKeyId: "key_1",
            userId: "user_verified",
            organizationId: "org_verified",
          }
    );

    const { verifyFallbackLocally, verifyViaApiService } =
      await loadVerifiers();

    await expect(verifyViaApiService("sk_live_refused")).resolves.toBeNull();
    await expect(verifyFallbackLocally("sk_live_refused")).resolves.toBeNull();
    expect(updateCalls).toHaveLength(0);
  });

  it("hands the shared authorization the same hash and clock in both paths", async () => {
    readApiKeyAuthorizationMock.mockResolvedValue(
      authorized(["read", "write"])
    );

    const { verifyFallbackLocally, verifyViaApiService } =
      await loadVerifiers();

    await verifyViaApiService("sk_live_guarded");
    await verifyFallbackLocally("sk_live_guarded");

    expect(readApiKeyAuthorizationMock).toHaveBeenCalledTimes(2);
    const [apiCall, mcpCall] = readApiKeyAuthorizationMock.mock.calls;
    expect(apiCall?.[1]).toBe(
      createHash("sha256").update("sk_live_guarded", "utf8").digest("hex")
    );
    expect(mcpCall?.slice(1)).toEqual(apiCall?.slice(1));
  });
});
