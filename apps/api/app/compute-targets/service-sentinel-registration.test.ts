import type { RegisterComputeTargetInput } from "@repo/api/src/types/compute-target";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDelegate } from "@/__tests__/support/prisma-write-semantics.test-fixtures";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@repo/database")),
  withDb: mocks.withDb,
}));

import {
  computeTargetsService,
  isComputeTargetGatewayConflictResult,
} from "./service";

describe("ISS-14363: Desktop registration never claims a cloud sentinel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([undefined, null, "gateway-1"])(
    "registers a separate target and keeps its name with gateway %s",
    async (gatewayId) => {
      const sentinel = target({
        id: "cloud-target",
        machineName: "__cloud_sentinel__",
        isCloudSentinel: true,
      });
      const db = installTargets([sentinel]);
      const payload: RegisterComputeTargetInput = {
        machineName: sentinel.machineName,
        platform: "darwin",
        capabilities: {},
        supportedOperations: [],
        ...(gatewayId === undefined ? {} : { gatewayId }),
      };

      const first = await computeTargetsService.register(
        "org-1",
        "user-1",
        payload
      );
      const second = await computeTargetsService.register(
        "org-1",
        "user-1",
        payload
      );

      expect(first).toMatchObject({
        ok: true,
        value: { id: "device-target", machineName: "__cloud_sentinel__" },
      });
      expect(second).toMatchObject({
        ok: true,
        value: { id: "device-target" },
      });
      expect(db.computeTarget.rows).toHaveLength(2);
      expect(sentinel).toMatchObject({
        id: "cloud-target",
        isCloudSentinel: true,
        platform: "cloud",
        isOnline: false,
        gatewayId: null,
      });
      expect(sentinel.machineName).not.toBe(payload.machineName);
    }
  );

  it("releases an owned sentinel gateway left by an earlier registration", async () => {
    const sentinel = target({
      id: "cloud-target",
      machineName: "__cloud_sentinel__",
      isCloudSentinel: true,
      gatewayId: "gateway-1",
    });
    installTargets([sentinel]);

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: "renamed-device",
      gatewayId: "gateway-1",
      platform: "darwin",
      capabilities: {},
      supportedOperations: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: { id: "device-target", machineName: "renamed-device" },
    });
    expect(sentinel.gatewayId).toBeNull();
    expect(sentinel.isCloudSentinel).toBe(true);
  });

  it("leaves the sentinel unchanged when a foreign gateway rejects registration", async () => {
    const sentinel = target({
      id: "cloud-target",
      machineName: "__cloud_sentinel__",
      isCloudSentinel: true,
      gatewayId: "old-sentinel-gateway",
    });
    const original = { ...sentinel };
    const foreign = target({
      id: "foreign-device",
      userId: "user-2",
      organizationId: "org-2",
      gatewayId: "foreign-gateway",
    });
    installTargets([sentinel, foreign]);
    const record = vi.fn();

    const result = await computeTargetsService.register(
      "org-1",
      "user-1",
      {
        machineName: sentinel.machineName,
        gatewayId: foreign.gatewayId,
        platform: "darwin",
        capabilities: {},
        supportedOperations: [],
      },
      record
    );

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
    expect(sentinel).toEqual(original);
    expect(record).not.toHaveBeenCalled();
  });

  it("leaves other owners' sentinels and the caller's ordinary target unchanged", async () => {
    const sentinel = target({
      id: "foreign-sentinel",
      userId: "user-2",
      organizationId: "org-2",
      isCloudSentinel: true,
    });
    const original = { ...sentinel };
    const device = target({ id: "existing-device", platform: "darwin" });
    const db = installTargets([sentinel, device]);

    const result = await computeTargetsService.register("org-1", "user-1", {
      machineName: device.machineName,
      platform: "darwin",
      capabilities: {},
      supportedOperations: [],
    });

    expect(result).toMatchObject({
      ok: true,
      value: { id: "existing-device" },
    });
    expect(sentinel).toEqual(original);
    expect(db.computeTarget.rows).toHaveLength(2);
  });
});

function target(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-11-17T00:00:00Z");
  return {
    id: "device-target",
    organizationId: "org-1",
    userId: "user-1",
    machineName: "machine-1",
    platform: "cloud",
    capabilities: {},
    supportedOperations: [],
    lastSeenAt: now,
    isOnline: false,
    isCloudSentinel: false,
    gatewayId: null,
    createdAt: now,
    updatedAt: now,
    user: null,
    ...overrides,
  };
}

function installTargets(rows: Record<string, unknown>[]) {
  const db = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    computeTarget: createFakeDelegate(
      rows,
      [["id"], ["userId", "machineName"]],
      () => target()
    ),
  };
  const upsert = db.computeTarget.upsert;
  db.computeTarget.upsert = vi.fn((args: { create: Record<string, unknown> }) =>
    Reflect.apply(upsert, undefined, [
      { ...args, create: { ...target(), ...args.create } },
    ])
  );
  mocks.withDb.tx.mockImplementation((fn: (client: unknown) => unknown) =>
    fn(db)
  );
  return db;
}
