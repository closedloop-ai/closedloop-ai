import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type PrismaOrderBy, sortByPrismaOrderBy } from "./prisma-order-double";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (values: unknown[]) => ({ values }),
    TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" },
  },
  listByArtifactIds: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  Prisma: mocks.Prisma,
  withDb: mocks.withDb,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

vi.mock("../../agent-sessions/service/logical-session-fold", () => ({
  readCanonicalSessionIdById: (_organizationId: string, ids: string[]) =>
    Promise.resolve(new Map(ids.map((id) => [id, id]))),
  readOrgSessionCopyCanonicalIds: () => Promise.resolve(new Map()),
}));

import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-1";

const SESSION_COUNT = 2001;

const COHORT_CHUNK_SIZE = 5000;

const LOC_COST_CHUNK_SIZE = 1000;

const BATCHED_PEAK_IN_FLIGHT = 2;

function sessionId(index: number): string {
  return `session-${String(index).padStart(6, "0")}`;
}

const SESSION_IDS = Array.from({ length: SESSION_COUNT }, (_, i) =>
  sessionId(i + 1)
);

function cohortSessionRow(artifactId: string) {
  return {
    artifactId,
    linesAdded: 10,
    linesRemoved: 0,
    locSource: null,
    repositoryFullName: null,
    estimatedCost: 1,
    inputTokens: 0,
    outputTokens: 0,
    sessionStartedAt: new Date("2026-02-01T00:00:00.000Z"),
    artifact: { sourceLinks: [] },
  };
}

type SessionFindManyArgs = {
  where: { artifactId?: { in?: string[]; notIn?: string[] } };
  select?: { artifact?: unknown };
  take?: number;
};

function isCohortRead(args: SessionFindManyArgs): boolean {
  return (
    Boolean(args.select?.artifact) && args.where.artifactId?.in !== undefined
  );
}

type LaneProbe = {
  locCostChunks: string[][];
  cohortScans: string[][];
  peakInFlight: number;
};

type DbOverrides = {
  failLocCost?: boolean;
  failCohort?: boolean;
};

function createLaneTracker() {
  const probe: LaneProbe = {
    locCostChunks: [],
    cohortScans: [],
    peakInFlight: 0,
  };
  let laneInFlight = 0;

  const suspended = <TArgs, TResult>(
    resolve: (args: TArgs) => TResult,
    onEnter?: () => void,
    onExit?: () => void
  ) =>
    vi.fn(async (args: TArgs): Promise<TResult> => {
      onEnter?.();
      await Promise.resolve();
      onExit?.();
      return resolve(args);
    });

  const tracked = <TArgs, TResult>(resolve: (args: TArgs) => TResult) =>
    suspended(resolve);

  const sessionDetailFindMany = (overrides: DbOverrides) =>
    suspended(
      (args: SessionFindManyArgs) => {
        const ids = args.where.artifactId?.in ?? [];
        if (args.where.artifactId?.notIn !== undefined) {
          return [];
        }
        if (isCohortRead(args)) {
          probe.cohortScans.push(ids);
          if (overrides.failCohort) {
            throw new Error("cohort read failed");
          }
          return ids.map(cohortSessionRow);
        }
        probe.locCostChunks.push(ids);
        if (overrides.failLocCost) {
          throw new Error("loc/cost read failed");
        }
        return ids.map(cohortSessionRow);
      },
      () => {
        laneInFlight += 1;
        probe.peakInFlight = Math.max(probe.peakInFlight, laneInFlight);
      },
      () => {
        laneInFlight -= 1;
      }
    );

  const sortedTracked = <TRow extends Record<string, unknown>>(rows: TRow[]) =>
    tracked((args?: { orderBy?: PrismaOrderBy }) =>
      sortByPrismaOrderBy(rows, args?.orderBy)
    );

  return { probe, tracked, sortedTracked, sessionDetailFindMany };
}

const COMPONENT_KEY = "my-skill";
const DETAIL_SLUG = encodeComponentSlug(
  AgentComponentKind.Skill,
  COMPONENT_KEY,
  null
);
const INVENTORY_ID = "ac-1";

function inventoryRow() {
  return {
    id: INVENTORY_ID,
    organizationId: ORGANIZATION_ID,
    computeTargetId: "target-1",
    componentKind: AgentComponentKind.Skill,
    componentKey: COMPONENT_KEY,
    externalComponentId: `skill::${COMPONENT_KEY}`,
    harness: "claude",
    name: "My Skill",
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    description: null,
    metadata: null,
    content: "BODY",
    contentHash: null,
    resolvedState: "resolved",
    variantsTruncated: false,
    variantsTruncatedReason: null,
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
    computeTarget: { id: "target-1", userId: "user-1" },
  };
}

function orphanUsageRow(agentSessionId: string) {
  return {
    agentSessionId,
    invocationCount: 1,
    harness: "claude",
    gitBranch: "",
    definitionVersionId: null,
    firstInvokedAt: null,
    lastInvokedAt: null,
  };
}

function installDetailDb(overrides: DbOverrides = {}): LaneProbe {
  const { probe, tracked, sortedTracked, sessionDetailFindMany } =
    createLaneTracker();

  const db = {
    agentComponent: {
      findMany: sortedTracked([inventoryRow()]),
      groupBy: tracked(() => []),
    },
    agentComponentVersion: { findMany: tracked(() => []) },
    agentComponentSessionUsage: {
      findMany: tracked(() => SESSION_IDS.map(orphanUsageRow)),
      groupBy: tracked(() => []),
    },
    agentComponentInvocation: {
      findMany: tracked(() => []),
      groupBy: tracked(() => []),
    },
    artifactLink: { findMany: tracked(() => []) },
    definitionVersion: { findMany: tracked(() => []) },
    sourceOccurrence: { findMany: tracked(() => []) },
    user: { findMany: tracked(() => []) },
    computeTarget: { findMany: tracked(() => []) },
    sessionDetail: {
      findMany: sessionDetailFindMany(overrides),
      aggregate: tracked(() => ({
        _sum: {
          estimatedCost: null,
          inputTokens: null,
          outputTokens: null,
          linesAdded: null,
          linesRemoved: null,
        },
        _count: { _all: 0, estimatedCost: 0 },
        _min: { estimatedCost: null },
      })),
      groupBy: tracked(() => []),
    },
    $queryRaw: tracked(() => [{ unkeyableLoc: 0n, keyedLocs: [] }]),
  };

  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  return probe;
}

describe("ISS-9114 cohort scope batching — getDetailForOrg", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("folds LOC/cost and walks the cohort over the FULL session set, in separate lanes", async () => {
    const probe = installDetailDb();

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      DETAIL_SLUG
    );

    expect(detail?.computeTargetIds).toEqual(["target-1"]);
    expect(detail?.sessions).toBe(SESSION_COUNT);
    const coverage = cohortWalkCoverage(probe);
    expect(coverage.ids).toHaveLength(SESSION_COUNT);
    expect(coverage.distinctIds).toBe(SESSION_COUNT);
    expect(coverage.chunks).toBe(EXPECTED_COHORT_CHUNKS);

    const foldedIds = new Set(probe.locCostChunks.flat());
    expect(foldedIds.size).toBe(SESSION_COUNT);
    expect(probe.locCostChunks).toHaveLength(
      Math.ceil(SESSION_COUNT / LOC_COST_CHUNK_SIZE)
    );
    for (const id of SESSION_IDS) {
      expect(foldedIds.has(id)).toBe(true);
    }
  });

  it("issues the LOC/cost and cohort reads concurrently, not in turn", async () => {
    const probe = installDetailDb();

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      DETAIL_SLUG
    );

    expect(detail).not.toBeNull();
    expect(probe.peakInFlight).toBeGreaterThanOrEqual(BATCHED_PEAK_IN_FLIGHT);
  });

  it("absorbs a LOC/cost failure but not a cohort failure", async () => {
    installDetailDb({ failLocCost: true });

    const degraded = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      DETAIL_SLUG
    );

    expect(degraded?.computeTargetIds).toEqual(["target-1"]);
    expect(degraded?.sessions).toBe(SESSION_COUNT);
    expect(degraded?.locPerDollar ?? null).toBeNull();
    expect(degraded?.mergedPrsTruncated).toBe(false);

    installDetailDb({ failCohort: true });

    await expect(
      agentComponentsService.getDetailForOrg(ORGANIZATION_ID, DETAIL_SLUG)
    ).rejects.toThrow("cohort read failed");
  });
});

function cohortWalkCoverage(probe: LaneProbe): {
  ids: string[];
  distinctIds: number;
  chunks: number;
} {
  const ids = probe.cohortScans.flat();
  return {
    ids,
    distinctIds: new Set(ids).size,
    chunks: probe.cohortScans.length,
  };
}

const EXPECTED_COHORT_CHUNKS = Math.ceil(SESSION_COUNT / COHORT_CHUNK_SIZE);
