import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", () => ({
  ApiKeySource: { DESKTOP_MANAGED: "DESKTOP_MANAGED" },
  withDb: mocks.withDb,
}));

import {
  createModelDouble,
  type Row,
} from "@/__tests__/support/read-narrowing-projection.test-db";
import { computeTargetsService } from "@/app/compute-targets/service";
import { mockWithDbAll } from "../utils/db-helpers";

const ORG_ID = "org-1";
const USER_ID = "user-1";
const TARGET_ID = "target-1";
const NOW = new Date("2026-09-04T12:00:00.000Z");

function targetRow(overrides: Row = {}): Row {
  return {
    id: TARGET_ID,
    organizationId: ORG_ID,
    userId: USER_ID,
    machineName: "machine-1",
    platform: "darwin",
    capabilities: { socketProtocolVersion: 3 },
    supportedOperations: ["git_action"],
    lastSeenAt: NOW,
    lastAgentSessionSyncAt: NOW,
    lastAgentSessionSyncAttemptAt: NOW,
    isOnline: true,
    isSharedWithOrg: false,
    isCloudSentinel: false,
    gatewayId: "gateway-1",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const RECORD_COLUMNS = [
  "id",
  "organizationId",
  "userId",
  "machineName",
  "platform",
  "capabilities",
  "supportedOperations",
  "lastSeenAt",
  "isOnline",
  "gatewayId",
  "createdAt",
  "updatedAt",
];

const ALL_COLUMNS = Object.keys(targetRow());
const IDENTITY_COLUMNS = ["id", "gatewayId", "capabilities", "machineName"];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("compute-target record reads", () => {
  it("hands listByOwner exactly the columns the ComputeTarget mapper reads", async () => {
    const computeTarget = createModelDouble([targetRow()]);
    mockWithDbAll({ computeTarget });

    const targets = await computeTargetsService.listByOwner(ORG_ID, USER_ID);

    expect(computeTarget.returnedColumns).toEqual([RECORD_COLUMNS]);
    expect(targets).toHaveLength(1);
    expect(targets[0]?.gatewayId).toBe("gateway-1");
  });

  it("renders findOwnedById from the narrowed row without losing an optional column", async () => {
    const computeTarget = createModelDouble([targetRow()]);
    mockWithDbAll({ computeTarget });

    const target = await computeTargetsService.findOwnedById(
      TARGET_ID,
      ORG_ID,
      USER_ID
    );

    expect(computeTarget.returnedColumns).toEqual([RECORD_COLUMNS]);

    expect(target?.gatewayId).toBe("gateway-1");
  });
});

describe("compute-target register reads", () => {
  it("reads only the stored binding and identity when re-registering a gateway target", async () => {
    const computeTarget = createModelDouble([targetRow()]);
    mockWithDbAll({ computeTarget, $executeRaw: vi.fn() });

    await computeTargetsService.register(ORG_ID, USER_ID, {
      machineName: "machine-1",
      platform: "darwin",
      capabilities: { desktopSecurityUpgradeProtocolVersion: 1 },
      supportedOperations: ["git_action"],
      gatewayId: "gateway-1",
    });

    // The exact owned gateway resolves before the foreign-gateway check.
    expect(computeTarget.returnedColumns).toEqual([
      IDENTITY_COLUMNS,
      ALL_COLUMNS,
    ]);
  });
});
