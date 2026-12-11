import { setImmediate as nextMacrotask } from "node:timers/promises";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { Prisma as PrismaNamespace } from "@repo/database";
import pLimit from "p-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "./session-pr-links-chunking";
import type { SessionPopulation } from "./session-pr-links-sql";

const queryRaw = vi.fn<(sql: PrismaNamespace.Sql) => Promise<unknown[]>>(
  (_sql) => Promise.resolve([])
);
const pullRequestFindMany = vi.fn<(args: unknown) => Promise<unknown[]>>(
  (_args) => Promise.resolve([])
);
const executeRaw = vi.fn<(sql: TemplateStringsArray) => Promise<number>>(
  (_sql) => Promise.resolve(0)
);
const pooledWithDb = vi.fn();
const transaction = vi.fn<(options: unknown) => void>();

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  type Client = {
    $executeRaw: typeof executeRaw;
    $queryRaw: typeof queryRaw;
    pullRequestDetail: { findMany: typeof pullRequestFindMany };
  };
  const client: Client = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    pullRequestDetail: { findMany: pullRequestFindMany },
  };
  return {
    Prisma: actual.Prisma,
    withDb: Object.assign(
      (fn: (db: Client) => unknown) => {
        pooledWithDb();
        return fn(client);
      },
      {
        tx: (fn: (db: Client) => unknown, options: unknown) => {
          transaction(options);
          return fn(client);
        },
      }
    ),
  };
});

const { Prisma } = await import("@repo/database");
const { DB_POOL_ACQUIRE_TIMEOUT_MS } = await import(
  "@repo/database/pool-config"
);
const { BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS } = await import(
  "@/app/branches/branch-product-read-snapshot"
);
const {
  findMergedPrsLinkedToSessions,
  hasMatchingSessionPrLinks,
  isMergedPrDetail,
} = await import("./session-pr-links");
const { metricSessionPrLinkSql, sessionLinkedPopulationLinkSql } = await import(
  "./session-pr-links-sql"
);
const { resolveDeliveryMergeWindow } = await import(
  "./agent-session-delivery-metrics"
);

const MERGED_AT_LOWER = "p.merged_at >= ";
const MERGED_AT_UPPER = "p.merged_at <= ";
const LIMIT_CLAUSE = /\bLIMIT\b/i;
const PR_DETAIL_COLUMN = /\bp\.(\w+)/g;

describe("findMergedPrsLinkedToSessions — merge-window bound (ISS-9924)", () => {
  const population = markerPopulation("user-1");
  const start = Date.parse("2026-09-01T00:00:00.000Z");

  beforeEach(() => {
    queryRaw.mockClear();
    pullRequestFindMany.mockClear();
  });

  function mergedPrRead(): PrismaNamespace.Sql | undefined {
    return queryRaw.mock.calls[0]?.[0];
  }

  function everyBoundAfter(fragment: string): unknown[] {
    const sql = mergedPrRead();
    return (sql?.strings ?? []).flatMap((part, index) =>
      part.endsWith(fragment) ? [sql?.values[index]] : []
    );
  }

  it("bounds mergedAt to the window, inclusive, and keeps the non-null test", async () => {
    const end = Date.parse("2026-09-14T23:59:59.999Z");

    await findMergedPrsLinkedToSessions(
      "org-1",
      population,
      { number: true },
      { start, end }
    );

    expect(mergedPrRead()?.sql).toContain("p.merged_at IS NOT NULL");
    expect(everyBoundAfter(MERGED_AT_LOWER)).toEqual([new Date(start)]);
    expect(everyBoundAfter(MERGED_AT_UPPER)).toEqual([new Date(end)]);
  });

  it("adds no upper bound for an open-ended window", async () => {
    await findMergedPrsLinkedToSessions(
      "org-1",
      population,
      { number: true },
      { start, end: Number.MAX_SAFE_INTEGER }
    );

    expect(mergedPrRead()?.sql).toContain("p.merged_at IS NOT NULL");
    expect(everyBoundAfter(MERGED_AT_LOWER)).toEqual([new Date(start)]);
    expect(everyBoundAfter(MERGED_AT_UPPER)).toEqual([]);
  });

  it("bounds an end-only window from the epoch start the fold counts from", async () => {
    const end = "2026-09-14T23:59:59.999Z";

    await findMergedPrsLinkedToSessions(
      "org-1",
      population,
      { number: true },
      resolveDeliveryMergeWindow(undefined, end)
    );

    expect(mergedPrRead()?.sql).toContain("p.merged_at IS NOT NULL");
    expect(everyBoundAfter(MERGED_AT_LOWER)).toEqual([new Date(0)]);
    expect(everyBoundAfter(MERGED_AT_UPPER)).toEqual([new Date(end)]);
  });
});

describe("the merged-PR read's predicate mirrors isMergedPrDetail", () => {
  beforeEach(() => {
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([]);
  });

  async function mergedPrRead(): Promise<PrismaNamespace.Sql | undefined> {
    await findMergedPrsLinkedToSessions("org-1", markerPopulation("user-1"), {
      number: true,
    });
    return queryRaw.mock.calls[0]?.[0];
  }

  it("accepts exactly what isMergedPrDetail accepts", async () => {
    const read = await mergedPrRead();
    const detail = {
      lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
      prState: boundAfter(read, "p.pr_state = ") as GitHubPRState,
      mergedAt: new Date("2026-07-15T12:00:00.000Z"),
      number: 1,
      repositoryFullName: "acme/repo",
      repository: { fullName: "acme/repo" },
    };

    expect(isMergedPrDetail(detail)).toBe(true);
    expect(isMergedPrDetail({ ...detail, prState: GitHubPRState.Open })).toBe(
      false
    );
    expect(isMergedPrDetail({ ...detail, mergedAt: null })).toBe(false);
    expect(isMergedPrDetail({ ...detail, lastVerifiedAt: null })).toBe(false);
  });

  it("constrains merge state, instant, and verification", async () => {
    const read = await mergedPrRead();

    const constrained = new Set(
      [...(read?.sql.matchAll(PR_DETAIL_COLUMN) ?? [])]
        .map((match) => match[1])
        .filter(
          (column) =>
            column !== "organization_id" &&
            column !== "id" &&
            column !== "branch_artifact_id"
        )
    );
    expect([...constrained].sort()).toEqual([
      "last_verified_at",
      "merged_at",
      "pr_state",
    ]);
    expect(read?.sql).toContain("p.last_verified_at IS NOT NULL");
    expect(read?.sql).toContain("p.merged_at IS NOT NULL");
    expect(boundAfter(read, "p.pr_state = ")).toBe(GitHubPRState.Merged);
  });
});

describe("findMergedPrsLinkedToSessions (ISS-6028)", () => {
  const ORGANIZATION_ID = "org-1";
  const population = markerPopulation("user-1");
  const containsLinkSource =
    population.containsSql(Prisma.sql`al.source_id`).sql;
  const populationLinkSql = sessionLinkedPopulationLinkSql(Prisma.sql`al`).sql;
  const metricLinkSql = metricSessionPrLinkSql(Prisma.sql`al`).sql;

  beforeEach(() => {
    pullRequestFindMany.mockReset();
    pullRequestFindMany.mockResolvedValue([]);
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([]);
    executeRaw.mockClear();
    pooledWithDb.mockClear();
    transaction.mockReset();
  });

  function isMergedPrIdRead(sql: PrismaNamespace.Sql): boolean {
    return sql.sql.includes("FROM pull_request_detail p");
  }

  function mergedPrIdReads(): PrismaNamespace.Sql[] {
    return queryRaw.mock.calls.map(([sql]) => sql).filter(isMergedPrIdRead);
  }

  function linkReads(): PrismaNamespace.Sql[] {
    return queryRaw.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => !isMergedPrIdRead(sql));
  }

  function answerMergedPrIds(ids: string[]) {
    queryRaw.mockImplementation((sql) =>
      Promise.resolve(isMergedPrIdRead(sql) ? ids.map((id) => ({ id })) : [])
    );
  }

  it("reads the PR side, semi-joined back through the session-linked delivery links", async () => {
    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });

    const [read] = mergedPrIdReads();
    expect(boundAfter(read, "p.organization_id = ")).toBe(ORGANIZATION_ID);
    expect(read?.sql).toContain("al.target_id = p.branch_artifact_id");
    expect(read?.sql).toContain(containsLinkSource);
    expect(read?.values).toContain("user-1");
  });

  it("probes the population per link rather than materializing it", async () => {
    answerMergedPrIds(["pr-1"]);
    pullRequestFindMany.mockResolvedValueOnce([prRow("branch-1", 1)]);

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });
    await hasMatchingSessionPrLinks(ORGANIZATION_ID, population);

    expect(queryRaw).toHaveBeenCalledTimes(3);
    for (const [sql] of queryRaw.mock.calls) {
      expect(sql.sql).toContain(containsLinkSource);
    }
  });

  it("selects the sanctioned session-linked arms, not the session→PR arms alone (ISS-7905)", async () => {
    answerMergedPrIds(["pr-1"]);
    pullRequestFindMany.mockResolvedValueOnce([prRow("branch-1", 1)]);

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });
    await hasMatchingSessionPrLinks(ORGANIZATION_ID, population);

    expect(populationLinkSql).not.toEqual(metricLinkSql);
    expect(queryRaw).toHaveBeenCalledTimes(3);
    for (const [sql] of queryRaw.mock.calls) {
      expect(sql.sql).toContain(populationLinkSql);
      expect(sql.sql).not.toContain(metricLinkSql);
      expect(sql.sql).toContain(containsLinkSource);
    }
  });

  it("bounds every link statement to the caller's org on the link row itself", async () => {
    answerMergedPrIds(["pr-1"]);
    pullRequestFindMany.mockResolvedValueOnce([prRow("branch-1", 1)]);

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });
    await hasMatchingSessionPrLinks(ORGANIZATION_ID, population);

    expect(queryRaw).toHaveBeenCalledTimes(3);
    for (const [sql] of queryRaw.mock.calls) {
      expect(boundAfter(sql, "al.organization_id = ")).toBe(ORGANIZATION_ID);
    }
  });

  it("returns caller columns and reads matching link metadata separately", async () => {
    answerMergedPrIds(["pr-1"]);
    pullRequestFindMany.mockResolvedValueOnce([
      { number: 1, additions: 2, ...prRow("branch-1", 1) },
    ]);
    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
      additions: true,
    });

    expect(pullRequestFindMany).toHaveBeenCalledWith({
      where: { organizationId: ORGANIZATION_ID, id: { in: ["pr-1"] } },
      select: {
        number: true,
        additions: true,
        branchArtifact: {
          select: {
            id: true,
            _count: { select: { pullRequestDetails: true } },
          },
        },
      },
    });
    const [linkRead] = linkReads();
    expect(boundAfter(linkRead, "al.target_id = ANY(")).toEqual(["branch-1"]);
    expect(linkRead?.sql).toContain('al.target_id AS "targetId"');
    expect(linkRead?.sql).toContain("al.metadata");
    expect(linkRead?.sql).toContain(
      'al.branch_participation AS "branchParticipation"'
    );
  });

  it("loads link metadata once for 500 PR candidates on one Branch", async () => {
    answerMergedPrIds(Array.from({ length: 500 }, (_, index) => `pr-${index}`));
    pullRequestFindMany.mockImplementation((args) =>
      Promise.resolve(
        requestedIds(args).map((_id, index) => ({
          number: index + 1,
          ...prRow("branch-reused", 500),
        }))
      )
    );

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });

    expect(mergedPrIdReads()).toHaveLength(1);
    expect(pullRequestFindMany).toHaveBeenCalledTimes(1);
    expect(linkReads()).toHaveLength(1);
    expect(boundAfter(linkReads()[0], "al.target_id = ANY(")).toEqual([
      "branch-reused",
    ]);
  });

  it("issues every statement in one read-only RepeatableRead transaction", async () => {
    answerMergedPrIds(["pr-1"]);
    pullRequestFindMany.mockResolvedValue([prRow("branch-1", 1)]);

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });

    expect(pooledWithDb).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledWith({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: DB_POOL_ACQUIRE_TIMEOUT_MS,
      timeout: BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS,
    });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(executeRaw.mock.calls[0]?.[0].join("")).toBe(
      "SET TRANSACTION READ ONLY"
    );
    const [readOnlyAt] = executeRaw.mock.invocationCallOrder;
    const firstQueryAt = Math.min(
      ...queryRaw.mock.invocationCallOrder,
      ...pullRequestFindMany.mock.invocationCallOrder
    );
    expect(readOnlyAt).toBeLessThan(firstQueryAt);
    expect(linkReads()).toHaveLength(1);
  });

  it("runs the snapshot read as one call of the caller's limiter", async () => {
    answerMergedPrIds(["pr-1"]);
    const limiter = pLimit(2);
    const activeWhenOpened: number[] = [];
    transaction.mockImplementation(() => {
      activeWhenOpened.push(limiter.activeCount);
    });

    await findMergedPrsLinkedToSessions(
      ORGANIZATION_ID,
      population,
      { number: true },
      null,
      limiter
    );

    expect(activeWhenOpened).toEqual([1]);
  });

  it("reads its chunks one at a time on the transaction's connection", async () => {
    answerMergedPrIds(
      Array.from(
        { length: LINK_BRANCH_QUERY_CHUNK_SIZE + 1 },
        (_unused, index) => `pr-${index}`
      )
    );
    let inFlight = 0;
    let maxInFlight = 0;
    pullRequestFindMany.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await nextMacrotask();
      inFlight -= 1;
      return [];
    });

    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });

    expect(pullRequestFindMany).toHaveBeenCalledTimes(2);
    expect(maxInFlight).toBe(1);
  });

  it("does NOT cap the read (whole-population aggregates)", async () => {
    answerMergedPrIds(["pr-1"]);
    await findMergedPrsLinkedToSessions(ORGANIZATION_ID, population, {
      number: true,
    });

    expect(mergedPrIdReads()[0]?.sql).not.toMatch(LIMIT_CLAUSE);
    expect(pullRequestFindMany).toHaveBeenCalledTimes(1);
    expect(pullRequestFindMany.mock.calls[0]?.[0]).not.toHaveProperty("take");
  });
});

function prRow(branchId: string, prCount: number) {
  return {
    branchArtifact: {
      id: branchId,
      _count: { pullRequestDetails: prCount },
    },
  };
}

function requestedIds(args: unknown): string[] {
  return (
    (args as { where?: { id?: { in?: string[] } } } | undefined)?.where?.id
      ?.in ?? []
  );
}

function boundAfter(
  sql: PrismaNamespace.Sql | undefined,
  fragment: string
): unknown {
  const index = sql?.strings.findIndex((part) => part.endsWith(fragment));
  return index === undefined || index < 0 ? undefined : sql?.values[index];
}

function markerPopulation(tag: string): SessionPopulation {
  return {
    containsSql: (sessionId) =>
      Prisma.sql`cohort_contains(${sessionId}, ${tag})`,
  };
}
