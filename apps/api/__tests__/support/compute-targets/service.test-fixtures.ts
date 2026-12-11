import { type Mock, vi } from "vitest";
import { isRecord } from "@/lib/type-guards";

export const now = new Date("2026-04-28T17:00:00.000Z");

export function buildTarget(overrides: Record<string, unknown> = {}) {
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

type WithDbDouble = Mock & { tx: Mock };

export function installDb(withDb: WithDbDouble, db: unknown) {
  const client = withNoCloudSentinels(db);
  withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(client)
  );
  withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(client)
  );
}

/**
 * Model an uncontended owner lock and no existing target unless the test
 * provides its own query results.
 */
export function withNoCloudSentinels(db: unknown): unknown {
  if (!(isRecord(db) && isRecord(db.computeTarget))) {
    return db;
  }
  return {
    ...db,
    $executeRaw: db.$executeRaw ?? vi.fn().mockResolvedValue(0),
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      ...db.computeTarget,
    },
  };
}
