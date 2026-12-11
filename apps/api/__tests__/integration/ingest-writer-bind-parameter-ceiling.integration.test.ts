import { randomUUID } from "node:crypto";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { persistSessionActivitySegments } from "../../app/agent-sessions/service/activity-segment-persistence";
import { persistSessionComponentUsage } from "../../app/agent-sessions/service/component-usage";
import {
  syncedActivitySegmentRowSchema,
  syncedComponentUsageSchema,
} from "../../lib/desktop-agent-sessions-schema";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();
const FOREIGN_COMPUTE_TARGET_ID = randomUUID();
const USAGE_SESSION_ID = randomUUID();
const PRUNE_SESSION_ID = randomUUID();
const SEGMENT_SESSION_ID = randomUUID();
const BRANCH_FANOUT_SESSION_ID = randomUUID();
const INVENTORY_SESSION_ID = randomUUID();

const SESSION_IDS = [
  USAGE_SESSION_ID,
  PRUNE_SESSION_ID,
  SEGMENT_SESSION_ID,
  BRANCH_FANOUT_SESSION_ID,
  INVENTORY_SESSION_ID,
] as const;

const USAGE_SESSION_IDS = [
  USAGE_SESSION_ID,
  PRUNE_SESSION_ID,
  BRANCH_FANOUT_SESSION_ID,
  INVENTORY_SESSION_ID,
] as const;

const POSTGRES_MAX_RAW_BIND_PARAMETERS = 65_535;

const PRISMA_MAX_BUILT_BIND_PARAMETERS = 32_767;

const COMPONENT_USAGE_BIND_PARAMETERS_PER_ROW = 13;

const OVER_CEILING_USAGE_ROWS = 5200;

const PRUNE_BIND_PARAMETERS_PER_GROUP = 3;
const OVER_CEILING_PRUNE_ROWS = 22_000;

const OVER_CEILING_BRANCH_COUNT = 34_000;

const OVER_CEILING_INVENTORY_ROWS = 17_000;
const PRE_ISS_8391_INVENTORY_BIND_PARAMETERS_PER_PAIR = 2;

const OVER_CEILING_SEGMENT_ROWS = 7400;

const TRANSACTION_TIMEOUT_MS = 12_000;

function usageKey(index: number): string {
  return `iss8062-component-${String(index).padStart(6, "0")}`;
}

function usageSession(
  rowCount: number,
  gitBranch: string | null = null
): SyncedAgentSession {
  return {
    components: Array.from({ length: rowCount }, (_, index) =>
      syncedComponentUsageSchema.parse({
        componentKind: "skill",
        componentKey: usageKey(index),
        invocations: index + 1,
        errorCount: 0,
        gitBranch,
      })
    ),
  } as SyncedAgentSession;
}

function branchName(index: number): string {
  return `feat/iss8062-branch-${String(index).padStart(6, "0")}`;
}

function inventoryExternalId(index: number): string {
  return `iss8062-ext-${String(index).padStart(6, "0")}`;
}

function foreignOnlyInventoryExternalId(): string {
  return "iss8062-foreign-only-ext";
}

function branchFanoutSession(
  componentKey: string,
  branches: readonly string[]
): SyncedAgentSession {
  return {
    components: branches.map((gitBranch, index) =>
      syncedComponentUsageSchema.parse({
        componentKind: AgentComponentKind.Skill,
        componentKey,
        errorCount: 0,
        externalComponentId: inventoryExternalId(0),
        gitBranch,
        invocations: index + 1,
      })
    ),
  } as SyncedAgentSession;
}

function inventoryUsageSession(rowCount: number): SyncedAgentSession {
  return {
    components: [
      ...Array.from({ length: rowCount }, (_, index) =>
        syncedComponentUsageSchema.parse({
          componentKind: AgentComponentKind.Skill,
          componentKey: usageKey(index),
          errorCount: 0,
          externalComponentId: inventoryExternalId(index),
          invocations: index + 1,
        })
      ),
      syncedComponentUsageSchema.parse({
        componentKind: AgentComponentKind.Skill,
        componentKey: "foreign-only-component",
        errorCount: 0,
        externalComponentId: foreignOnlyInventoryExternalId(),
        invocations: rowCount + 1,
      }),
    ],
  } as SyncedAgentSession;
}

function segmentSession(rowCount: number): SyncedAgentSession {
  return {
    activitySegmentRows: Array.from({ length: rowCount }, (_, index) =>
      syncedActivitySegmentRowSchema.parse({
        phase: "other",
        startMs: index * 10,
        endMs: index * 10 + 5,
        confidence: 0.5,
        evidenceLayers: [],
        version: 1,
      })
    ),
  } as SyncedAgentSession;
}

beforeAll(async () => {
  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: ORG_ID,
        clerkId: `clerk_org_${ORG_ID}`,
        name: "ISS-8062 bind-parameter org",
        slug: `iss8062-${ORG_ID}`,
      },
      select: { id: true },
    });
    await db.user.create({
      data: {
        id: USER_ID,
        organizationId: ORG_ID,
        clerkId: `clerk_user_${USER_ID}`,
        email: "iss8062@example.com",
      },
      select: { id: true },
    });
    await db.computeTarget.create({
      data: {
        id: COMPUTE_TARGET_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
        machineName: "iss8062-machine",
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.computeTarget.create({
      data: {
        id: FOREIGN_COMPUTE_TARGET_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
        machineName: "iss8062-foreign-machine",
        platform: "darwin",
      },
      select: { id: true },
    });
    for (const sessionId of SESSION_IDS) {
      await db.artifact.create({
        data: {
          id: sessionId,
          organizationId: ORG_ID,
          type: "SESSION",
          name: `ISS-8062 session ${sessionId.slice(0, 8)}`,
          slug: `iss8062-session-${sessionId.slice(0, 8)}`,
          status: "active",
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId: ORG_ID,
          artifactId: sessionId,
          computeTargetId: COMPUTE_TARGET_ID,
          externalSessionId: `ext-${sessionId}`,
          harness: "claude",
          sessionStartedAt: new Date("2026-01-01T00:00:00Z"),
          sessionUpdatedAt: new Date("2026-01-01T01:00:00Z"),
          lastActivityAt: new Date("2026-01-01T01:00:00Z"),
        },
        select: { artifactId: true },
      });
    }

    await db.agentComponent.createMany({
      data: Array.from({ length: OVER_CEILING_INVENTORY_ROWS }, (_, index) => ({
        componentKind: AgentComponentKind.Skill,
        computeTargetId: COMPUTE_TARGET_ID,
        externalComponentId: inventoryExternalId(index),
        organizationId: ORG_ID,
      })),
    });
    await db.agentComponent.createMany({
      data: [
        {
          componentKind: AgentComponentKind.Skill,
          computeTargetId: FOREIGN_COMPUTE_TARGET_ID,
          externalComponentId: inventoryExternalId(0),
          organizationId: ORG_ID,
        },
        {
          componentKind: AgentComponentKind.Skill,
          computeTargetId: FOREIGN_COMPUTE_TARGET_ID,
          externalComponentId: inventoryExternalId(
            OVER_CEILING_INVENTORY_ROWS - 1
          ),
          organizationId: ORG_ID,
        },
        {
          componentKind: AgentComponentKind.Skill,
          computeTargetId: FOREIGN_COMPUTE_TARGET_ID,
          externalComponentId: foreignOnlyInventoryExternalId(),
          organizationId: ORG_ID,
        },
      ],
    });
  });
});

afterAll(async () => {
  await withDb(async (db) => {
    await db.agentComponentSessionUsage.deleteMany({
      where: { agentSessionId: { in: [...USAGE_SESSION_IDS] } },
    });
    await db.agentSessionActivitySegment.deleteMany({
      where: { agentSessionId: SEGMENT_SESSION_ID },
    });
    await db.sessionDetail.deleteMany({
      where: { artifactId: { in: [...SESSION_IDS] } },
    });
    await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
    await db.agentComponent.deleteMany({ where: { organizationId: ORG_ID } });
    await db.computeTarget.deleteMany({ where: { organizationId: ORG_ID } });
    await db.user.deleteMany({ where: { organizationId: ORG_ID } });
    await db.organization.deleteMany({ where: { id: ORG_ID } });
  });
});

describeIfDb("ISS-8062 ingest writers past the bind-parameter ceiling", () => {
  it("component usage: the fixture actually exceeds one statement's parameter budget", () => {
    expect(
      OVER_CEILING_USAGE_ROWS * COMPONENT_USAGE_BIND_PARAMETERS_PER_ROW
    ).toBeGreaterThan(POSTGRES_MAX_RAW_BIND_PARAMETERS);
  });

  it("component usage: persists every row past the ceiling, tail included", async () => {
    await withDb.tx(
      async (tx) => {
        await persistSessionComponentUsage(
          tx,
          COMPUTE_TARGET_ID,
          USAGE_SESSION_ID,
          usageSession(OVER_CEILING_USAGE_ROWS)
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const persisted = await withDb((db) =>
      db.agentComponentSessionUsage.count({
        where: { agentSessionId: USAGE_SESSION_ID },
      })
    );
    expect(persisted).toBe(OVER_CEILING_USAGE_ROWS);

    const edges = await withDb((db) =>
      db.agentComponentSessionUsage.findMany({
        where: {
          agentSessionId: USAGE_SESSION_ID,
          componentKey: {
            in: [usageKey(0), usageKey(OVER_CEILING_USAGE_ROWS - 1)],
          },
        },
        select: { componentKey: true, invocationCount: true },
        orderBy: { componentKey: "asc" },
      })
    );
    expect(edges).toEqual([
      { componentKey: usageKey(0), invocationCount: 1 },
      {
        componentKey: usageKey(OVER_CEILING_USAGE_ROWS - 1),
        invocationCount: OVER_CEILING_USAGE_ROWS,
      },
    ]);
  });

  it("component usage: a re-sync of the same over-ceiling payload stays idempotent", async () => {
    await withDb.tx(
      async (tx) => {
        await persistSessionComponentUsage(
          tx,
          COMPUTE_TARGET_ID,
          USAGE_SESSION_ID,
          usageSession(OVER_CEILING_USAGE_ROWS)
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const persisted = await withDb((db) =>
      db.agentComponentSessionUsage.count({
        where: { agentSessionId: USAGE_SESSION_ID },
      })
    );
    expect(persisted).toBe(OVER_CEILING_USAGE_ROWS);
  });

  it("component usage: the branch-bucket prune fixture exceeds its own parameter budget", () => {
    expect(
      OVER_CEILING_PRUNE_ROWS * PRUNE_BIND_PARAMETERS_PER_GROUP
    ).toBeGreaterThan(PRISMA_MAX_BUILT_BIND_PARAMETERS);
  });

  it("component usage: the one-group and inventory fixtures exceed the built-statement budget", () => {
    expect(OVER_CEILING_BRANCH_COUNT).toBeGreaterThan(
      PRISMA_MAX_BUILT_BIND_PARAMETERS
    );
    expect(
      OVER_CEILING_INVENTORY_ROWS *
        PRE_ISS_8391_INVENTORY_BIND_PARAMETERS_PER_PAIR
    ).toBeGreaterThan(PRISMA_MAX_BUILT_BIND_PARAMETERS);
  });

  it("component usage: prunes stale branch buckets past the ceiling, all of them", async () => {
    for (const branch of ["feat/a", "feat/b"]) {
      await withDb.tx(
        async (tx) => {
          await persistSessionComponentUsage(
            tx,
            COMPUTE_TARGET_ID,
            PRUNE_SESSION_ID,
            usageSession(OVER_CEILING_PRUNE_ROWS, branch)
          );
        },
        { timeout: TRANSACTION_TIMEOUT_MS }
      );
    }

    const byBranch = await withDb((db) =>
      db.agentComponentSessionUsage.groupBy({
        by: ["gitBranch"],
        where: { agentSessionId: PRUNE_SESSION_ID },
        _count: { _all: true },
      })
    );
    expect(byBranch).toEqual([
      { gitBranch: "feat/b", _count: { _all: OVER_CEILING_PRUNE_ROWS } },
    ]);
  });

  it("component usage: prunes one component's stale bucket when that component alone carries more branches than the ceiling", async () => {
    const staleBranch = "feat/iss8062-stale";
    const componentKey = usageKey(0);
    await withDb.tx(
      async (tx) => {
        await persistSessionComponentUsage(
          tx,
          COMPUTE_TARGET_ID,
          BRANCH_FANOUT_SESSION_ID,
          branchFanoutSession(componentKey, [staleBranch])
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const branches = Array.from(
      { length: OVER_CEILING_BRANCH_COUNT },
      (_, index) => branchName(index)
    );
    await withDb.tx(
      async (tx) => {
        await persistSessionComponentUsage(
          tx,
          COMPUTE_TARGET_ID,
          BRANCH_FANOUT_SESSION_ID,
          branchFanoutSession(componentKey, branches)
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const persisted = await withDb((db) =>
      db.agentComponentSessionUsage.count({
        where: { agentSessionId: BRANCH_FANOUT_SESSION_ID },
      })
    );
    expect(persisted).toBe(OVER_CEILING_BRANCH_COUNT);

    const stale = await withDb((db) =>
      db.agentComponentSessionUsage.count({
        where: {
          agentSessionId: BRANCH_FANOUT_SESSION_ID,
          gitBranch: staleBranch,
        },
      })
    );
    expect(stale).toBe(0);

    const edges = await withDb((db) =>
      db.agentComponentSessionUsage.findMany({
        where: {
          agentSessionId: BRANCH_FANOUT_SESSION_ID,
          gitBranch: {
            in: [branchName(0), branchName(OVER_CEILING_BRANCH_COUNT - 1)],
          },
        },
        select: { gitBranch: true, agentComponent: true },
        orderBy: { gitBranch: "asc" },
      })
    );
    expect(
      edges.map((row) => ({
        externalComponentId: row.agentComponent?.externalComponentId ?? null,
        gitBranch: row.gitBranch,
      }))
    ).toEqual([
      {
        externalComponentId: inventoryExternalId(0),
        gitBranch: branchName(0),
      },
      {
        externalComponentId: inventoryExternalId(0),
        gitBranch: branchName(OVER_CEILING_BRANCH_COUNT - 1),
      },
    ]);
  });

  it("component usage: resolves the inventory FK for more distinct component ids than one statement can bind", async () => {
    await withDb.tx(
      async (tx) => {
        await persistSessionComponentUsage(
          tx,
          COMPUTE_TARGET_ID,
          INVENTORY_SESSION_ID,
          inventoryUsageSession(OVER_CEILING_INVENTORY_ROWS)
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const resolved = await withDb((db) =>
      db.agentComponentSessionUsage.count({
        where: {
          agentComponentId: { not: null },
          agentSessionId: INVENTORY_SESSION_ID,
        },
      })
    );
    expect(resolved).toBe(OVER_CEILING_INVENTORY_ROWS);

    const foreignOnly = await withDb((db) =>
      db.agentComponentSessionUsage.findUnique({
        where: {
          agentSessionId_componentKind_componentKey_gitBranch: {
            agentSessionId: INVENTORY_SESSION_ID,
            componentKind: AgentComponentKind.Skill,
            componentKey: "foreign-only-component",
            gitBranch: "",
          },
        },
        select: { agentComponentId: true },
      })
    );
    expect(foreignOnly?.agentComponentId).toBeNull();

    const edges = await withDb((db) =>
      db.agentComponentSessionUsage.findMany({
        where: {
          agentSessionId: INVENTORY_SESSION_ID,
          componentKey: {
            in: [usageKey(0), usageKey(OVER_CEILING_INVENTORY_ROWS - 1)],
          },
        },
        select: {
          componentKey: true,
          agentComponent: {
            select: { computeTargetId: true, externalComponentId: true },
          },
        },
        orderBy: { componentKey: "asc" },
      })
    );
    expect(
      edges.map((row) => ({
        computeTargetId: row.agentComponent?.computeTargetId ?? null,
        componentKey: row.componentKey,
        externalComponentId: row.agentComponent?.externalComponentId ?? null,
      }))
    ).toEqual([
      {
        computeTargetId: COMPUTE_TARGET_ID,
        componentKey: usageKey(0),
        externalComponentId: inventoryExternalId(0),
      },
      {
        computeTargetId: COMPUTE_TARGET_ID,
        componentKey: usageKey(OVER_CEILING_INVENTORY_ROWS - 1),
        externalComponentId: inventoryExternalId(
          OVER_CEILING_INVENTORY_ROWS - 1
        ),
      },
    ]);
  });

  it("activity segments: persists every row past the predicted break point", async () => {
    await withDb.tx(
      async (tx) => {
        await persistSessionActivitySegments(
          tx,
          SEGMENT_SESSION_ID,
          ORG_ID,
          segmentSession(OVER_CEILING_SEGMENT_ROWS)
        );
      },
      { timeout: TRANSACTION_TIMEOUT_MS }
    );

    const persisted = await withDb((db) =>
      db.agentSessionActivitySegment.count({
        where: { agentSessionId: SEGMENT_SESSION_ID },
      })
    );
    expect(persisted).toBe(OVER_CEILING_SEGMENT_ROWS);

    const edges = await withDb((db) =>
      db.agentSessionActivitySegment.findMany({
        where: {
          agentSessionId: SEGMENT_SESSION_ID,
          startMs: { in: [0n, BigInt((OVER_CEILING_SEGMENT_ROWS - 1) * 10)] },
        },
        select: { startMs: true, endMs: true },
        orderBy: { startMs: "asc" },
      })
    );
    expect(edges).toEqual([
      { startMs: 0n, endMs: 5n },
      {
        startMs: BigInt((OVER_CEILING_SEGMENT_ROWS - 1) * 10),
        endMs: BigInt((OVER_CEILING_SEGMENT_ROWS - 1) * 10 + 5),
      },
    ]);
  });
});
