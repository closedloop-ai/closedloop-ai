import { HarnessType } from "@repo/api/src/types/compute-target";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildAgentSessionDbMock,
  installDb,
  SessionReadStatement,
  sessionReadStatementOf,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  answerSessionSummaryStatement,
  type SessionSummarySqlFixtures,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { isOwnerSumsQuery } from "@/__tests__/support/agent-sessions/usage-owner-groups.test-mocks";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "@/lib/session-pr-links-chunking";
import { agentSessionsService } from "../service";
import type { SessionUsageInput } from "./records";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const START = "2026-07-08T00:00:00.000Z";
const END = "2026-07-14T23:59:59.999Z";
const LINKED_SESSION_ID = "session-1";
const LINK_TARGET_ID = "branch-1";
const LINK_PROJECT_ID = "project-1";
const LINK_PROJECT_NAME = "Acme";

const POPULATION_READ = "sessionDetail.findMany(select.artifactId)";
const populationReadSchema = z.object({
  select: z.object({ artifactId: z.literal(true) }).strict(),
});
const sessionScopedReadSchema = z.object({
  where: z.object({ session: z.object({ is: z.unknown().optional() }) }),
});
const OWNER_SUMS_READ = "$queryRaw(owner sums)";
const PROJECT_FACET_READ = "$queryRaw(project facet)";
const PROJECT_FACET_SELECT = 'AS "projectName"';
const ATTRIBUTION_LINKS_READ = `$queryRaw(${SessionReadStatement.AttributionLinks})`;
const ATTRIBUTION_SESSIONS_READ = `$queryRaw(${SessionReadStatement.AttributionSessions})`;
const composedSqlSchema = z.object({ sql: z.string() });
const SIBLING_FIRST_READS = [
  ATTRIBUTION_LINKS_READ,
  PROJECT_FACET_READ,
  OWNER_SUMS_READ,
];
const SECOND_STAGE_READS = [ATTRIBUTION_SESSIONS_READ, "artifact.findMany"];
const SIBLING_PATH_READS = new Set([
  ...SIBLING_FIRST_READS,
  ...SECOND_STAGE_READS,
]);

type GatedRead = { key: string; release: () => void };

const pending: GatedRead[] = [];

const dispatchedKeys: string[] = [];

const queryRawStatements: { key: string; sql: unknown }[] = [];

const SUMMARY_FIXTURES: SessionSummarySqlFixtures = {
  totals: {
    _count: { _all: 10 },
    _sum: {
      inputTokens: 100,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    },
    _min: { sessionStartedAt: new Date(START) },
    _max: { sessionStartedAt: new Date(END) },
  },
};

function gateReads(
  db: Record<string, unknown>,
  path = ""
): Record<string, unknown> {
  const gated: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(db)) {
    const readKey = path ? `${path}.${key}` : key;
    if (typeof value === "function") {
      const original = value as (...args: unknown[]) => unknown;
      gated[key] = (...args: unknown[]) =>
        new Promise((resolve, reject) => {
          const gatedKey = gatedReadKey(readKey, args[0]);
          dispatchedKeys.push(gatedKey);
          if (readKey === "$queryRaw") {
            queryRawStatements.push({ key: gatedKey, sql: args[0] });
          }
          pending.push({
            key: gatedKey,
            release: () => {
              Promise.resolve(original(...args)).then(resolve, reject);
            },
          });
        });
      continue;
    }
    if (value && typeof value === "object") {
      gated[key] = gateReads(value as Record<string, unknown>, readKey);
      continue;
    }
    gated[key] = value;
  }
  return gated;
}

async function collectFanoutWaves(
  filters: SessionUsageInput["filters"] = {}
): Promise<{
  waves: number[];
  totalReads: number;
  summary: Awaited<ReturnType<typeof agentSessionsService.getUsageSummary>>;
}> {
  let settled = false;
  const read = startUsageRead(() => {
    settled = true;
  }, filters);

  const waves: number[] = [];
  let totalReads = 0;
  let turns = 0;
  while (!settled) {
    turns += 1;
    assertProgress(turns);
    await nextTurn();
    if (pending.length === 0) {
      continue;
    }
    waves.push(pending.length);
    totalReads += pending.length;
    for (const gated of pending.splice(0, pending.length)) {
      gated.release();
    }
  }
  return { waves, totalReads, summary: await read };
}

function installGatedDb({
  linked,
  assigneeIds = [],
  mergedRowCount = 0,
}: {
  linked: boolean;
  assigneeIds?: readonly string[];
  mergedRowCount?: number;
}) {
  const fixtures: SessionSummarySqlFixtures = {
    ...SUMMARY_FIXTURES,
    mergedCanonicals: mergedCanonicalRows(mergedRowCount),
  };
  installDb({
    sessionDetail: buildAgentSessionDbMock(),
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
    user: {
      findMany: vi.fn().mockResolvedValue(assigneeIds.map(ownerUserRow)),
    },
    loop: { findMany: vi.fn().mockResolvedValue([]) },
    artifact: {
      findMany: vi.fn().mockResolvedValue(linked ? [targetRow()] : []),
    },
    $queryRaw: vi.fn((sql: unknown) => {
      if (isOwnerSumsQuery(sql)) {
        return Promise.resolve(assigneeIds.map(ownerSumsRow));
      }
      const attributionRead = sessionReadStatementOf(sql);
      if (attributionRead === SessionReadStatement.AttributionLinks) {
        return Promise.resolve(linked ? linkRows() : []);
      }
      if (attributionRead === SessionReadStatement.AttributionSessions) {
        return Promise.resolve(linked ? [attributionSessionRow()] : []);
      }
      return Promise.resolve(
        answerSessionSummaryStatement(fixtures, sql, () =>
          linked ? [projectCountRow()] : []
        )
      );
    }),
  });
  const composed = mocks.withDb((db: unknown) => db) as Record<string, unknown>;
  const gated = gateReads(composed);
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(gated)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(gated)
  );
}

describe("agentSessionsService.getUsageSummary — pooled-read fan-out bound (ISS-7598)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pending.length = 0;
    dispatchedKeys.length = 0;
    queryRawStatements.length = 0;
  });

  it("never has more than DB_FANOUT_MAX_CONCURRENCY reads in flight at once", async () => {
    installGatedDb({ linked: false });

    const { waves, totalReads, summary } = await collectFanoutWaves();

    const peak = Math.max(...waves);
    expect(peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
    expect(peak).toBe(DB_FANOUT_MAX_CONCURRENCY);
    expect(totalReads).toBeGreaterThan(DB_FANOUT_MAX_CONCURRENCY);
    expect(summary.totalSessions).toBe(10);
  }, 10_000);

  it("holds the bound while the sibling paths' second reads start", async () => {
    installGatedDb({ linked: true });

    const { widths, keysByTurn, summary } = await collectSaturatedTurns();

    const neverRan = [...SIBLING_PATH_READS].filter(
      (key) => !keysByTurn.some((keys) => keys.includes(key))
    );
    expect(neverRan).toEqual([]);

    const lastSecondStageTurn = Math.max(
      ...SECOND_STAGE_READS.map((key) =>
        keysByTurn.findIndex((keys) => keys.includes(key))
      )
    );
    expect(widths.slice(0, lastSecondStageTurn + 1)).toEqual(
      Array.from(
        { length: lastSecondStageTurn + 1 },
        () => DB_FANOUT_MAX_CONCURRENCY
      )
    );
    expect(Math.max(...widths)).toBe(DB_FANOUT_MAX_CONCURRENCY);

    expect(summary.byBranch?.map((branch) => branch.branchArtifactId)).toEqual([
      LINK_TARGET_ID,
    ]);
    expect(summary.byProject).toEqual([
      {
        projectId: LINK_PROJECT_ID,
        projectName: LINK_PROJECT_NAME,
        sessionCount: 1,
      },
    ]);
    expect(summary.totalSessions).toBe(10);
  }, 10_000);

  it("reads the Owner breakdown in one statement however many assignees the population has", async () => {
    const assigneeIds = Array.from(
      { length: DB_FANOUT_MAX_CONCURRENCY * 2 + 1 },
      (_, index) => `owner-${index}`
    );
    installGatedDb({ linked: false, assigneeIds });

    const { waves, summary } = await collectFanoutWaves();

    expect(Math.max(...waves)).toBe(DB_FANOUT_MAX_CONCURRENCY);
    expect(
      dispatchedKeys.filter(
        (key) => key === POPULATION_READ || key === OWNER_SUMS_READ
      )
    ).toEqual([OWNER_SUMS_READ]);
    expect(summary.byUser.map((owner) => owner.userId).sort()).toEqual(
      [...assigneeIds].sort()
    );
  }, 10_000);

  it("reads the Project facet and the Owner breakdown in one statement each, with no population read, when neither is filtered", async () => {
    installGatedDb({ linked: true, assigneeIds: ["owner-1"] });

    const { summary } = await collectFanoutWaves();

    expect(dispatchedKeys.filter((key) => key === POPULATION_READ)).toEqual([]);
    expect(dispatchedKeys.filter((key) => key === PROJECT_FACET_READ)).toEqual([
      PROJECT_FACET_READ,
    ]);
    expect(dispatchedKeys.filter((key) => key === OWNER_SUMS_READ)).toEqual([
      OWNER_SUMS_READ,
    ]);
    expect(summary.byProject).toEqual([
      {
        projectId: LINK_PROJECT_ID,
        projectName: LINK_PROJECT_NAME,
        sessionCount: 1,
      },
    ]);
    expect(summary.byUser.map((owner) => owner.userId)).toEqual(["owner-1"]);
  }, 10_000);

  it("aggregates each facet over its own population once the Owner facet is filtered", async () => {
    installGatedDb({ linked: true, assigneeIds: ["owner-1"] });
    await collectFanoutWaves();
    const unfiltered = [...queryRawStatements];

    queryRawStatements.length = 0;
    dispatchedKeys.length = 0;
    installGatedDb({ linked: true, assigneeIds: ["owner-1"] });
    await collectFanoutWaves({ userIds: ["owner-1"] });
    const filtered = [...queryRawStatements];

    expect(dispatchedKeys.filter((key) => key === POPULATION_READ)).toEqual([]);
    const statementsOf = (statements: typeof queryRawStatements, key: string) =>
      statements.filter((statement) => statement.key === key);
    expect(statementsOf(filtered, OWNER_SUMS_READ)).toHaveLength(1);
    expect(statementsOf(filtered, PROJECT_FACET_READ)).toHaveLength(1);
    expect(statementsOf(filtered, OWNER_SUMS_READ)).toEqual(
      statementsOf(unfiltered, OWNER_SUMS_READ)
    );
    expect(statementsOf(filtered, PROJECT_FACET_READ)).not.toEqual(
      statementsOf(unfiltered, PROJECT_FACET_READ)
    );
  }, 10_000);

  it("holds the bound across the three merged-row usage reads (ISS-12817)", async () => {
    installGatedDb({
      linked: false,
      mergedRowCount:
        LINK_BRANCH_QUERY_CHUNK_SIZE * DB_FANOUT_MAX_CONCURRENCY + 1,
    });

    const { waves } = await collectFanoutWaves({
      harnesses: [HarnessType.Claude],
      repositories: ["acme/web"],
    });

    expect(Math.max(...waves)).toBe(DB_FANOUT_MAX_CONCURRENCY);
    expect(extraUsageChunkReads()).toBe(3 * (DB_FANOUT_MAX_CONCURRENCY + 1));
  }, 10_000);
});

function mergedCanonicalRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    artifactId: `canonical-${index}`,
    billingMode: null,
    harness: HarnessType.Claude,
    repositoryFullName: "acme/web",
    assigneeId: null,
    priced: false,
  }));
}

function extraUsageChunkReads(): number {
  return queryRawStatements.filter((statement) => {
    const composed = composedSqlSchema.safeParse(statement.sql);
    return (
      composed.success &&
      composed.data.sql.includes("GROUP BY copy.canonical_copy_id")
    );
  }).length;
}

async function collectSaturatedTurns(): Promise<{
  widths: number[];
  keysByTurn: string[][];
  summary: Awaited<ReturnType<typeof agentSessionsService.getUsageSummary>>;
}> {
  let settled = false;
  const read = startUsageRead(() => {
    settled = true;
  });

  const keysByTurn: string[][] = [];
  let turns = 0;
  while (!settled) {
    turns += 1;
    assertProgress(turns);
    await nextTurn();
    if (pending.length === 0) {
      continue;
    }
    keysByTurn.push(pending.map((gated) => gated.key));
    const siblingIndex = pending.findIndex((gated) =>
      SIBLING_PATH_READS.has(gated.key)
    );
    const [released] = pending.splice(
      siblingIndex === -1 ? 0 : siblingIndex,
      1
    );
    released?.release();
  }
  return {
    widths: keysByTurn.map((keys) => keys.length),
    keysByTurn,
    summary: await read,
  };
}

function startUsageRead(
  onSettled: () => void,
  filters: SessionUsageInput["filters"] = {}
) {
  return agentSessionsService
    .getUsageSummary({
      organizationId: "org-1",
      filters: { startDate: START, endDate: END, ...filters },
    })
    .finally(onSettled);
}

function nextTurn(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function assertProgress(turns: number) {
  if (turns > 500) {
    throw new Error(
      "usage read never settled — a gated query was never dispatched or never released"
    );
  }
}

function linkRows() {
  return [
    {
      sourceId: LINKED_SESSION_ID,
      targetId: LINK_TARGET_ID,
      metadata: null,
    },
  ];
}

function attributionSessionRow() {
  return {
    artifactId: LINKED_SESSION_ID,
    inputTokens: 1n,
    outputTokens: 1n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    estimatedCost: 1,
    organizationId: "org-1",
  };
}

function targetRow() {
  return {
    id: LINK_TARGET_ID,
    organizationId: "org-1",
    branch: {
      branchName: `feat/${LINK_TARGET_ID}`,
      repository: { fullName: "acme/web" },
      currentPullRequestDetail: null,
    },
    pullRequestDetails: [],
  };
}

function projectCountRow() {
  return {
    projectId: LINK_PROJECT_ID,
    projectName: LINK_PROJECT_NAME,
    sessionCount: 1,
  };
}

function gatedReadKey(readKey: string, args: unknown): string {
  if (
    readKey === "sessionDetail.findMany" &&
    populationReadSchema.safeParse(args).success
  ) {
    return POPULATION_READ;
  }
  if (readKey === "artifact.findMany" && isSessionScopedArtifactRead(args)) {
    return POPULATION_READ;
  }
  if (readKey === "$queryRaw") {
    return queryRawKey(args);
  }
  return readKey;
}

function queryRawKey(sql: unknown): string {
  if (isOwnerSumsQuery(sql)) {
    return OWNER_SUMS_READ;
  }
  const sessionRead = sessionReadStatementOf(sql);
  if (
    sessionRead === SessionReadStatement.AttributionLinks ||
    sessionRead === SessionReadStatement.AttributionSessions
  ) {
    return `$queryRaw(${sessionRead})`;
  }
  const statement = sessionSummaryStatementOf(sql);
  if (statement !== null) {
    return `$queryRaw(${statement})`;
  }
  const composed = composedSqlSchema.safeParse(sql);
  if (composed.success && composed.data.sql.includes(PROJECT_FACET_SELECT)) {
    return PROJECT_FACET_READ;
  }
  return "$queryRaw";
}

function ownerSumsRow(assigneeId: string) {
  return {
    assigneeId,
    sessionCount: 1,
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 1,
  };
}

function ownerUserRow(id: string) {
  return {
    id,
    email: `${id}@example.test`,
    firstName: id,
    lastName: null,
    avatarUrl: null,
  };
}

function isSessionScopedArtifactRead(args: unknown): boolean {
  return sessionScopedReadSchema.safeParse(args).success;
}
