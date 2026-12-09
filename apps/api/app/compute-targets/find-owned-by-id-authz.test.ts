import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  deleteTranscriptObjects: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  ApiKeySource: {
    DESKTOP_MANAGED: "DESKTOP_MANAGED",
    USER_CREATED: "USER_CREATED",
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: mocks.deleteTranscriptObjects,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { computeTargetsService } from "./service";

const now = new Date("2026-07-29T00:00:00.000Z");

function buildRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "target-1",
    organizationId: "org-1",
    userId: "user-1",
    machineName: "machine-1",
    platform: "darwin",
    capabilities: {},
    supportedOperations: ["git_action"],
    lastSeenAt: now,
    isOnline: true,
    isSharedWithOrg: false,
    gatewayId: "gateway-1",
    createdAt: now,
    updatedAt: now,
    user: null,
    ...overrides,
  };
}

function installDb(db: unknown) {
  mocks.withDb.mockImplementation((cb: (client: unknown) => unknown) => cb(db));
  mocks.withDb.tx.mockImplementation((cb: (client: unknown) => unknown) =>
    cb(db)
  );
}

describe("computeTargetsService.findOwnedById authz predicate", () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) {
      if (typeof m === "function") {
        m.mockReset();
      }
    }
  });

  it("scopes the lookup by id AND organizationId AND userId", async () => {
    const findFirst = vi.fn().mockResolvedValue(buildRow());
    installDb({ computeTarget: { findFirst } });

    await computeTargetsService.findOwnedById("target-1", "org-1", "user-1");

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "target-1", organizationId: "org-1", userId: "user-1" },
      })
    );
  });

  it("returns null (never a foreign node) when the owner-scoped row is absent", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    installDb({ computeTarget: { findFirst } });

    const result = await computeTargetsService.findOwnedById(
      "target-1",
      "org-OTHER",
      "user-2"
    );

    expect(result).toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "target-1",
          organizationId: "org-OTHER",
          userId: "user-2",
        },
      })
    );
  });
});

describe("computeTargetsService.findOwnedDeviceById (ISS-14316)", () => {
  beforeEach(() => {
    mocks.withDb.mockReset();
  });

  function installRows(rows: ReturnType<typeof buildRow>[]) {
    const findFirst = vi.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(
        rows.find((row) =>
          Object.entries(where).every(
            ([key, value]) => (row as Record<string, unknown>)[key] === value
          )
        ) ?? null
      )
    );
    installDb({ computeTarget: { findFirst } });
    return findFirst;
  }

  it("does not resolve the caller's own cloud sentinel target", async () => {
    installRows([buildRow({ id: "sentinel-1", isCloudSentinel: true })]);

    await expect(
      computeTargetsService.findOwnedDeviceById("sentinel-1", "org-1", "user-1")
    ).resolves.toBeNull();
    await expect(
      computeTargetsService.findOwnedById("sentinel-1", "org-1", "user-1")
    ).resolves.toMatchObject({ id: "sentinel-1" });
  });

  it("resolves the caller's own device target, still scoped by org and user", async () => {
    installRows([buildRow({ isCloudSentinel: false })]);

    await expect(
      computeTargetsService.findOwnedDeviceById("target-1", "org-1", "user-1")
    ).resolves.toMatchObject({ id: "target-1" });
    await expect(
      computeTargetsService.findOwnedDeviceById(
        "target-1",
        "org-OTHER",
        "user-1"
      )
    ).resolves.toBeNull();
    await expect(
      computeTargetsService.findOwnedDeviceById("target-1", "org-1", "user-2")
    ).resolves.toBeNull();
  });
});
