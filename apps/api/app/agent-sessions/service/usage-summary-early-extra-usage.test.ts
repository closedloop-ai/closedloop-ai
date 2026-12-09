import { AgentSessionUsageAttribution } from "@repo/api/src/types/agent-session-usage-attribution";
import { HarnessType } from "@repo/api/src/types/compute-target";
import { DB_ACQUISITION_BUDGET_MAX } from "@repo/database/pool-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  answerSessionSummaryStatement,
  type SessionSummarySqlFixtures,
  SessionSummaryStatement,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { isOwnerSumsQuery } from "@/__tests__/support/agent-sessions/usage-owner-groups.test-mocks";
import { createCountingPool } from "@/lib/__tests__/support/counting-pool";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "@/lib/session-pr-links-chunking";
import { agentSessionsService } from "../service";
import type { SessionUsageInput } from "./records";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  const { Decimal } = await import(
    "@repo/database/generated/internal/prismaNamespace"
  );
  const database = databaseModuleMock();
  return { ...database, Prisma: { ...database.Prisma, Decimal } };
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const START = "2026-07-08T00:00:00.000Z";
const END = "2026-07-14T23:59:59.999Z";

const Read = {
  ...SessionSummaryStatement,
  ComputeTargets: "computeTargets",
  BranchIds: "branchIds",
  ProjectFacet: "projectFacet",
  OwnerSums: "ownerSums",
  ExtraUsageChunk: "extraUsageChunk",
} as const;
type Read = (typeof Read)[keyof typeof Read];

const STAGE_ONE_READS: readonly Read[] = [
  Read.ProjectFacet,
  Read.OwnerSums,
  Read.Totals,
  Read.TokenUsageByModel,
  Read.Harness,
  Read.Repository,
  Read.CostLedgers,
  Read.Model,
  Read.ComputeTargets,
  Read.BranchIds,
];
const EXTRA_USAGE_READS: readonly Read[] = [
  Read.MergedCanonicals,
  Read.ExtraUsageChunk,
];
const GATED_READS = new Set<Read>([...STAGE_ONE_READS, ...EXTRA_USAGE_READS]);
const EXTRA_USAGE_CHUNK_GROUP_BY = "GROUP BY copy.canonical_copy_id";

const BRANCH_IDS_SELECT = "SELECT DISTINCT al.target_id AS id";
const PROJECT_FACET_SELECT = 'AS "projectName"';
const composedSqlSchema = z.object({ sql: z.string() });

const FIXTURES: SessionSummarySqlFixtures = {
  totals: {
    _count: { _all: 3 },
    _sum: {
      inputTokens: 100n,
      outputTokens: 0n,
      cacheReadTokens: 0n,
      cacheWriteTokens: 0n,
      estimatedCost: 0,
    },
  },
  mergedCanonicals: [
    {
      artifactId: "canonical-1",
      billingMode: null,
      harness: HarnessType.Claude,
      repositoryFullName: "acme/web",
      assigneeId: null,
      priced: false,
    },
  ],
};

const EXTRA_USAGE_CHUNK_ROWS = [
  {
    canonicalId: "canonical-1",
    inputTokens: 7n,
    outputTokens: 0n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    estimatedCost: 0,
    pricedEventCount: 0,
  },
];

type GatedRead = {
  key: Read;
  release: () => void;
};

type Dispatch = { key: Read; pendingKeys: Read[] };

const pending: GatedRead[] = [];
const dispatches: Dispatch[] = [];
const acquisitions: Promise<void>[] = [];

describe("getUsageSummary: the population extra-usage read joins stage 1 (ISS-13719)", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    pending.length = 0;
    dispatches.length = 0;
    acquisitions.length = 0;
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
  });

  afterEach(() => {
    process.off("unhandledRejection", onUnhandled);
  });

  it("queues its scan behind every stage 1 read in production's order, and its chunk behind the scan, while stage 1 still runs", async () => {
    installGatedDb();

    const summary = await drive(startRead({ attribution: OMIT }), oldestFirst);

    expect(dispatches.map((dispatch) => dispatch.key)).toEqual([
      ...STAGE_ONE_READS,
      ...EXTRA_USAGE_READS,
    ]);
    const extraAt = dispatchIndex(Read.MergedCanonicals);
    expect(
      dispatches[extraAt]?.pendingKeys.filter((key) =>
        STAGE_ONE_READS.includes(key)
      )
    ).not.toEqual([]);
    expect(summary.totalInputTokens).toBe(107);
  });

  it.each(FALLBACK_CASES)(
    "reads it after stage 1 settles when %s",
    async (_name, filters) => {
      installGatedDb();

      const summary = await drive(startRead(filters), oldestFirst);

      expect(
        dispatches
          .map((dispatch) => dispatch.key)
          .filter((key) => STAGE_ONE_READS.includes(key))
      ).toEqual(
        STAGE_ONE_READS.filter(
          (key) => filters.attribution === OMIT || key !== Read.BranchIds
        )
      );
      const extraAt = dispatchIndex(Read.MergedCanonicals);
      expect(extraAt).toBeGreaterThan(-1);
      expect(
        dispatches[extraAt]?.pendingKeys.filter((key) =>
          STAGE_ONE_READS.includes(key)
        )
      ).toEqual([]);
      expect(summary.totalInputTokens).toBe(107);
    }
  );

  it("keeps the connections it and stage 1 acquire within one budget", async () => {
    installGatedDb({ relationEdges: 2 });

    await drive(startRead({ attribution: OMIT }), oldestFirst);
    await Promise.all(acquisitions);

    expect(countingPool.state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("measures more than one budget when stage 1 runs outside it", async () => {
    installGatedDb({ relationEdges: 2 });

    await drive(startRead({}), oldestFirst);
    await Promise.all(acquisitions);

    expect(countingPool.state.peak).toBeGreaterThan(DB_ACQUISITION_BUDGET_MAX);
  });

  it("surfaces a stage 1 failure that lands after the early read settled", async () => {
    installGatedDb({ failing: new Set([Read.Totals]) });

    const outcome = await drive(
      startRead({ attribution: OMIT }),
      releaseFirst(EXTRA_USAGE_READS, Read.Totals)
    ).then(
      () => null,
      (error: unknown) => error
    );

    expect(outcome).toEqual(new Error(`${Read.Totals} failed`));
    expect(unhandled).toEqual([]);
  });

  it("surfaces a stage 1 failure that lands while the early read is pending, and leaves no unhandled rejection when the read then fails", async () => {
    installGatedDb({
      failing: new Set([Read.Totals, Read.MergedCanonicals]),
    });

    const outcome = await drive(
      startRead({ attribution: OMIT }),
      releaseFirst([Read.Totals], Read.MergedCanonicals)
    ).then(
      () => null,
      (error: unknown) => error
    );
    await nextTurn();

    expect(outcome).toEqual(new Error(`${Read.Totals} failed`));
    expect(dispatchIndex(Read.MergedCanonicals)).toBeGreaterThan(-1);
    expect(unhandled).toEqual([]);
  });

  it("starts no further chunk once stage 1 has failed (#9998 review)", async () => {
    installGatedDb({
      failing: new Set([Read.Totals]),
      mergedRowCount: LINK_BRANCH_QUERY_CHUNK_SIZE * 5 + 1,
    });
    const chunkCount = () =>
      dispatches.filter((dispatch) => dispatch.key === Read.ExtraUsageChunk)
        .length;
    const read = startRead({ attribution: OMIT });
    let chunksAtFailure = -1;
    read.catch(() => {
      chunksAtFailure = chunkCount();
    });

    const outcome = await drive(
      read,
      releaseFirst([Read.MergedCanonicals], Read.Totals)
    ).then(
      () => null,
      (error: unknown) => error
    );
    await nextTurn();

    expect(outcome).toEqual(new Error(`${Read.Totals} failed`));
    expect(chunksAtFailure).toBeGreaterThan(0);
    expect(chunksAtFailure).toBeLessThan(6);
    expect(chunkCount()).toBe(chunksAtFailure);
    expect(unhandled).toEqual([]);
  });

  it("surfaces the early read's failure once stage 1 succeeds", async () => {
    installGatedDb({ failing: new Set([Read.MergedCanonicals]) });

    const outcome = await drive(
      startRead({ attribution: OMIT }),
      releaseFirst([Read.MergedCanonicals], Read.Totals)
    ).then(
      () => null,
      (error: unknown) => error
    );

    expect(outcome).toEqual(new Error(`${Read.MergedCanonicals} failed`));
    expect(unhandled).toEqual([]);
  });
});

const OMIT = AgentSessionUsageAttribution.Omit;

const FALLBACK_CASES: [string, SessionUsageInput["filters"]][] = [
  ["the lenses are published", {}],
  ["the Owner facet is filtered", { attribution: OMIT, userIds: ["u-1"] }],
  [
    "the Harness facet is filtered",
    { attribution: OMIT, harnesses: [HarnessType.Claude] },
  ],
  [
    "the Repository facet is filtered",
    { attribution: OMIT, repositories: ["acme/web"] },
  ],
];

let countingPool = createCountingPool();

function installGatedDb({
  failing = new Set<Read>(),
  relationEdges,
  mergedRowCount,
}: {
  failing?: ReadonlySet<Read>;
  mergedRowCount?: number;
  relationEdges?: number;
} = {}) {
  countingPool = createCountingPool();
  const fixtures: SessionSummarySqlFixtures =
    mergedRowCount === undefined
      ? FIXTURES
      : { ...FIXTURES, mergedCanonicals: mergedCanonicalRows(mergedRowCount) };
  const answer = (key: Read | null, sql: unknown) => {
    if (key !== null && failing.has(key)) {
      return Promise.reject(new Error(`${key} failed`));
    }
    if (key === Read.OwnerSums || key === Read.BranchIds) {
      return Promise.resolve([]);
    }
    if (key === Read.ExtraUsageChunk) {
      return Promise.resolve(EXTRA_USAGE_CHUNK_ROWS);
    }
    return Promise.resolve(answerSessionSummaryStatement(fixtures, sql));
  };
  const gate = <T>(key: Read | null, run: () => Promise<T>): Promise<T> => {
    if (key === null || !GATED_READS.has(key)) {
      return run();
    }
    dispatches.push({ key, pendingKeys: pending.map((read) => read.key) });
    const held =
      relationEdges === undefined ? null : holdConnections(relationEdges + 1);
    return new Promise<T>((resolve, reject) => {
      pending.push({
        key,
        release: () => {
          held?.();
          run().then(resolve, reject);
        },
      });
    });
  };
  installDb({
    sessionDetail: buildAgentSessionDbMock(),
    computeTarget: {
      findMany: vi.fn(() =>
        gate(Read.ComputeTargets, () => Promise.resolve([]))
      ),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn((sql: unknown) => {
      const key = readOf(sql);
      return gate(key, () => answer(key, sql));
    }),
  });
  const db = mocks.withDb((client: unknown) => client);
  mocks.withDb.mockImplementation(
    async (callback: (client: unknown) => unknown) => {
      await Promise.resolve();
      return callback(db);
    }
  );
}

function holdConnections(count: number): () => void {
  let releaseAll: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    releaseAll = resolve;
  });
  acquisitions.push(
    Promise.all(
      Array.from({ length: count }, async () => {
        const client = await countingPool.pool.connect();
        await released;
        client.release();
      })
    ).then(() => undefined)
  );
  return releaseAll;
}

function readOf(sql: unknown): Read | null {
  if (isOwnerSumsQuery(sql)) {
    return Read.OwnerSums;
  }
  const text = composedSqlSchema.safeParse(sql).data?.sql ?? "";
  if (text.includes(EXTRA_USAGE_CHUNK_GROUP_BY)) {
    return Read.ExtraUsageChunk;
  }
  const statement = sessionSummaryStatementOf(sql);
  if (statement !== null) {
    return statement;
  }
  if (text.includes(BRANCH_IDS_SELECT)) {
    return Read.BranchIds;
  }
  if (text.includes(PROJECT_FACET_SELECT)) {
    return Read.ProjectFacet;
  }
  return null;
}

function startRead(filters: SessionUsageInput["filters"]) {
  return agentSessionsService.getUsageSummary(
    {
      organizationId: "org-1",
      filters: { startDate: START, endDate: END, ...filters },
    },
    () => Promise.resolve(null)
  );
}

type ReleasePolicy = (reads: readonly GatedRead[]) => number;

const oldestFirst: ReleasePolicy = () => 0;

function releaseFirst(firsts: readonly Read[], held: Read): ReleasePolicy {
  const released = new Set<Read>();
  return (reads) => {
    const firstAt = reads.findIndex((read) => firsts.includes(read.key));
    if (firstAt !== -1) {
      released.add(reads[firstAt]?.key ?? held);
      return firstAt;
    }
    const allReleased = firsts.every((key) => released.has(key));
    const other = reads.findIndex((read) => allReleased || read.key !== held);
    return other === -1 ? 0 : other;
  };
}

async function drive<T>(read: Promise<T>, policy: ReleasePolicy): Promise<T> {
  let settled = false;
  const tracked = read.finally(() => {
    settled = true;
  });
  tracked.catch(() => undefined);
  let turns = 0;
  while (!settled) {
    turns += 1;
    if (turns > 500) {
      throw new Error("usage read never settled");
    }
    await nextTurn();
    if (pending.length > 0) {
      const [released] = pending.splice(policy(pending), 1);
      released?.release();
    }
  }
  while (pending.length > 0) {
    pending.splice(0, 1)[0]?.release();
    await nextTurn();
  }
  return await tracked;
}

function dispatchIndex(key: Read): number {
  return dispatches.findIndex((dispatch) => dispatch.key === key);
}

function nextTurn(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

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
