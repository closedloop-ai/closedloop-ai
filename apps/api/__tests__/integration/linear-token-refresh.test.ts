import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { getTeams, refreshAccessToken } from "@repo/linear";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import { linearService } from "@/app/integrations/linear/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

vi.mock("@repo/linear", async () => {
  const actual = await vi.importActual("@repo/linear");
  return {
    ...actual,
    refreshAccessToken: vi.fn(),
    getTeams: vi.fn(),
  };
});

vi.mock("@/lib/integration-encryption", () => ({
  encryptIntegrationToken: vi.fn().mockResolvedValue("mock-encrypted-token"),
  decryptIntegrationToken: vi
    .fn()
    .mockImplementation((token: string) => Promise.resolve(token)),
  resolveEncryptedIntegrationToken: vi
    .fn()
    .mockImplementation((encrypted: string | null) =>
      Promise.resolve(encrypted)
    ),
  encryptTokenPair: vi.fn().mockResolvedValue({
    encryptedAccessToken: "mock-encrypted-access",
    encryptedRefreshToken: "mock-encrypted-refresh",
  }),
  buildIntegrationTokenColumns: vi
    .fn()
    .mockImplementation(
      (_accessToken: string, refreshToken: string | null | undefined) =>
        Promise.resolve({
          accessTokenEncrypted: "mock-encrypted-access",
          ...(refreshToken
            ? { refreshTokenEncrypted: "mock-encrypted-refresh" }
            : {}),
        })
    ),
}));

const mockRefreshAccessToken = refreshAccessToken as Mock;
const mockGetTeams = getTeams as Mock;
const PINNED_NOW_MS = Date.parse("2026-07-01T00:00:00.000Z");

describe.skipIf(!hasDatabase)("Linear Token Refresh Integration", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns valid token when not expired", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      const accessToken = "valid_access_token";

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: accessToken,
            refreshTokenEncrypted: "refresh_token",
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: new Date(Date.now() + 3_600_000),
          },
        })
      );

      const result = await linearService.getIntegrationStatus(orgId);

      expect(result.success).toBe(true);
      expect(result.connected).toBe(true);

      expect(mockRefreshAccessToken).not.toHaveBeenCalled();

      const integration = await withDb((db) =>
        db.linearIntegration.findUnique({
          where: { organizationId: orgId },
        })
      );

      expect(integration?.accessTokenEncrypted).toBe(accessToken);
    });
  });

  it("refreshes expired token and stores new tokens", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      const oldAccessToken = "expired_access_token";
      const oldRefreshToken = "valid_refresh_token";

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: oldAccessToken,
            refreshTokenEncrypted: oldRefreshToken,
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: new Date(Date.now() - 3_600_000),
          },
        })
      );

      mockRefreshAccessToken.mockResolvedValue({
        accessToken: "new_access_token",
        refreshToken: "new_refresh_token",
        expiresIn: 7200,
        tokenType: "Bearer",
        scope: ["read", "write", "issues:create"],
      });

      const nowSpy = vi.spyOn(Date, "now").mockReturnValue(PINNED_NOW_MS);
      let result: Awaited<
        ReturnType<typeof linearService.getIntegrationStatus>
      >;
      try {
        result = await linearService.getIntegrationStatus(orgId);
      } finally {
        nowSpy.mockRestore();
      }

      expect(result.success).toBe(true);
      expect(result.connected).toBe(true);

      expect(mockRefreshAccessToken).toHaveBeenCalledWith(oldRefreshToken);

      const integration = await withDb((db) =>
        db.linearIntegration.findUnique({
          where: { organizationId: orgId },
        })
      );

      expect(integration?.accessTokenEncrypted).toBe("mock-encrypted-access");
      expect(integration?.refreshTokenEncrypted).toBe("mock-encrypted-refresh");

      expect(integration?.tokenExpiresAt?.getTime()).toBe(
        PINNED_NOW_MS + 7200 * 1000
      );
    });
  });

  it("returns error when refresh fails", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: "expired_access_token",
            refreshTokenEncrypted: "invalid_refresh_token",
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: new Date(Date.now() - 3_600_000),
          },
        })
      );

      mockRefreshAccessToken.mockRejectedValue(
        new Error("Token refresh failed: 401")
      );

      const result = await linearService.getIntegrationStatus(orgId);

      expect(result.success).toBe(true);
      expect(result.connected).toBe(false);

      expect(mockRefreshAccessToken).toHaveBeenCalled();
    });
  });

  it("handles missing refresh token gracefully", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: "expired_access_token",
            refreshTokenEncrypted: null,
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: new Date(Date.now() - 3_600_000),
          },
        })
      );

      mockGetTeams.mockResolvedValue([
        { id: "team_1", name: "Team", key: "TM" },
      ]);

      const result = await linearService.getIntegrationStatus(orgId);

      expect(result.success).toBe(true);
      expect(result.connected).toBe(false);

      expect(mockRefreshAccessToken).not.toHaveBeenCalled();

      expect(mockGetTeams).not.toHaveBeenCalled();
    });
  });

  it("handles null tokenExpiresAt as not expired", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      const accessToken = "access_token";

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: accessToken,
            refreshTokenEncrypted: "refresh_token",
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: null,
          },
        })
      );

      const result = await linearService.getIntegrationStatus(orgId);

      expect(result.success).toBe(true);
      expect(result.connected).toBe(true);

      expect(mockRefreshAccessToken).not.toHaveBeenCalled();

      const integration = await withDb((db) =>
        db.linearIntegration.findUnique({
          where: { organizationId: orgId },
        })
      );

      expect(integration?.accessTokenEncrypted).toBe(accessToken);
    });
  });

  it("updates tokenExpiresAt correctly after refresh", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();

      await withDb((db) =>
        db.linearIntegration.create({
          data: {
            organizationId: orgId,
            accessTokenEncrypted: "expired_token",
            refreshTokenEncrypted: "refresh_token",
            linearOrgId: "org_123",
            linearOrgName: "Test Org",
            defaultTeamId: "team_1",
            tokenExpiresAt: new Date(Date.now() - 1000),
          },
        })
      );

      mockRefreshAccessToken.mockResolvedValue({
        accessToken: "new_token",
        refreshToken: "new_refresh",
        expiresIn: 7200,
        tokenType: "Bearer",
        scope: ["read"],
      });

      const nowSpy = vi.spyOn(Date, "now").mockReturnValue(PINNED_NOW_MS);
      try {
        await linearService.getIntegrationStatus(orgId);
      } finally {
        nowSpy.mockRestore();
      }

      const integration = await withDb((db) =>
        db.linearIntegration.findUnique({
          where: { organizationId: orgId },
        })
      );

      expect(integration).toBeDefined();
      expect(integration?.tokenExpiresAt).not.toBeNull();
      expect(integration?.tokenExpiresAt).toBeDefined();

      if (!integration?.tokenExpiresAt) {
        throw new Error("Token expiry not found");
      }

      expect(integration.tokenExpiresAt.getTime()).toBe(
        PINNED_NOW_MS + 7200 * 1000
      );
    });
  });
});
