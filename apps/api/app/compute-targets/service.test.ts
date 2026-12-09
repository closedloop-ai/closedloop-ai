import { beforeEach, describe, expect, it, vi } from "vitest";
import { installDb as installDbOn } from "@/__tests__/support/compute-targets/service.test-fixtures";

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

import {
  computeTargetsService,
  isComputeTargetGatewayConflictResult,
} from "./service";

const now = new Date("2026-04-28T17:00:00.000Z");

function buildTarget(overrides: Record<string, unknown> = {}) {
  return {
    id: "target-1",
    organizationId: "org-1",
    userId: "user-1",
    machineName: "machine-1",
    platform: "darwin",
    capabilities: { desktopSecurityUpgradeProtocolVersion: 1 },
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
  installDbOn(mocks.withDb, db);
}

describe("computeTargetsService target projection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("projects only agentSessionSync as a listed target's server capability", async () => {
    const apiKeyFindMany = vi.fn();
    installDb({
      computeTarget: {
        findMany: vi.fn().mockResolvedValue([
          buildTarget({
            id: "target-enforcing",
            gatewayId: "gateway-enforcing",
            capabilities: STORED_ENFORCEMENT_CAPABILITIES,
          }),
          buildTarget({ id: "target-a", gatewayId: "gateway-a" }),
          buildTarget({ id: "target-b", gatewayId: null }),
        ]),
      },
      apiKey: { findMany: apiKeyFindMany },
    });

    const result = await computeTargetsService.listAvailableForOrg(
      "org-1",
      "user-1"
    );

    expect(result.map((target) => target.serverCapabilities)).toEqual([
      { agentSessionSync: true },
      { agentSessionSync: true },
      { agentSessionSync: true },
    ]);
    expect(apiKeyFindMany).not.toHaveBeenCalled();
  });
});

describe("computeTargetsService gateway reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates the owned target with the same gateway even when the machine name changed", async () => {
    const update = vi.fn().mockResolvedValue(
      buildTarget({
        id: "target-existing",
        machineName: "renamed-machine",
        gatewayId: "gateway-1",
      })
    );
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(buildTarget({ id: "target-existing" }));
    installDb({
      computeTarget: {
        findFirst,
        update,
      },
    });

    await computeTargetsService.register("org-1", "user-1", {
      machineName: "renamed-machine",
      platform: "darwin",
      gatewayId: "gateway-1",
      capabilities: {},
      supportedOperations: ["git_action"],
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "target-existing" },
        data: expect.objectContaining({
          machineName: "renamed-machine",
          isOnline: true,
        }),
      })
    );
  });

  it("attaches a new gateway to an existing owned machine-name target", async () => {
    const update = vi.fn().mockResolvedValue(
      buildTarget({
        id: "machine-target",
        gatewayId: "gateway-1",
      })
    );
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        buildTarget({ id: "machine-target", gatewayId: null })
      );
    installDb({
      computeTarget: {
        findFirst,
        update,
      },
    });

    await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      gatewayId: "gateway-1",
      capabilities: {},
      supportedOperations: ["git_action"],
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "machine-target" },
        data: expect.objectContaining({
          gatewayId: "gateway-1",
          isOnline: true,
        }),
      })
    );
  });

  it("rejects a gateway already bound to another owner before mutating", async () => {
    const writes = { update: vi.fn(), create: vi.fn() };
    installDb({
      computeTarget: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: "conflict" }),
        ...writes,
      },
    });

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      gatewayId: "gateway-1",
      capabilities: {},
      supportedOperations: ["git_action"],
    });

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
    expect(writes.update).not.toHaveBeenCalled();
    expect(writes.create).not.toHaveBeenCalled();
  });

  it("maps a gateway DB unique-constraint violation during register to a gateway conflict result", async () => {
    const gatewayP2002 = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { target: "compute_targets_gateway_id_unique_idx" },
    });
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(gatewayP2002),
      },
    });

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      gatewayId: "019dd545-b11d-444d-9956-0310752e2481",
      capabilities: {},
      supportedOperations: [],
    });

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
  });

  it("maps a gateway DB unique-constraint violation during register reported by field array", async () => {
    const gatewayP2002 = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { target: ["gatewayId"] },
    });
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(gatewayP2002),
      },
    });

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      gatewayId: "019dd545-b11d-444d-9956-0310752e2481",
      capabilities: {},
      supportedOperations: [],
    });

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
  });

  it("maps a gateway DB unique-constraint violation during register reported by column array", async () => {
    const gatewayP2002 = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: { target: ["gateway_id"] },
    });
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(gatewayP2002),
      },
    });

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      gatewayId: "019dd545-b11d-444d-9956-0310752e2481",
      capabilities: {},
      supportedOperations: [],
    });

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
  });

  it("re-throws non-gateway errors from register unchanged", async () => {
    const dbError = new Error("connection refused");
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(dbError),
      },
    });

    await expect(
      computeTargetsService.register("org-1", "user-1", {
        machineName: "machine-1",
        platform: "darwin",
        gatewayId: "019dd545-b11d-444d-9956-0310752e2481",
        capabilities: {},
        supportedOperations: [],
      })
    ).rejects.toThrow("connection refused");
  });
});

describe("computeTargetsService cloud-sentinel exclusion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("listByOwner filters out the cloud sentinel (isCloudSentinel: false)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildTarget()]);
    installDb({
      computeTarget: { findMany },
      apiKey: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await computeTargetsService.listByOwner("org-1", "user-1");

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          userId: "user-1",
          isCloudSentinel: false,
        }),
      })
    );
  });

  it("listAvailableForOrg filters out the cloud sentinel (isCloudSentinel: false)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildTarget()]);
    installDb({
      computeTarget: { findMany },
      apiKey: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await computeTargetsService.listAvailableForOrg("org-1", "user-1");

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          isCloudSentinel: false,
        }),
      })
    );
  });

  it("hasAnyForOwner filters out the cloud sentinel (isCloudSentinel: false)", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    installDb({ computeTarget: { findFirst } });

    await computeTargetsService.hasAnyForOwner("org-1", "user-1");

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          userId: "user-1",
          isCloudSentinel: false,
        }),
      })
    );
  });

  it("hasAnyForOrg queries the whole org (no userId filter) and excludes the sentinel", async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: "target-1" });
    installDb({ computeTarget: { findFirst } });

    const result = await computeTargetsService.hasAnyForOrg("org-1");

    expect(result).toBe(true);
    const where = findFirst.mock.calls[0]?.[0]?.where;
    expect(where).toMatchObject({
      organizationId: "org-1",
      isCloudSentinel: false,
    });
    expect(where).not.toHaveProperty("userId");
    expect(where).not.toHaveProperty("OR");
  });

  it("hasAnyForOrg returns false when the org has no real targets", async () => {
    installDb({
      computeTarget: { findFirst: vi.fn().mockResolvedValue(null) },
    });

    await expect(computeTargetsService.hasAnyForOrg("org-1")).resolves.toBe(
      false
    );
  });
});

const STORED_ENFORCEMENT_CAPABILITIES = {
  commandSigning: true,
  commandSigningRequired: true,
};
