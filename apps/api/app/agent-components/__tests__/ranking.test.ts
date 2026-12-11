import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: vi.fn().mockResolvedValue([]) },
}));

import {
  orphanGroupByCalls,
  USAGE_WITHOUT_LIVE_INVENTORY_WHERE,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { rankingService } from "../ranking/service";
import {
  buildPopulationDb,
  makeChildUsageRow,
  makeInventoryRow,
  makeOrphanUsage,
  makeRollup,
  ORG_A,
  type PopulationDb,
  type PopulationFixtures,
  TARGET_1,
  TARGET_2,
  TARGET_3,
} from "./org-population-fixtures";

function installDb(fixtures: PopulationFixtures): PopulationDb {
  const built = buildPopulationDb(fixtures);
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  return built;
}

describe("rankingService.getRanking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an empty ranking when no inventory rows exist", async () => {
    const { groupBy } = installDb({ inventory: [], rollups: [] });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.total).toBe(0);
    expect(result.items).toHaveLength(0);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(orphanGroupByCalls({ groupBy })).toHaveLength(1);
  });

  it("stack-ranks components: higher invocations = rank 1", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-code-review",
          componentKind: "command",
          componentKey: "code-review",
          name: "Code Review",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-lint-fix",
          componentKind: "command",
          componentKey: "lint-fix",
          name: "Lint Fix",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-code-review",
          invocationCount: 5,
          errorCount: 1,
        }),
        makeRollup({
          agentComponentId: "c-code-review",
          invocationCount: 3,
          errorCount: 0,
        }),
        makeRollup({
          agentComponentId: "c-lint-fix",
          invocationCount: 20,
          errorCount: 0,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.total).toBe(2);
    expect(result.items[0]?.name).toBe("Lint Fix");
    expect(result.items[0]?.rank).toBe(1);
    expect(result.items[0]?.invocations).toBe(20);
    expect(result.items[1]?.name).toBe("Code Review");
    expect(result.items[1]?.rank).toBe(2);
    expect(result.items[1]?.invocations).toBe(8);
  });

  it("merges the same component across two compute targets (org-level dedup)", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-py-1",
          componentKind: "command",
          componentKey: "python-coach",
          name: "Python Coach",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-py-2",
          componentKind: "command",
          componentKey: "python-coach",
          name: "Python Coach",
          computeTargetId: TARGET_2,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-py-1",
          invocationCount: 10,
          errorCount: 1,
        }),
        makeRollup({
          agentComponentId: "c-py-2",
          invocationCount: 7,
          errorCount: 0,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.total).toBe(1);
    const item = result.items[0];
    expect(item?.name).toBe("Python Coach");
    expect(item?.invocations).toBe(17);
    expect(item?.sessions).toBe(2);
    expect(item?.adoptionBreadth).toBe(2);
    expect(item?.errorRate).toBeCloseTo(1 / 17);
  });

  it("org-scopes the FK usage read to the calling org", async () => {
    const { groupBy } = installDb({
      inventory: [
        makeInventoryRow({
          id: "c-test-runner",
          componentKind: "skill",
          componentKey: "test-runner",
          name: "Test Runner",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-test-runner",
          invocationCount: 5,
          errorCount: 0,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          agentComponentId: { in: ["c-test-runner"] },
          session: { artifact: { organizationId: ORG_A } },
        }),
      })
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.invocations).toBe(5);
    expect(result.items[0]?.sessions).toBe(1);
  });

  it("org-scopes the orphan usage read to the calling org", async () => {
    const { groupBy } = installDb({
      inventory: [
        makeInventoryRow({
          id: "c-test-runner",
          componentKind: "skill",
          componentKey: "test-runner",
          name: "Test Runner",
          computeTargetId: TARGET_1,
        }),
      ],
      orphanUsage: [
        makeOrphanUsage({
          agentSessionId: "s-orphan-scope",
          componentKind: "skill",
          componentKey: "test-runner",
          invocationCount: 1,
        }),
      ],
    });

    await rankingService.getRanking({ organizationId: ORG_A, limit: 50 });

    const orphanReads = orphanGroupByCalls({ groupBy });
    expect(orphanReads).toHaveLength(1);
    for (const read of orphanReads) {
      expect(read.where).toEqual(
        expect.objectContaining({
          AND: [USAGE_WITHOUT_LIVE_INVENTORY_WHERE],
          session: { artifact: { organizationId: ORG_A } },
        })
      );
    }
  });

  it("ignores FK rollups that do not join to a capped inventory row", async () => {
    installDb({
      deliverUnjoinedRollups: true,
      inventory: [
        makeInventoryRow({
          id: "c-present",
          componentKind: "command",
          componentKey: "present",
          name: "Present",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-present",
          invocationCount: 4,
          errorCount: 0,
        }),
        makeRollup({
          agentComponentId: "c-absent",
          invocationCount: 999,
          errorCount: 99,
        }),
        makeRollup({
          agentComponentId: null,
          invocationCount: 111,
          errorCount: 11,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.invocations).toBe(4);
    expect(result.items[0]?.sessions).toBe(1);
  });

  it("sums errors across a multi-version family so errorRate shares its invocation denominator", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-v1",
          componentKind: "skill",
          componentKey: "flaky-skill",
          name: "Flaky Skill",
          computeTargetId: TARGET_1,
          contentHash: "hash-v1",
        }),
        makeInventoryRow({
          id: "c-v2",
          componentKind: "skill",
          componentKey: "flaky-skill",
          name: "Flaky Skill",
          computeTargetId: TARGET_2,
          contentHash: "hash-v2",
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-v1",
          invocationCount: 6,
          errorCount: 2,
          componentVersionHash: "hash-v1",
        }),
        makeRollup({
          agentComponentId: "c-v2",
          invocationCount: 4,
          errorCount: 1,
          componentVersionHash: "hash-v2",
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items).toHaveLength(1);
    const [row] = result.items;
    expect(row?.invocations).toBe(10);
    expect(row?.errorRate).toBeCloseTo(3 / 10);
  });

  it("filters by kind when kind param is supplied", async () => {
    const { findMany } = installDb({
      inventory: [
        makeInventoryRow({
          id: "c-skill",
          componentKind: "skill",
          componentKey: "my-skill",
          name: "My Skill",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [],
    });

    await rankingService.getRanking({
      organizationId: ORG_A,
      kind: "skill",
      limit: 50,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ componentKind: { in: ["skill"] } }),
      })
    );
  });

  it("respects the limit parameter", async () => {
    const inventory = Array.from({ length: 10 }, (_, i) =>
      makeInventoryRow({
        id: `c-${i}`,
        componentKind: "command",
        componentKey: `cmd-${i}`,
        name: `Command ${i}`,
        computeTargetId: TARGET_1,
      })
    );
    const rollups = Array.from({ length: 10 }, (_, i) =>
      makeRollup({
        agentComponentId: `c-${i}`,
        invocationCount: 10 - i,
        errorCount: 0,
      })
    );

    installDb({ inventory, rollups });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 3,
    });

    expect(result.total).toBe(10);
    expect(result.items).toHaveLength(3);
  });

  it("components with zero invocations appear in ranking with errorRate=null", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-rtk",
          componentKind: "plugin",
          componentKey: "rtk",
          name: "RTK",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(item?.invocations).toBe(0);
    expect(item?.sessions).toBe(0);
    expect(item?.errorRate).toBeNull();
  });

  it("rolls up child usage into plugin entries by pack_id (FEA-3387)", async () => {
    const { usageFindMany } = installDb({
      inventory: [
        makeInventoryRow({
          id: "c-rtk",
          componentKind: "plugin",
          componentKey: "rtk",
          name: "RTK Plugin",
          computeTargetId: TARGET_1,
          packId: "rtk",
        }),
        makeInventoryRow({
          id: "c-lint-fix",
          componentKind: "command",
          componentKey: "lint-fix",
          name: "Lint Fix",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-git-status",
          componentKind: "command",
          componentKey: "git-status",
          name: "Git Status",
          computeTargetId: TARGET_1,
          packId: "rtk",
        }),
      ],
      rollups: [
        makeRollup({ agentComponentId: "c-lint-fix", invocationCount: 10 }),
      ],
      childUsage: [
        makeChildUsageRow({
          agentSessionId: "session-1",
          componentKey: "git-status",
          invocationCount: 12,
        }),
        makeChildUsageRow({
          agentSessionId: "session-2",
          componentKey: "git-status",
          invocationCount: 8,
        }),
        makeChildUsageRow({
          agentSessionId: "session-1",
          componentKey: "git-status",
          invocationCount: 5,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(usageFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          componentKind: { in: ["skill", "command", "subagent", "mcp"] },
          session: { artifact: { organizationId: ORG_A } },
        }),
      })
    );
    const childUsageCall = usageFindMany.mock.calls.find(
      (call) => whereOf(call)?.componentKind !== undefined
    );
    expect(whereOf(childUsageCall)?.agentComponent).toBeUndefined();

    const plugin = result.items.find((i) => i.kind === "plugin");
    expect(plugin?.invocations).toBe(25);
    expect(plugin?.sessions).toBe(2);
    expect(result.items[0]?.slug).toBe(plugin?.slug);
    expect(result.items[0]?.rank).toBe(1);
  });

  it("rolls up child errors into a plugin's errorRate (not a silent 0)", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-rtk",
          componentKind: "plugin",
          componentKey: "rtk",
          name: "RTK Plugin",
          computeTargetId: TARGET_1,
          packId: "rtk",
        }),
        makeInventoryRow({
          id: "c-git-status",
          componentKind: "command",
          componentKey: "git-status",
          name: "Git Status",
          computeTargetId: TARGET_1,
          packId: "rtk",
        }),
      ],
      childUsage: [
        makeChildUsageRow({
          agentSessionId: "session-1",
          componentKey: "git-status",
          invocationCount: 10,
          errorCount: 2,
        }),
        makeChildUsageRow({
          agentSessionId: "session-2",
          componentKey: "git-status",
          invocationCount: 10,
          errorCount: 1,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    const plugin = result.items.find((i) => i.kind === "plugin");
    expect(plugin?.invocations).toBe(20);
    expect(plugin?.errorRate).toBeCloseTo(3 / 20);
  });

  it("passes correct org-scoping where clause to the inventory read", async () => {
    const { findMany } = installDb({ inventory: [], rollups: [] });

    await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: ORG_A,
          uninstalledAt: null,
        }),
      })
    );
  });

  it("bounds the inventory read with a deterministic order and an identity cap", async () => {
    const { findMany, inventoryGroupBy } = installDb({
      inventory: [],
      rollups: [],
    });

    await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(inventoryGroupBy).not.toHaveBeenCalled();
    const rowArgs = findMany.mock.calls[0]?.[0];
    expect(rowArgs?.orderBy).toEqual([
      { lastSeenAt: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ]);
    expect(rowArgs?.take).toBeUndefined();
  });

  it("multiple components of the same kind are ranked in descending invocation order", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-alpha",
          componentKind: "command",
          componentKey: "alpha",
          name: "Alpha",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-gamma",
          componentKind: "command",
          componentKey: "gamma",
          name: "Gamma",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-beta",
          componentKind: "command",
          componentKey: "beta",
          name: "Beta",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-alpha",
          invocationCount: 3,
        }),
        makeRollup({
          agentComponentId: "c-gamma",
          invocationCount: 9,
        }),
        makeRollup({
          agentComponentId: "c-beta",
          invocationCount: 6,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items.map((i) => i.name)).toEqual(["Gamma", "Beta", "Alpha"]);
    expect(result.items.map((i) => i.rank)).toEqual([1, 2, 3]);
  });

  it("assigns adoption breadth from distinct computeTargetIds on merged entries", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-mcp-1",
          componentKind: "mcp",
          componentKey: "gh-mcp",
          name: "GitHub MCP",
          computeTargetId: TARGET_1,
        }),
        makeInventoryRow({
          id: "c-mcp-2",
          componentKind: "mcp",
          componentKey: "gh-mcp",
          name: "GitHub MCP",
          computeTargetId: TARGET_2,
        }),
        makeInventoryRow({
          id: "c-mcp-3",
          componentKind: "mcp",
          componentKey: "gh-mcp",
          name: "GitHub MCP",
          computeTargetId: TARGET_3,
        }),
      ],
      rollups: [
        makeRollup({
          agentComponentId: "c-mcp-1",
          invocationCount: 2,
        }),
        makeRollup({
          agentComponentId: "c-mcp-2",
          invocationCount: 4,
        }),
      ],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.total).toBe(1);
    expect(result.items[0]?.adoptionBreadth).toBe(3);
    expect(result.items[0]?.invocations).toBe(6);
    expect(result.items[0]?.sessions).toBe(2);
  });

  it("uses componentKey for slug and name when name is null", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-no-name",
          componentKind: "skill",
          componentKey: "no-name-skill",
          name: undefined,
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items[0]?.slug).toContain("no-name-skill");
    expect(result.items[0]?.name).toBe("no-name-skill");
  });

  it("slug format is kind::normalizedKey", async () => {
    installDb({
      inventory: [
        makeInventoryRow({
          id: "c-my-command",
          componentKind: "command",
          componentKey: "My Command",
          name: "My Command",
          computeTargetId: TARGET_1,
        }),
      ],
      rollups: [],
    });

    const result = await rankingService.getRanking({
      organizationId: ORG_A,
      limit: 50,
    });

    expect(result.items[0]?.slug).toBe("command::my command");
  });

  describe("multiple sessions contributing to a component", () => {
    it("sums invocations and errors across all sessions for the same component", async () => {
      installDb({
        inventory: [
          makeInventoryRow({
            id: "c-build",
            componentKind: "command",
            componentKey: "build",
            name: "Build",
            computeTargetId: TARGET_1,
          }),
        ],
        rollups: [
          makeRollup({
            agentComponentId: "c-build",
            invocationCount: 5,
            errorCount: 1,
          }),
          makeRollup({
            agentComponentId: "c-build",
            invocationCount: 3,
            errorCount: 0,
          }),
          makeRollup({
            agentComponentId: "c-build",
            invocationCount: 7,
            errorCount: 2,
          }),
        ],
      });

      const result = await rankingService.getRanking({
        organizationId: ORG_A,
        limit: 50,
      });

      const item = result.items[0];
      expect(item?.invocations).toBe(15);
      expect(item?.sessions).toBe(3);
      expect(item?.errorRate).toBeCloseTo(3 / 15);
    });

    it("counts DISTINCT sessions, not usage rows (FEA-3386)", async () => {
      installDb({
        inventory: [
          makeInventoryRow({
            id: "c-build",
            componentKind: "command",
            componentKey: "build",
            name: "Build",
            computeTargetId: TARGET_1,
          }),
        ],
        rollups: [
          makeRollup({
            agentComponentId: "c-build",
            sessionId: "s-1",
            invocationCount: 8,
            errorCount: 0,
          }),
          makeRollup({
            agentComponentId: "c-build",
            sessionId: "s-2",
            invocationCount: 7,
            errorCount: 0,
          }),
        ],
      });

      const result = await rankingService.getRanking({
        organizationId: ORG_A,
        limit: 50,
      });

      const item = result.items[0];
      expect(item?.invocations).toBe(15);
      expect(item?.sessions).toBe(2);
    });

    it("does not double-count a session shared across inventory rows folding into one identity (FEA-3386)", async () => {
      installDb({
        inventory: [
          makeInventoryRow({
            id: "c-deploy-1",
            componentKind: "command",
            componentKey: "Deploy",
            name: "Deploy",
            computeTargetId: TARGET_1,
          }),
          makeInventoryRow({
            id: "c-deploy-2",
            componentKind: "command",
            componentKey: "deploy ",
            name: "Deploy",
            computeTargetId: TARGET_2,
          }),
        ],
        rollups: [
          makeRollup({
            agentComponentId: "c-deploy-1",
            sessionId: "shared",
            invocationCount: 4,
            errorCount: 0,
          }),
          makeRollup({
            agentComponentId: "c-deploy-2",
            sessionId: "shared",
            invocationCount: 6,
            errorCount: 0,
          }),
        ],
      });

      const result = await rankingService.getRanking({
        organizationId: ORG_A,
        limit: 50,
      });

      expect(result.total).toBe(1);
      const item = result.items[0];
      expect(item?.invocations).toBe(10);
      expect(item?.sessions).toBe(1);
    });
  });

  describe("session isolation across orgs", () => {
    it("usage rows from a different org do not inflate the calling org's ranking", async () => {
      const { groupBy } = installDb({
        inventory: [
          makeInventoryRow({
            id: "c-shared",
            componentKind: "skill",
            componentKey: "shared-skill",
            name: "Shared Skill",
            computeTargetId: TARGET_1,
          }),
        ],
        rollups: [
          makeRollup({
            agentComponentId: "c-shared",
            invocationCount: 10,
            errorCount: 0,
          }),
        ],
      });

      const result = await rankingService.getRanking({
        organizationId: ORG_A,
        limit: 50,
      });

      expect(groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            session: { artifact: { organizationId: ORG_A } },
          }),
        })
      );
      expect(result.items[0]?.invocations).toBe(10);
    });
  });
});

function whereOf(
  call: readonly unknown[] | undefined
): Record<string, unknown> | undefined {
  const args = call?.[0] as { where?: Record<string, unknown> } | undefined;
  return args?.where;
}
