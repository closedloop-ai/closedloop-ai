import { createHash } from "node:crypto";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { DesktopManagedKeyRotationConflictError } from "../service";

const mocks = vi.hoisted(() => {
  const withDb = Object.assign(vi.fn(), {
    tx: vi.fn(),
  });
  const ApiKeySource = {
    USER_CREATED: "USER_CREATED",
    DESKTOP_MANAGED: "DESKTOP_MANAGED",
  } as const;
  const logError = vi.fn();
  const readApiKeyAuthorization = vi.fn();

  return { withDb, ApiKeySource, logError, readApiKeyAuthorization };
});

vi.mock("@repo/database", () => ({
  ApiKeySource: mocks.ApiKeySource,
  withDb: mocks.withDb,
}));

vi.mock("@repo/database/api-key-authorization", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/database/api-key-authorization")
  >()),
  readApiKeyAuthorization: mocks.readApiKeyAuthorization,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: mocks.logError,
  },
}));

import { API_KEY_SCOPES_UNRESOLVABLE_EVENT } from "@repo/api/src/utils/api-key-scope-resolution";
import { ApiKeySource, withDb } from "@repo/database";
import {
  type ApiKeyAuthorization,
  ApiKeyAuthorizationStatus,
} from "@repo/database/api-key-authorization";
import { ClerkOrgRoleFixture } from "@/__tests__/utils/auth-helpers";
import { apiKeysService } from "../service";

const mockWithDb = withDb as unknown as Mock & { tx: Mock };

const SK_LIVE_REGEX = /^sk_live_[0-9a-f]{64}$/;
const SK_LIVE_PREFIX_REGEX = /^sk_live_/;

const ORG_ID = "org-abc";
const REVOKE_KEY_ID = "0199a000-0000-7000-8000-000000000204";
const USER_ID = "user-xyz";

function makeApiKeyRecord(
  overrides: Partial<{
    id: string;
    organizationId: string;
    userId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    scopes: string[];
    expiresAt: Date | null;
    lastUsedAt: Date | null;
    createdAt: Date;
    revokedAt: Date | null;
    source: string;
    gatewayId: string | null;
    boundPublicKey: string | null;
  }> = {}
) {
  return {
    id: "key-1",
    organizationId: ORG_ID,
    userId: USER_ID,
    name: "My Key",
    keyPrefix: "sk_live_xxxx",
    keyHash: "abc123",
    scopes: ["read", "write", "delete"],
    expiresAt: null,
    lastUsedAt: null,
    createdAt: new Date("2024-01-01"),
    revokedAt: null,
    ...overrides,
  };
}

describe("apiKeysService.generate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns a plaintext key with sk_live_ prefix", async () => {
    let capturedData: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            capturedData = args.data;
            return Promise.resolve(
              makeApiKeyRecord({
                keyPrefix: String(args.data.keyPrefix),
                keyHash: String(args.data.keyHash),
                name: String(args.data.name),
              })
            );
          }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.generate(ORG_ID, USER_ID, {
      name: "My Key",
    });

    expect(result.plaintext).toMatch(SK_LIVE_REGEX);
    expect(capturedData).toBeDefined();
  });

  it("stores the SHA-256 hash of the plaintext key, not the plaintext itself", async () => {
    let storedHash: string | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            storedHash = String(args.data.keyHash);
            return Promise.resolve(makeApiKeyRecord({ keyHash: storedHash }));
          }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.generate(ORG_ID, USER_ID, {
      name: "Test",
    });
    const returnedPlaintext = result.plaintext;

    const expectedHash = createHash("sha256")
      .update(returnedPlaintext)
      .digest("hex");
    expect(storedHash).toBe(expectedHash);

    expect(storedHash).not.toBe(returnedPlaintext);
  });

  it("stores keyPrefix as static prefix without leaking random key bytes", async () => {
    let storedPrefix: string | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            storedPrefix = String(args.data.keyPrefix);
            return Promise.resolve(
              makeApiKeyRecord({ keyPrefix: storedPrefix })
            );
          }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.generate(ORG_ID, USER_ID, {
      name: "Prefix Test",
    });
    const returnedPlaintext = result.plaintext;

    expect(returnedPlaintext).toMatch(SK_LIVE_REGEX);
    expect(storedPrefix).toBe("sk_live_");
    expect(storedPrefix).toMatch(SK_LIVE_PREFIX_REGEX);
  });

  it("stores the provided expiresAt when supplied", async () => {
    const expiresAt = new Date("2099-12-31");
    let storedExpiresAt: Date | null | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            storedExpiresAt = args.data.expiresAt as Date | null;
            return Promise.resolve(makeApiKeyRecord({ expiresAt }));
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.generate(ORG_ID, USER_ID, {
      name: "Expiring Key",
      expiresAt,
    });

    expect(storedExpiresAt).toEqual(expiresAt);
  });

  it("stores null expiresAt when not supplied", async () => {
    let storedExpiresAt: Date | null | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            storedExpiresAt = args.data.expiresAt as Date | null;
            return Promise.resolve(makeApiKeyRecord({ expiresAt: null }));
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.generate(ORG_ID, USER_ID, { name: "No Expiry" });

    expect(storedExpiresAt).toBeNull();
  });

  it("stores full ['read', 'write', 'delete'] scopes when no scopes provided", async () => {
    let capturedScopes: unknown;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            capturedScopes = args.data.scopes;
            return Promise.resolve(makeApiKeyRecord());
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.generate(ORG_ID, USER_ID, { name: "Full Access" });

    expect(capturedScopes).toEqual(["read", "write", "delete"]);
  });

  it("defaults non-Desktop keys to USER_CREATED with no gateway binding", async () => {
    let capturedData: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            capturedData = args.data;
            return Promise.resolve(makeApiKeyRecord());
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.generate(ORG_ID, USER_ID, { name: "Manual Key" });

    expect(capturedData).toMatchObject({
      source: "USER_CREATED",
      gatewayId: null,
      boundPublicKey: null,
    });
  });
});

describe("apiKeysService.rotateDesktopManagedKey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("revokes the prior managed key for the same org/user/gateway before creating the replacement", async () => {
    let revokeArgs: Record<string, unknown> | undefined;
    let createArgs: Record<string, unknown> | undefined;

    mockWithDb.tx.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          updateMany: vi.fn(
            (args: {
              where: Record<string, unknown>;
              data: Record<string, unknown>;
            }) => {
              revokeArgs = args;
              return Promise.resolve({ count: 1 });
            }
          ),
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            createArgs = args;
            return Promise.resolve(
              makeApiKeyRecord({
                id: "managed-key-1",
                name: "Desktop gateway-123",
              })
            );
          }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.rotateDesktopManagedKey({
      organizationId: ORG_ID,
      userId: USER_ID,
      gatewayId: "gateway-123",
      boundPublicKey: "public-key-pem",
    });

    expect(revokeArgs).toMatchObject({
      where: {
        organizationId: ORG_ID,
        userId: USER_ID,
        source: "DESKTOP_MANAGED",
        gatewayId: "gateway-123",
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });

    expect(createArgs).toMatchObject({
      data: {
        organizationId: ORG_ID,
        userId: USER_ID,
        name: "Desktop gateway-123",
        scopes: ["read", "write", "delete"],
        keyPrefix: "sk_live_",
        source: "DESKTOP_MANAGED",
        gatewayId: "gateway-123",
        boundPublicKey: "public-key-pem",
      },
    });

    expect(result.id).toBe("managed-key-1");
    expect(result.plaintext).toMatch(SK_LIVE_REGEX);
  });

  it("stores null boundPublicKey and DESKTOP_MANAGED source for legacy Desktop claims", async () => {
    let createData: Record<string, unknown> | undefined;

    mockWithDb.tx.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          create: vi.fn((args: { data: Record<string, unknown> }) => {
            createData = args.data;
            return Promise.resolve(makeApiKeyRecord());
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.rotateDesktopManagedKey({
      organizationId: ORG_ID,
      userId: USER_ID,
      gatewayId: "gateway-legacy",
    });

    expect(createData).toMatchObject({
      source: "DESKTOP_MANAGED",
      gatewayId: "gateway-legacy",
      boundPublicKey: null,
    });
  });

  it("maps Prisma unique violations to a rotation conflict error", async () => {
    mockWithDb.tx.mockRejectedValue(
      Object.assign(new Error("Unique violation"), { code: "P2002" })
    );

    await expect(
      apiKeysService.rotateDesktopManagedKey({
        organizationId: ORG_ID,
        userId: USER_ID,
        gatewayId: "gateway-123",
        boundPublicKey: "public-key-pem",
      })
    ).rejects.toBeInstanceOf(DesktopManagedKeyRotationConflictError);
  });
});

describe("apiKeysService.list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters by organizationId only when the caller holds a privileged role", async () => {
    let capturedWhere: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          findMany: vi.fn((args: { where: Record<string, unknown> }) => {
            capturedWhere = args.where;
            return Promise.resolve([makeApiKeyRecord()]);
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.list(ORG_ID, USER_ID, ClerkOrgRoleFixture.Admin);

    expect(capturedWhere).toEqual({ organizationId: ORG_ID });
    expect(capturedWhere).not.toHaveProperty("userId");
  });

  it("filters by both organizationId and userId for non-admin users", async () => {
    let capturedWhere: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          findMany: vi.fn((args: { where: Record<string, unknown> }) => {
            capturedWhere = args.where;
            return Promise.resolve([makeApiKeyRecord()]);
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.list(ORG_ID, USER_ID, ClerkOrgRoleFixture.Member);

    expect(capturedWhere).toEqual({ organizationId: ORG_ID, userId: USER_ID });
  });

  it("filters by both organizationId and userId when orgRole is undefined", async () => {
    let capturedWhere: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          findMany: vi.fn((args: { where: Record<string, unknown> }) => {
            capturedWhere = args.where;
            return Promise.resolve([]);
          }),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.list(ORG_ID, USER_ID);

    expect(capturedWhere).toEqual({ organizationId: ORG_ID, userId: USER_ID });
  });

  it("returns mapped ApiKey objects without keyHash field", async () => {
    const record = makeApiKeyRecord({ keyHash: "should-not-appear" });

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          findMany: vi.fn().mockResolvedValue([record]),
        },
      };
      return callback(mockDb);
    });

    const results = await apiKeysService.list(
      ORG_ID,
      USER_ID,
      ClerkOrgRoleFixture.Admin
    );

    expect(results).toHaveLength(1);
    expect(results[0]).not.toHaveProperty("keyHash");
    expect(results[0].id).toBe(record.id);
    expect(results[0].organizationId).toBe(record.organizationId);
  });
});

describe("apiKeysService.revoke", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls updateMany with id, organizationId, and revokedAt: null guard", async () => {
    let capturedArgs: Record<string, unknown> | undefined;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          updateMany: vi.fn(
            (args: {
              where: Record<string, unknown>;
              data: Record<string, unknown>;
            }) => {
              capturedArgs = args;
              return Promise.resolve({ count: 1 });
            }
          ),
        },
      };
      return callback(mockDb);
    });

    await apiKeysService.revoke(REVOKE_KEY_ID, ORG_ID, USER_ID);

    expect(capturedArgs?.where).toEqual({
      id: REVOKE_KEY_ID,
      organizationId: ORG_ID,
      userId: USER_ID,
      revokedAt: null,
    });
  });

  it("returns true when a key was updated (count > 0)", async () => {
    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.revoke(REVOKE_KEY_ID, ORG_ID, USER_ID);

    expect(result).toBe(true);
  });

  it("returns false when no key was found or already revoked (count === 0)", async () => {
    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) => {
      const mockDb = {
        apiKey: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      return callback(mockDb);
    });

    const result = await apiKeysService.revoke(
      "nonexistent-key",
      ORG_ID,
      USER_ID
    );

    expect(result).toBe(false);
  });
});

describe("apiKeysService.verifyKey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function mockLookup(
    outcome: ApiKeyAuthorization,
    updateMany = vi.fn(async () => ({ count: 1 }))
  ) {
    mocks.readApiKeyAuthorization.mockResolvedValueOnce(outcome);
    mockWithDb
      .mockImplementationOnce((callback: (db: unknown) => unknown) =>
        callback({})
      )
      .mockImplementationOnce((callback: (db: unknown) => unknown) =>
        callback({ apiKey: { updateMany } })
      );
    return updateMany;
  }

  function authorizedAs(
    record: ReturnType<typeof makeApiKeyRecord>,
    key: Partial<{
      source: ApiKeySource;
      gatewayId: string | null;
      boundPublicKey: string | null;
    }> = {}
  ): ApiKeyAuthorization {
    return {
      status: ApiKeyAuthorizationStatus.Authorized,
      key: {
        id: record.id,
        userId: record.userId,
        organizationId: record.organizationId,
        scopes: record.scopes,
        source: key.source ?? ApiKeySource.USER_CREATED,
        gatewayId: key.gatewayId ?? null,
        boundPublicKey: key.boundPublicKey ?? null,
        clerkUserId: "clerk-user",
        organizationClerkId: "clerk-org",
      },
    };
  }

  it("returns null when the shared authorization finds no usable key", async () => {
    mockLookup({ status: ApiKeyAuthorizationStatus.KeyUnusable });

    const result = await apiKeysService.verifyKey("sk_live_invalid");

    expect(result).toBeNull();
  });

  it("looks up the key by its SHA-256 hash, not the plaintext", async () => {
    const plaintext = "sk_live_testkey1234";
    const expectedHash = createHash("sha256").update(plaintext).digest("hex");
    mockLookup(authorizedAs(makeApiKeyRecord({ keyHash: expectedHash })));

    await apiKeysService.verifyKey(plaintext);

    expect(mocks.readApiKeyAuthorization).toHaveBeenCalledWith(
      {},
      expectedHash,
      expect.any(Date)
    );
  });

  it("returns userId and organizationId for a valid key", async () => {
    const record = makeApiKeyRecord({
      userId: "user-verified",
      organizationId: "org-verified",
      scopes: ["read", "write"],
    });
    mockLookup(authorizedAs(record));

    const result = await apiKeysService.verifyKey("sk_live_validkey9999");

    expect(result).toEqual({
      userId: "user-verified",
      organizationId: "org-verified",
      scopes: ["read", "write"],
    });
  });

  it.each([
    ApiKeyAuthorizationStatus.UserInactive,
    ApiKeyAuthorizationStatus.OrganizationInactive,
  ])("refuses a %s key without touching it", async (status) => {
    const updateMany = mockLookup({
      status,
      apiKeyId: "key-1",
      userId: USER_ID,
      organizationId: ORG_ID,
    });

    await expect(
      apiKeysService.verifyKeyOutcome("sk_live_departed")
    ).resolves.toEqual({ status });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each<[string, string[] | null, string]>([
    ["an empty scope array (the DB column default)", [], "empty"],
    ["a null scopes column", null, "absent"],
    [
      "scopes this server does not recognize",
      ["superuser", "org:admin"],
      "all_unrecognized",
    ],
  ])("refuses a key with %s", async (_label, scopes, expectedReason) => {
    const record = makeApiKeyRecord({
      scopes: scopes as string[],
    });
    const updateMany = mockLookup(authorizedAs(record));

    const result = await apiKeysService.verifyKey("sk_live_unresolvablescopes");

    expect(result).toBeNull();
    expect(mockWithDb).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith(
      API_KEY_SCOPES_UNRESOLVABLE_EVENT,
      expect.objectContaining({
        surface: "api_key_verification",
        reason: expectedReason,
        apiKeyId: record.id,
      })
    );
  });

  it("accepts DESKTOP_MANAGED keys without extra PoP checks in Phase A", async () => {
    const record = makeApiKeyRecord();
    mockLookup(
      authorizedAs(record, {
        source: ApiKeySource.DESKTOP_MANAGED,
        gatewayId: "gateway-123",
        boundPublicKey: "public-key-pem",
      })
    );

    const result = await apiKeysService.verifyKey("sk_live_desktopmanagedkey");

    expect(result).toEqual({
      userId: record.userId,
      organizationId: record.organizationId,
      scopes: ["read", "write", "delete"],
    });
  });

  it.each([
    [
      "the last instant of a quarter-hour",
      "2026-10-28T20:14:59.999Z",
      "2026-10-28T20:00:00.000Z",
    ],
    [
      "the first instant of the next one",
      "2026-10-28T20:15:00.000Z",
      "2026-10-28T20:15:00.000Z",
    ],
  ])(
    "at %s, writes lastUsedAt only where the stored value predates that quarter-hour",
    async (_label, now, windowStart) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(now));
      const record = makeApiKeyRecord();
      const updateMany = mockLookup(
        authorizedAs(record),
        vi.fn().mockResolvedValue({ count: 1 })
      );

      await apiKeysService.verifyKey("sk_live_keywithlastused");

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith({
        where: {
          id: record.id,
          OR: [
            { lastUsedAt: null },
            { lastUsedAt: { lt: new Date(windowStart) } },
          ],
        },
        data: { lastUsedAt: new Date(now) },
      });
    }
  );

  it("touchLastUsedAt applies the same quarter-hour predicate", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-28T20:06:04.000Z"));
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    mockWithDb.mockImplementationOnce((callback: (db: unknown) => unknown) =>
      callback({ apiKey: { updateMany } })
    );

    await apiKeysService.touchLastUsedAt("key-1");

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: "key-1",
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date("2026-10-28T20:00:00.000Z") } },
        ],
      },
      data: { lastUsedAt: new Date("2026-10-28T20:06:04.000Z") },
    });
  });

  it("returns stored scopes unchanged when record has ['read'] scopes", async () => {
    mockLookup(authorizedAs(makeApiKeyRecord({ scopes: ["read"] })));

    const result = await apiKeysService.verifyKey("sk_live_readscopeonly");

    expect(result).toMatchObject({ scopes: ["read"] });
  });
});
