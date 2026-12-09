import { vi } from "vitest";
import {
  isOrphanUsageRead,
  matchesOrphanWhere,
  matchesUsageSearchOr,
  resolveOrphanUsageGroupBy,
  sortByRecency,
  takeRows,
  type UsageSearchOr,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";

export const ORG_A = "org-aaaa-1111";
export const TARGET_1 = "target-1111";
export const TARGET_2 = "target-2222";
export const TARGET_3 = "target-3333";

export type InventoryFixture = {
  id: string;
  organizationId: string;
  componentKind: string;
  componentKey: string | null;
  name: string | null;
  computeTargetId: string;
  packId: string | null;
  contentHash: string | null;
  lastSeenAt: Date | null;
};

export type UsageRollup = {
  agentComponentId: string | null;
  componentKind: string | null;
  componentKey: string | null;
  agentSessionId: string;
  gitBranch: string;
  harness: string | null;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
  _sum: { invocationCount: number | null; errorCount: number | null };
  _max: { lastInvokedAt: Date | null };
};

export type OrphanUsageFixture = {
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount: number;
  componentVersionHash: string | null;
  lastInvokedAt: Date | null;
};

export type ChildUsageRow = {
  agentSessionId: string;
  agentComponentId: string | null;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount: number;
  lastInvokedAt: Date | null;
};

export type SessionLocCostFixture = {
  artifactId: string;
  linesAdded: number | null;
  linesRemoved: number | null;
  estimatedCost: number;
};

export type PopulationFixtures = {
  inventory?: InventoryFixture[];
  rollups?: UsageRollup[];
  orphanUsage?: OrphanUsageFixture[];
  childUsage?: ChildUsageRow[];
  sessionLocCost?: SessionLocCostFixture[];
  deliverUnjoinedRollups?: boolean;
};

export type PopulationDb = {
  db: Record<string, unknown>;
  findMany: ReturnType<typeof vi.fn>;
  inventoryGroupBy: ReturnType<typeof vi.fn>;
  groupBy: ReturnType<typeof vi.fn>;
  usageFindMany: ReturnType<typeof vi.fn>;
};

let sessionIdCounter = 0;

export function makeInventoryRow(overrides: {
  id: string;
  organizationId?: string;
  componentKind: string;
  componentKey?: string;
  name?: string;
  computeTargetId: string;
  packId?: string;
  contentHash?: string;
  lastSeenAt?: Date | null;
}): InventoryFixture {
  return {
    id: overrides.id,
    organizationId: overrides.organizationId ?? ORG_A,
    componentKind: overrides.componentKind,
    componentKey: overrides.componentKey ?? null,
    name: overrides.name ?? null,
    computeTargetId: overrides.computeTargetId,
    packId: overrides.packId ?? null,
    contentHash: overrides.contentHash ?? null,
    lastSeenAt:
      "lastSeenAt" in overrides
        ? (overrides.lastSeenAt ?? null)
        : DEFAULT_LAST_SEEN_AT,
  };
}

export function makeRollup(overrides: {
  agentComponentId: string | null;
  sessionId?: string;
  invocationCount?: number;
  errorCount?: number;
  componentKind?: string;
  componentKey?: string;
  componentVersionHash?: string;
}): UsageRollup {
  return {
    agentComponentId: overrides.agentComponentId,
    componentKind: overrides.componentKind ?? null,
    componentKey: overrides.componentKey ?? null,
    agentSessionId: overrides.sessionId ?? `session-${sessionIdCounter++}`,
    gitBranch: "",
    harness: null,
    componentVersionHash: overrides.componentVersionHash ?? null,
    definitionVersionId: null,
    _sum: {
      invocationCount: overrides.invocationCount ?? null,
      errorCount: overrides.errorCount ?? null,
    },
    _max: { lastInvokedAt: null },
  };
}

export function makeOrphanUsage(overrides: {
  agentSessionId: string;
  componentKind: string;
  componentKey: string;
  invocationCount: number;
  errorCount?: number;
  componentVersionHash?: string;
  lastInvokedAt?: Date;
}): OrphanUsageFixture {
  return {
    agentSessionId: overrides.agentSessionId,
    componentKind: overrides.componentKind,
    componentKey: overrides.componentKey,
    invocationCount: overrides.invocationCount,
    errorCount: overrides.errorCount ?? 0,
    componentVersionHash: overrides.componentVersionHash ?? null,
    lastInvokedAt: overrides.lastInvokedAt ?? null,
  };
}

export function makeChildUsageRow(overrides: {
  agentSessionId: string;
  componentKind?: string;
  componentKey: string;
  invocationCount: number;
  errorCount?: number;
}): ChildUsageRow {
  return {
    agentSessionId: overrides.agentSessionId,
    agentComponentId: null,
    componentKind: overrides.componentKind ?? "command",
    componentKey: overrides.componentKey,
    invocationCount: overrides.invocationCount,
    errorCount: overrides.errorCount ?? 0,
    lastInvokedAt: null,
  };
}

export function listQuery(overrides: Record<string, unknown> = {}) {
  return { limit: 200, offset: 0, ...overrides };
}

export function buildPopulationDb(fixtures: PopulationFixtures): PopulationDb {
  const inventory = fixtures.inventory ?? [];
  const orphanUsage = fixtures.orphanUsage ?? [];
  const findMany = vi
    .fn()
    .mockImplementation((args?: { where?: WhereClause; take?: number }) =>
      Promise.resolve(
        takeRows(
          sortByRecency(
            filterInventoryForFindMany(inventory, args?.where),
            (row) => row.lastSeenAt
          ),
          args?.take
        ).map(toSelectedInventoryRow)
      )
    );
  const inventoryGroupBy = vi.fn().mockResolvedValue([]);
  const groupBy = vi.fn().mockImplementation(
    (args?: {
      by?: string[];
      where?: {
        AND?: WhereClause[];
        agentComponentId?: unknown;
        componentKind?: { in?: string[] };
        OR?: UsageSearchOr;
      };
      take?: number;
    }) => {
      if (isOrphanUsageRead(args?.where)) {
        return Promise.resolve(resolveOrphanUsageGroupBy(orphanUsage, args));
      }
      const idFilter = args?.where?.agentComponentId as
        | { in?: string[] }
        | undefined;
      const kindIn = args?.where?.componentKind?.in;
      let rows = (fixtures.rollups ?? []).map((row) =>
        withUsageIdentity(row, inventory)
      );
      if (kindIn) {
        rows = rows.filter(
          (row) =>
            row.componentKind === null || kindIn.includes(row.componentKind)
        );
      }
      rows = rows.filter((row) => matchesUsageSearchOr(row, args?.where?.OR));
      if (fixtures.deliverUnjoinedRollups || !idFilter?.in) {
        return Promise.resolve(rows);
      }
      return Promise.resolve(
        rows.filter(
          (row) =>
            row.agentComponentId !== null &&
            idFilter.in?.includes(row.agentComponentId)
        )
      );
    }
  );
  const childUsageWithIds = (fixtures.childUsage ?? []).map((row, index) => ({
    ...row,
    id: `child-usage-${index}`,
  }));
  const usageFindMany = vi
    .fn()
    .mockImplementation((args?: { where?: WhereClause; take?: number }) => {
      const where = args?.where ?? {};
      if (isOrphanUsageRead(where)) {
        return Promise.resolve(
          takeRows(
            sortByRecency(
              orphanUsage.filter((row) => matchesOrphanWhere(row, where)),
              (row) => row.lastInvokedAt
            ),
            args?.take
          ).map((row) => ({
            ...row,
            harness: null,
            firstInvokedAt: null,
            gitBranch: "",
            definitionVersionId: null,
          }))
        );
      }
      return Promise.resolve(
        takeRows(
          sortByRecency(childUsageWithIds, (row) => row.lastInvokedAt),
          args?.take
        )
      );
    });

  return {
    db: {
      agentComponent: { findMany, groupBy: inventoryGroupBy },
      agentComponentSessionUsage: { groupBy, findMany: usageFindMany },
      agentComponentVersion: { findMany: vi.fn().mockResolvedValue([]) },
      definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
      sessionDefinitionWrite: { findMany: vi.fn().mockResolvedValue([]) },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue(
          (fixtures.sessionLocCost ?? []).map((row) => ({
            ...row,
            locSource: null,
            repositoryFullName: null,
            branch: null,
          }))
        ),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    },
    findMany,
    inventoryGroupBy,
    groupBy,
    usageFindMany,
  };
}

const DEFAULT_LAST_SEEN_AT = new Date("2026-01-10T00:00:00.000Z");

function filterInventoryForFindMany(
  inventory: InventoryFixture[],
  where?: Record<string, unknown>
): InventoryFixture[] {
  if (!where) {
    return inventory;
  }
  const and = where.AND;
  const scoped = Array.isArray(and)
    ? and.reduce<InventoryFixture[]>(
        (rows, clause) =>
          filterInventoryForFindMany(rows, clause as Record<string, unknown>),
        inventory
      )
    : inventory;
  const packIdFilter = where.packId as { in?: string[] } | undefined;
  const kindFilter = where.componentKind as { in?: string[] } | undefined;
  const keyFilter = where.componentKey as { not?: null } | undefined;
  const organizationId = where.organizationId as string | undefined;
  return scoped.filter((row) => {
    if (organizationId !== undefined && row.organizationId !== organizationId) {
      return false;
    }
    if (
      packIdFilter?.in &&
      !(row.packId && packIdFilter.in.includes(row.packId))
    ) {
      return false;
    }
    if (kindFilter?.in && !kindFilter.in.includes(row.componentKind)) {
      return false;
    }
    if (keyFilter?.not === null && row.componentKey === null) {
      return false;
    }
    return true;
  });
}

function withUsageIdentity(
  row: UsageRollup,
  inventory: InventoryFixture[]
): UsageRollup {
  if (row.componentKind !== null || row.agentComponentId === null) {
    return row;
  }
  const owner = inventory.find((item) => item.id === row.agentComponentId);
  if (!owner) {
    return row;
  }
  return {
    ...row,
    componentKind: owner.componentKind,
    componentKey: owner.componentKey,
  };
}

function toSelectedInventoryRow(row: InventoryFixture) {
  return {
    ...row,
    externalComponentId: `${row.componentKind}::${row.componentKey ?? ""}`,
    harness: null,
    sourceUrl: null,
    installPath: null,
    scope: null,
    projectPath: null,
    metadata: null,
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    computeTarget: { id: row.computeTargetId, userId: "user-1" },
  };
}

export function reportedOrgFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "c-create-branch-artifact",
        componentKind: "mcp",
        componentKey: "mcp__closedloop__create_branch_artifact",
        name: "mcp__closedloop__create_branch_artifact",
        computeTargetId: TARGET_1,
      }),
      makeInventoryRow({
        id: "c-add-comment",
        componentKind: "command",
        componentKey: "_add_comment_to_issue",
        name: "_add_comment_to_issue",
        computeTargetId: TARGET_1,
      }),
      makeInventoryRow({
        id: "c-subagent-1",
        componentKind: "subagent",
        componentKey: "Claude subagent a1b2c3d4",
        name: "Claude subagent a1b2c3d4",
        computeTargetId: TARGET_1,
      }),
      makeInventoryRow({
        id: "c-subagent-2",
        componentKind: "subagent",
        componentKey: "Claude subagent deadbeef",
        name: "Claude subagent deadbeef",
        computeTargetId: TARGET_2,
      }),
      makeInventoryRow({
        id: "c-subagent-3",
        componentKind: "subagent",
        componentKey: "Claude subagent 0f0f0f0f",
        name: "Claude subagent 0f0f0f0f",
        computeTargetId: TARGET_3,
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "c-add-comment",
        sessionId: "s-cmd",
        invocationCount: 1,
        errorCount: 0,
      }),
    ],
    orphanUsage: [
      makeOrphanUsage({
        agentSessionId: "s-mcp-1",
        componentKind: "mcp",
        componentKey: "mcp__closedloop__create_branch_artifact",
        invocationCount: 2,
        errorCount: 1,
      }),
      makeOrphanUsage({
        agentSessionId: "s-mcp-2",
        componentKind: "mcp",
        componentKey: "mcp__closedloop__create_branch_artifact",
        invocationCount: 1,
      }),
      makeOrphanUsage({
        agentSessionId: "s-skill",
        componentKind: "skill",
        componentKey: "usage-only-skill",
        invocationCount: 7,
      }),
    ],
  };
}

export function multiVersionFamilyFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "c-build-v1",
        componentKind: "command",
        componentKey: "build",
        name: "build",
        computeTargetId: TARGET_1,
        contentHash: "hash-build-v1",
      }),
      makeInventoryRow({
        id: "c-build-v2",
        componentKind: "command",
        componentKey: "build",
        name: "build",
        computeTargetId: TARGET_2,
        contentHash: "hash-build-v2",
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "c-build-v1",
        sessionId: "s-build-v1",
        invocationCount: 5,
        errorCount: 0,
        componentVersionHash: "hash-build-v1",
      }),
      makeRollup({
        agentComponentId: "c-build-v2",
        sessionId: "s-build-v2",
        invocationCount: 3,
        errorCount: 0,
        componentVersionHash: "hash-build-v2",
      }),
    ],
  };
}

export function mismatchedFkKindFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "c-review-skill",
        componentKind: "skill",
        componentKey: "review",
        name: "review",
        computeTargetId: TARGET_1,
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "c-review-skill",
        sessionId: "s-skill-review",
        invocationCount: 4,
        errorCount: 0,
        componentKind: "skill",
        componentKey: "review",
      }),
      makeRollup({
        agentComponentId: "c-review-skill",
        sessionId: "s-cmd-deploy",
        invocationCount: 9,
        errorCount: 0,
        componentKind: "command",
        componentKey: "deploy",
      }),
    ],
  };
}

export function mismatchedFkSearchFixtures(): PopulationFixtures {
  return {
    inventory: [
      makeInventoryRow({
        id: "c-review-skill",
        componentKind: "skill",
        componentKey: "code-audit",
        name: "Review helper",
        computeTargetId: TARGET_1,
      }),
    ],
    rollups: [
      makeRollup({
        agentComponentId: "c-review-skill",
        sessionId: "s-skill-review",
        invocationCount: 4,
        errorCount: 0,
        componentKind: "skill",
        componentKey: "code-audit",
      }),
      makeRollup({
        agentComponentId: "c-review-skill",
        sessionId: "s-skill-deploy",
        invocationCount: 9,
        errorCount: 0,
        componentKind: "skill",
        componentKey: "deploy",
      }),
    ],
  };
}
