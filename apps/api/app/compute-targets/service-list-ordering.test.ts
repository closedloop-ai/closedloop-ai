import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHostileOrderedFindMany } from "@/__tests__/utils/hostile-order-planner.test-helpers";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  deleteTranscriptObjects: vi.fn(),
  logError: vi.fn(),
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
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn() },
}));

const { computeTargetsService } = await import("./service");

const TIED_AT = new Date("2026-09-01T00:00:00.000Z");

function installDb(db: unknown): void {
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
}

function installTiedTargets(): void {
  const targets = ["target-d", "target-b", "target-a", "target-c"].map(
    targetRow
  );
  installDb({
    computeTarget: { findMany: createHostileOrderedFindMany(targets) },
    apiKey: { findMany: vi.fn().mockResolvedValue([]) },
  });
}

describe("computeTargetsService list ordering is total (ISS-9780)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("serves listByOwner in the same order twice when every row is tied", async () => {
    installTiedTargets();

    const first = await computeTargetsService.listByOwner("org-1", "user-1");
    const second = await computeTargetsService.listByOwner("org-1", "user-1");

    expect(first.map((target) => target.id)).toEqual(
      second.map((target) => target.id)
    );
    expect(first).toHaveLength(4);
    expect(new Set(first.map((target) => target.isOnline)).size).toBe(1);
  });

  it("serves listAvailableForOrg in the same order twice when every row is tied", async () => {
    installTiedTargets();

    const first = await computeTargetsService.listAvailableForOrg(
      "org-1",
      "user-1"
    );
    const second = await computeTargetsService.listAvailableForOrg(
      "org-1",
      "user-1"
    );

    expect(first.map((target) => target.id)).toEqual(
      second.map((target) => target.id)
    );
    expect(first).toHaveLength(4);
  });
});

describe("computeTargetsService list read scope (ISS-12617)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("listAvailableForOrg reads only the caller's own targets", async () => {
    const findMany = vi.fn().mockResolvedValue([targetRow("target-1")]);
    installDb({
      computeTarget: { findMany },
      apiKey: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const result = await computeTargetsService.listAvailableForOrg(
      "org-1",
      "user-1"
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          isCloudSentinel: false,
          userId: "user-1",
        },
      })
    );
    expect(result[0]?.isSharedWithOrg).toBe(false);
  });
});

function targetRow(id: string) {
  return {
    id,
    organizationId: "org-1",
    userId: "user-1",
    machineName: `machine-${id}`,
    platform: "darwin",
    capabilities: {},
    supportedOperations: [],
    lastSeenAt: TIED_AT,
    isOnline: true,
    isSharedWithOrg: false,
    gatewayId: `gateway-${id}`,
    createdAt: TIED_AT,
    updatedAt: TIED_AT,
    user: null,
  };
}
