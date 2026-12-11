import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import type { UsageGroupRow } from "../identity";
import { agentComponentsService } from "../service";
import { filterUsageGroupsToDetailIdentity } from "../service/detail-usage-identity";

const ORG = "org-1";
const KIND = "tool";
const FK_KEY = "update_workstream";
const OWN_KEY = "other_tool";

function installDb(db: Record<string, unknown>) {
  const dbWithDefaults = buildServiceDb(db);
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  return dbWithDefaults;
}

function usageGroup(
  agentSessionId: string,
  own: { componentKind: string | null; componentKey: string | null }
): UsageGroupRow {
  return {
    agentComponentId: "ac-x",
    agentSessionId,
    gitBranch: "",
    harness: "claude",
    componentKind: own.componentKind,
    componentKey: own.componentKey,
    componentVersionHash: null,
    definitionHash: null,
    _sum: { invocationCount: 1, errorCount: 0 },
    _max: { lastInvokedAt: null },
  };
}

function sessionIds(groups: UsageGroupRow[]): string[] {
  return groups.map((group) => group.agentSessionId);
}

describe("filterUsageGroupsToDetailIdentity", () => {
  const identity = {
    kind: KIND,
    key: FK_KEY,
    keys: [] as readonly string[],
    inventoryRows: [
      { componentKind: KIND, componentKey: FK_KEY, name: FK_KEY },
    ],
  };

  it("keeps a group carrying no own identity at all", () => {
    const groups = [
      usageGroup("legacy-null", { componentKind: null, componentKey: null }),
      usageGroup("legacy-empty", { componentKind: KIND, componentKey: "" }),
      usageGroup("mine", { componentKind: KIND, componentKey: FK_KEY }),
      usageGroup("theirs", { componentKind: KIND, componentKey: OWN_KEY }),
    ];

    expect(
      sessionIds(filterUsageGroupsToDetailIdentity(groups, identity))
    ).toEqual(["legacy-null", "legacy-empty", "mine"]);
  });

  it("accepts every name the rendered inventory rows carry, not just the version-derived keys", () => {
    const groups = [
      usageGroup("via-inventory-name", {
        componentKind: KIND,
        componentKey: OWN_KEY,
      }),
    ];

    const withRenderedRow = {
      ...identity,
      inventoryRows: [
        { componentKind: KIND, componentKey: FK_KEY, name: FK_KEY },
        { componentKind: KIND, componentKey: OWN_KEY, name: OWN_KEY },
      ],
    };

    expect(
      sessionIds(filterUsageGroupsToDetailIdentity(groups, withRenderedRow))
    ).toEqual(["via-inventory-name"]);
    expect(filterUsageGroupsToDetailIdentity(groups, identity)).toEqual([]);
  });

  it("falls back to the inventory row's name when its componentKey is null", () => {
    const groups = [
      usageGroup("named-only", { componentKind: KIND, componentKey: OWN_KEY }),
    ];

    const namedOnly = {
      ...identity,
      inventoryRows: [
        { componentKind: KIND, componentKey: null, name: OWN_KEY },
      ],
    };

    expect(
      sessionIds(filterUsageGroupsToDetailIdentity(groups, namedOnly))
    ).toEqual(["named-only"]);
  });
});

describe("detail usage identity (ISS-4660 item 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("does not credit the detail with FK usage whose own key names another family", async () => {
    const row = buildInventoryRow({
      id: "ac-x",
      componentKind: KIND,
      componentKey: FK_KEY,
      name: FK_KEY,
      sessionUsages: [
        {
          agentSessionId: "sess-mismatch",
          invocationCount: 4,
          usageComponentKind: KIND,
          usageComponentKey: OWN_KEY,
          session: {
            artifactId: "sess-mismatch",
            artifact: { organizationId: ORG },
          },
        },
      ],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      agentComponentSessionUsage: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(KIND, FK_KEY, null)
    );

    expect(detail?.invocations).toBe(0);
    expect(detail?.sessions).toBe(0);
  });

  it("still counts FK usage whose own identity matches the detail", async () => {
    const row = buildInventoryRow({
      id: "ac-match",
      componentKind: KIND,
      componentKey: FK_KEY,
      name: FK_KEY,
      sessionUsages: [
        {
          agentSessionId: "sess-own-identity",
          invocationCount: 5,
          usageComponentKind: KIND,
          usageComponentKey: FK_KEY,
          session: {
            artifactId: "sess-own-identity",
            artifact: { organizationId: ORG },
          },
        },
        {
          agentSessionId: "sess-second-group",
          invocationCount: 2,
          session: {
            artifactId: "sess-second-group",
            artifact: { organizationId: ORG },
          },
        },
      ],
    });

    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue([row]) },
      agentComponentSessionUsage: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(KIND, FK_KEY, null)
    );

    expect(detail?.invocations).toBe(7);
    expect(detail?.sessions).toBe(2);
  });

  it("keeps the detail read org-scoped for an out-of-org caller", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    installDb({
      agentComponent: { findMany },
      agentComponentSessionUsage: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const detail = await agentComponentsService.getDetailForOrg(
      "org-other",
      encodeComponentSlug(KIND, FK_KEY, null)
    );

    expect(detail).toBeNull();
    expect(findMany).toHaveBeenCalled();
    for (const call of findMany.mock.calls) {
      expect(call[0].where.organizationId).toBe("org-other");
    }
  });
});
