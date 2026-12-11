import { SourceType } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  resolveGitAuthors: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("../component-git-authors", () => ({
  resolveGitAuthorsByDefinitionHash: mocks.resolveGitAuthors,
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
  SourceOccurrenceType: { repository: "repository", local: "local" },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import {
  ensureInventorySpineDefault,
  isOrphanUsageRead,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";

type NestedUsageFixture = {
  agentSessionId: string;
  invocationCount: number;
  errorCount?: number;
  gitBranch?: string;
  harness?: string | null;
  lastInvokedAt?: Date | null;
  componentVersionHash?: string | null;
  session?: { artifact?: { organizationId?: string } | null } | null;
};

type UsageGroupRow = {
  agentComponentId: string;
  agentSessionId: string;
  gitBranch: string;
  harness: string | null;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
  _sum: { invocationCount: number; errorCount: number };
  _max: { lastInvokedAt: Date | null };
};

function deriveUsageGroupBy(
  rows: Array<{
    id: string;
    contentHash?: string | null;
    sessionUsages?: NestedUsageFixture[];
  }>,
  organizationId: string | undefined
): UsageGroupRow[] {
  const groups = new Map<string, UsageGroupRow>();
  for (const row of rows) {
    for (const usage of row.sessionUsages ?? []) {
      if (
        organizationId !== undefined &&
        usage.session?.artifact?.organizationId !== organizationId
      ) {
        continue;
      }
      const gitBranch = usage.gitBranch ?? "";
      const harness = usage.harness ?? null;
      const versionHash = usage.componentVersionHash ?? row.contentHash ?? null;
      const mapKey = `${row.id} ${usage.agentSessionId} ${gitBranch} ${harness ?? ""} ${versionHash ?? ""}`;
      const lastInvokedAt = usage.lastInvokedAt ?? null;
      const existing = groups.get(mapKey);
      if (existing) {
        existing._sum.invocationCount += usage.invocationCount;
        existing._sum.errorCount += usage.errorCount ?? 0;
        if (
          lastInvokedAt &&
          (!existing._max.lastInvokedAt ||
            lastInvokedAt > existing._max.lastInvokedAt)
        ) {
          existing._max.lastInvokedAt = lastInvokedAt;
        }
      } else {
        groups.set(mapKey, {
          agentComponentId: row.id,
          agentSessionId: usage.agentSessionId,
          gitBranch,
          harness,
          componentVersionHash: versionHash,
          definitionVersionId: null,
          _sum: {
            invocationCount: usage.invocationCount,
            errorCount: usage.errorCount ?? 0,
          },
          _max: { lastInvokedAt },
        });
      }
    }
  }
  return [...groups.values()];
}

function installDb(db: Record<string, unknown>) {
  const dbWithDefaults = {
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentComponentInvocation: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    definitionVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sourceOccurrence: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionDefinitionWrite: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    artifactLink: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    ...db,
  };
  ensureInventorySpineDefault(
    dbWithDefaults.agentComponent as Record<string, unknown>
  );
  const usageDelegate = dbWithDefaults.agentComponentSessionUsage as Record<
    string,
    unknown
  >;
  if (typeof usageDelegate.groupBy !== "function") {
    const inventoryDelegate = dbWithDefaults.agentComponent as {
      findMany: { mock: { results: Array<{ value: unknown }> } };
    };
    usageDelegate.groupBy = vi.fn(
      async (args?: {
        where?: { session?: { artifact?: { organizationId?: string } } };
      }) => {
        if (isOrphanUsageRead(args?.where)) {
          return [];
        }
        const organizationId = args?.where?.session?.artifact?.organizationId;
        const inventoryCall = inventoryDelegate.findMany.mock.results[0];
        const inventoryRows = inventoryCall
          ? ((await inventoryCall.value) as Array<{
              id: string;
              contentHash?: string | null;
              sessionUsages?: NestedUsageFixture[];
            }>)
          : [];
        return deriveUsageGroupBy(inventoryRows, organizationId);
      }
    );
  }
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
}

function buildInventoryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ac-uuid-1",
    organizationId: "org-1",
    computeTargetId: "target-1",
    componentKind: "skill",
    externalComponentId: "skill::cl-produce",
    harness: "claude",
    name: "cl-produce",
    componentKey: "cl-produce",
    contentHash: null,
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    resolvedState: "unresolved",
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
    computeTarget: { id: "target-1", userId: "user-1" },
    sessionUsages: [],
    ...overrides,
  };
}

function usage(
  agentSessionId: string,
  invocationCount: number,
  lastInvokedAt: Date | null = null
): NestedUsageFixture {
  return {
    agentSessionId,
    invocationCount,
    lastInvokedAt,
    session: { artifact: { organizationId: "org-1" } },
  };
}

function buildFiveVersionFamily() {
  return [
    buildInventoryRow({
      id: "ac-v1",
      contentHash: "hash-v1",
      computeTargetId: "target-1",
      computeTarget: { id: "target-1", userId: "user-1" },
      firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
      lastSeenAt: new Date("2026-01-02T00:00:00.000Z"),
      sessionUsages: [usage("sess-1", 3, new Date("2026-01-02T00:00:00.000Z"))],
    }),
    buildInventoryRow({
      id: "ac-v2",
      contentHash: "hash-v2",
      computeTargetId: "target-1",
      computeTarget: { id: "target-1", userId: "user-1" },
      firstSeenAt: new Date("2026-01-03T00:00:00.000Z"),
      lastSeenAt: new Date("2026-01-04T00:00:00.000Z"),
      sessionUsages: [usage("sess-2", 2, new Date("2026-01-04T00:00:00.000Z"))],
    }),
    buildInventoryRow({
      id: "ac-v3",
      contentHash: "hash-v3",
      computeTargetId: "target-2",
      computeTarget: { id: "target-2", userId: "user-2" },
      firstSeenAt: new Date("2026-01-05T00:00:00.000Z"),
      lastSeenAt: new Date("2026-01-06T00:00:00.000Z"),
      sessionUsages: [usage("sess-3", 5, new Date("2026-01-06T00:00:00.000Z"))],
    }),
    buildInventoryRow({
      id: "ac-v4",
      contentHash: "hash-v4",
      computeTargetId: "target-2",
      computeTarget: { id: "target-2", userId: "user-2" },
      firstSeenAt: new Date("2026-01-07T00:00:00.000Z"),
      lastSeenAt: new Date("2026-01-08T00:00:00.000Z"),
      sessionUsages: [usage("sess-1", 1, new Date("2026-01-08T00:00:00.000Z"))],
    }),
    buildInventoryRow({
      id: "ac-v5",
      contentHash: "hash-v5",
      computeTargetId: "target-3",
      computeTarget: { id: "target-3", userId: "user-3" },
      firstSeenAt: new Date("2026-01-09T00:00:00.000Z"),
      lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
      sessionUsages: [usage("sess-9", 4, new Date("2026-01-10T00:00:00.000Z"))],
    }),
  ];
}

describe("agentComponentsService.listForOrg — FEA-4267 family collapse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveGitAuthors.mockResolvedValue(new Map());
  });

  it("collapses a 5-version cl-produce family into ONE canonical catalog row", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue(buildFiveVersionFamily()),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(1);
    expect(result.hasMore).toBe(false);

    const [row] = result.items;
    expect(row.name).toBe("cl-produce");
    expect(row.slug).toBe("skill::hash-v5");

    expect(row.invocations).toBe(15);
    expect(row.sessions).toBe(4);

    expect([...row.computeTargetIds].sort()).toEqual([
      "target-1",
      "target-2",
      "target-3",
    ]);

    expect(row.versionId).toBeUndefined();
    expect(row.fingerprint).toBeUndefined();
    expect(row.versionCount).toBe(5);

    expect(row.lastInvokedAt).toBe(
      new Date("2026-01-10T00:00:00.000Z").toISOString()
    );
    expect(row.firstSeenAt).toBe(
      new Date("2026-01-01T00:00:00.000Z").toISOString()
    );
    expect(row.lastSeenAt).toBe(
      new Date("2026-01-10T00:00:00.000Z").toISOString()
    );
  });

  it("keeps a single-version component as one row, badges its version, and omits versionCount", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-single",
            contentHash: "hash-single",
            sessionUsages: [
              usage("sess-1", 7, new Date("2026-01-10T00:00:00.000Z")),
            ],
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(1);
    const [row] = result.items;
    expect(row.invocations).toBe(7);
    expect(row.versionId).toBe("hash-single");
    expect(row.fingerprint).toBeDefined();
    expect(row.versionCount).toBeUndefined();
  });

  it("counts canonical families in total/hasMore across a multi-family org", async () => {
    const rows = [
      ...buildFiveVersionFamily(),
      buildInventoryRow({
        id: "ac-other",
        componentKey: "other-skill",
        externalComponentId: "skill::other-skill",
        name: "other-skill",
        contentHash: "hash-other",
        sessionUsages: [
          usage("sess-o", 9, new Date("2026-01-11T00:00:00.000Z")),
        ],
      }),
    ];
    installDb({
      agentComponent: { findMany: vi.fn().mockResolvedValue(rows) },
    });

    const firstPage = await agentComponentsService.listForOrg("org-1", {
      limit: 1,
      offset: 0,
    });
    expect(firstPage.total).toBe(2);
    expect(firstPage.hasMore).toBe(true);
    expect(firstPage.items).toHaveLength(1);

    const secondPage = await agentComponentsService.listForOrg("org-1", {
      limit: 1,
      offset: 1,
    });
    expect(secondPage.total).toBe(2);
    expect(secondPage.hasMore).toBe(false);
    expect(secondPage.items).toHaveLength(1);

    const slugs = [
      ...firstPage.items.map((i) => i.slug),
      ...secondPage.items.map((i) => i.slug),
    ].sort();
    expect(slugs).toEqual(["skill::hash-other", "skill::hash-v5"]);
  });

  it("unions authors across every collapsed version of the family, deduped by user id", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-fp-a",
            contentHash: "hash-a",
            lastSeenAt: new Date("2026-01-02T00:00:00.000Z"),
            sessionUsages: [
              usage("sess-a", 1, new Date("2026-01-02T00:00:00.000Z")),
            ],
          }),
          buildInventoryRow({
            id: "ac-fp-b",
            contentHash: "hash-b",
            lastSeenAt: new Date("2026-01-05T00:00:00.000Z"),
            sessionUsages: [
              usage("sess-b", 1, new Date("2026-01-05T00:00:00.000Z")),
            ],
          }),
        ]),
      },
      agentComponentVersion: {
        findMany: vi.fn().mockResolvedValue([
          {
            componentKind: "skill",
            componentKey: "cl-produce",
            contentHash: "hash-a",
            definitionVersion: { definitionHash: "fp-a" },
          },
          {
            componentKind: "skill",
            componentKey: "cl-produce",
            contentHash: "hash-b",
            definitionVersion: { definitionHash: "fp-b" },
          },
        ]),
      },
    });
    const alice = { key: "closedloop:u-alice", name: "Alice A" };
    mocks.resolveGitAuthors.mockResolvedValue(
      new Map([
        ["fp-a", [{ ...alice, evidenceAt: new Date("2026-01-01T00:00:00Z") }]],
        [
          "fp-b",
          [
            { ...alice, evidenceAt: new Date("2026-01-03T00:00:00Z") },
            {
              key: "closedloop:u-bob",
              name: "Bob B",
              evidenceAt: new Date("2026-01-04T00:00:00Z"),
            },
          ],
        ],
      ])
    );

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].collaborators).toEqual(["Alice A", "Bob B"]);
  });

  it("picks the freshest-INVOKED version as representative even when it has an older lastSeenAt (whitlockk)", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-old",
            contentHash: "hash-old",
            sourceUrl: "https://repo/old",
            firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
            lastSeenAt: new Date("2026-01-20T00:00:00.000Z"),
            sessionUsages: [
              usage("sess-old", 1, new Date("2026-01-05T00:00:00.000Z")),
            ],
          }),
          buildInventoryRow({
            id: "ac-new",
            contentHash: "hash-new",
            sourceUrl: "https://repo/new",
            firstSeenAt: new Date("2026-01-02T00:00:00.000Z"),
            lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
            sessionUsages: [
              usage("sess-new", 1, new Date("2026-01-15T00:00:00.000Z")),
            ],
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const [row] = result.items;
    expect(row.id).toBe("ac-new");
    expect(row.source).toBe("https://repo/new");
    expect(row.lastInvokedAt).toBe(
      new Date("2026-01-15T00:00:00.000Z").toISOString()
    );
    expect(row.lastSeenAt).toBe(
      new Date("2026-01-20T00:00:00.000Z").toISOString()
    );
  });

  it("dedupes a device that appears twice in the FIRST version bucket (whitlockk)", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-dup-a",
            contentHash: "hash-shared",
            computeTargetId: "target-dup",
            computeTarget: { id: "target-dup", userId: "user-dup" },
            sessionUsages: [
              usage("sess-1", 1, new Date("2026-01-02T00:00:00.000Z")),
            ],
          }),
          buildInventoryRow({
            id: "ac-dup-b",
            contentHash: "hash-shared",
            computeTargetId: "target-dup",
            computeTarget: { id: "target-dup", userId: "user-dup" },
            sessionUsages: [
              usage("sess-2", 1, new Date("2026-01-03T00:00:00.000Z")),
            ],
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].computeTargetIds).toEqual(["target-dup"]);
  });

  it("adopts the freshest version's scope, so the family's honestSource describes the revision it displays", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-project",
            contentHash: "hash-project",
            scope: "project",
            projectPath: "/repo/.claude",
            sessionUsages: [
              usage("sess-project", 1, new Date("2026-01-05T00:00:00.000Z")),
            ],
          }),
          buildInventoryRow({
            id: "ac-user",
            contentHash: "hash-user",
            scope: "user",
            projectPath: null,
            sessionUsages: [
              usage("sess-user", 1, new Date("2026-01-15T00:00:00.000Z")),
            ],
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const [row] = result.items;
    expect(row.id).toBe("ac-user");
    expect(row.honestSource).toEqual({
      hasProvenance: true,
      source: "user",
      sourceType: SourceType.Local,
    });
  });

  it("resolves honestSource from the REPRESENTATIVE's pack id, not the family's unioned packIds", async () => {
    installDb({
      agentComponent: {
        findMany: vi.fn().mockResolvedValue([
          buildInventoryRow({
            id: "ac-legacy",
            contentHash: "hash-legacy",
            packId: "legacy-pack",
            sessionUsages: [
              usage("sess-legacy", 1, new Date("2026-01-05T00:00:00.000Z")),
            ],
          }),
          buildInventoryRow({
            id: "ac-new",
            contentHash: "hash-new",
            packId: null,
            scope: "user",
            sessionUsages: [
              usage("sess-new", 1, new Date("2026-01-15T00:00:00.000Z")),
            ],
          }),
        ]),
      },
    });

    const result = await agentComponentsService.listForOrg("org-1", {
      limit: 50,
      offset: 0,
    });

    expect(result.items).toHaveLength(1);
    const [row] = result.items;
    expect(row.id).toBe("ac-new");
    expect(row.honestSource).toEqual({
      hasProvenance: true,
      source: "user",
      sourceType: SourceType.Local,
    });
    expect(row.sourceType).toBe(SourceType.Pack);
    expect(row.source).toBe("legacy-pack");
  });
});
