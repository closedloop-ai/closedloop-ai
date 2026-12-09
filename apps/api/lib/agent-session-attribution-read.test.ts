import type { Prisma as PrismaNamespace } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn<(sql: PrismaNamespace.Sql) => Promise<unknown[]>>();
const artifactFindMany = vi.fn<(args: unknown) => Promise<unknown[]>>(() =>
  Promise.resolve([])
);

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    Prisma: actual.Prisma,
    withDb: (
      fn: (db: {
        $queryRaw: typeof queryRaw;
        artifact: { findMany: typeof artifactFindMany };
      }) => unknown
    ) => fn({ $queryRaw: queryRaw, artifact: { findMany: artifactFindMany } }),
  };
});

const { Prisma } = await import("@repo/database");
const { readSessionAttributionBranchIds, readSessionAttributionRecords } =
  await import("./agent-session-attribution-read");
const { metricSessionPrLinkSql } = await import("./session-pr-links-sql");
const { LINK_BRANCH_QUERY_CHUNK_SIZE } = await import(
  "./session-pr-links-chunking"
);

const ORG = "org-1";
const POPULATION = {
  fromSql: Prisma.sql`session_detail sd`,
  whereSql: Prisma.sql`cohort_marker(sd.artifact_id, ${"user-1"})`,
};
const POPULATION_IDS_SQL =
  "IN (SELECT sd.artifact_id FROM session_detail sd WHERE cohort_marker(sd.artifact_id, ?))";

const DRIVER_PARAMETER_CEILING = 32_767;
const POPULATION_OVER_THE_CEILING = 40_000;

let linkRows: unknown[] = [];
let sessionRows: unknown[] = [];

describe("readSessionAttributionRecords (ISS-7655)", () => {
  beforeEach(() => {
    linkRows = [];
    sessionRows = [];
    queryRaw.mockReset();
    queryRaw.mockImplementation((sql) =>
      Promise.resolve(isSessionRead(sql) ? sessionRows : linkRows)
    );
    artifactFindMany.mockReset();
  });

  it.each([1, 500, POPULATION_OVER_THE_CEILING])(
    "issues one link and one session read for %i linked sessions",
    async (sessionCount) => {
      seed(sessionCount);

      const records = await readSessionAttributionRecords(ORG, POPULATION);

      expect(records).toHaveLength(sessionCount);
      expect(linkReads()).toHaveLength(1);
      expect(sessionReads()).toHaveLength(1);
      expect(artifactFindMany).toHaveBeenCalledTimes(
        Math.ceil(sessionCount / LINK_BRANCH_QUERY_CHUNK_SIZE)
      );
    }
  );

  it("never emits a bind list that scales with the matched population", async () => {
    seed(1);
    await readSessionAttributionRecords(ORG, POPULATION);
    const bindsForOne = rawBindCounts();
    queryRaw.mockClear();
    artifactFindMany.mockReset();

    seed(POPULATION_OVER_THE_CEILING);
    await readSessionAttributionRecords(ORG, POPULATION);

    expect(rawBindCounts()).toEqual(bindsForOne);
    const [sessionRead] = sessionReads();
    expect(boundAfter(sessionRead, "sd.artifact_id = ANY(")).toHaveLength(
      POPULATION_OVER_THE_CEILING
    );
    expect(longestInList(artifactFindMany)).toBe(LINK_BRANCH_QUERY_CHUNK_SIZE);
    expect(LINK_BRANCH_QUERY_CHUNK_SIZE).toBeLessThan(DRIVER_PARAMETER_CEILING);
  });

  it("scopes all three reads, and looks targets up once each", async () => {
    linkRows = [
      { sourceId: "session-1", targetId: "branch-a", metadata: null },
      { sourceId: "session-2", targetId: "branch-a", metadata: null },
      { sourceId: "session-1", targetId: "branch-b", metadata: null },
    ];
    sessionRows = [sessionRow("session-1"), sessionRow("session-2")];
    artifactFindMany.mockResolvedValueOnce([
      targetRow("branch-a"),
      targetRow("branch-b"),
    ]);

    await readSessionAttributionRecords(ORG, POPULATION);

    const [linkRead] = linkReads();
    expect(boundAfter(linkRead, "al.organization_id = ")).toBe(ORG);
    expect(linkRead?.sql).toContain(metricSessionPrLinkSql(Prisma.sql`al`).sql);
    expect(linkRead?.sql).toContain(`al.source_id ${POPULATION_IDS_SQL}`);
    expect(linkRead?.values).toContain("user-1");
    expect(linkRead?.sql).toContain("ORDER BY al.created_at ASC, al.id ASC");

    const [sessionRead] = sessionReads();
    expect(boundAfter(sessionRead, "sd.organization_id = ")).toBe(ORG);
    expect(boundAfter(sessionRead, "a.organization_id = ")).toBe(ORG);
    expect(boundAfter(sessionRead, "sd.artifact_id = ANY(")).toEqual([
      "session-1",
      "session-2",
    ]);
    expect(sessionRead?.sql).toContain("ORDER BY sd.artifact_id ASC");
    expect(artifactFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: ORG, id: { in: ["branch-a", "branch-b"] } },
    });
  });

  it("skips the session and target reads when no link matches", async () => {
    seed(0);

    const records = await readSessionAttributionRecords(ORG, POPULATION);

    expect(records).toEqual([]);
    expect(linkReads()).toHaveLength(1);
    expect(sessionReads()).toHaveLength(0);
    expect(artifactFindMany).not.toHaveBeenCalled();
  });

  it("attaches each link to its own session, in link order", async () => {
    linkRows = [
      { sourceId: "session-1", targetId: "branch-a", metadata: { seq: 1 } },
      { sourceId: "session-1", targetId: "branch-b", metadata: { seq: 2 } },
      { sourceId: "session-2", targetId: "branch-a", metadata: { seq: 3 } },
      { sourceId: "session-3", targetId: "branch-gone", metadata: { seq: 4 } },
    ];
    sessionRows = [
      sessionRow("session-1"),
      sessionRow("session-2"),
      sessionRow("session-3"),
    ];
    artifactFindMany.mockResolvedValueOnce([
      targetRow("branch-a"),
      targetRow("branch-b"),
    ]);

    const records = await readSessionAttributionRecords(ORG, POPULATION);

    expect(
      records.map((record) => [
        record.artifactId,
        record.artifact.sourceLinks.map((link) => [
          link.targetId,
          link.metadata,
        ]),
      ])
    ).toEqual([
      [
        "session-1",
        [
          ["branch-a", { seq: 1 }],
          ["branch-b", { seq: 2 }],
        ],
      ],
      ["session-2", [["branch-a", { seq: 3 }]]],
      ["session-3", []],
    ]);
    expect(records[0]?.artifact.sourceLinks[0]?.target.branch?.branchName).toBe(
      "feat/branch-a"
    );
    expect(records[0]?.artifact.organizationId).toBe("org-1");
  });
});

describe("readSessionAttributionBranchIds (ISS-12284)", () => {
  beforeEach(() => {
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([{ id: "branch-a" }]);
  });

  it("probes each link's source session and binds the org on every table it reads", async () => {
    const ids = await readSessionAttributionBranchIds(ORG, POPULATION);

    expect(ids).toEqual(["branch-a"]);
    const [statement] = queryRaw.mock.calls.map(([sql]) => sql);
    expect(statement?.sql).toContain(`al.source_id ${POPULATION_IDS_SQL}`);
    expect(statement?.values).toContain("user-1");
    expect(boundAfter(statement, "al.organization_id = ")).toBe(ORG);
    expect(boundAfter(statement, "sa.organization_id = ")).toBe(ORG);
    expect(boundAfter(statement, "t.organization_id = ")).toBe(ORG);
    expect(boundAfter(statement, "b.organization_id = ")).toBe(ORG);
    expect(statement?.sql).toContain(
      metricSessionPrLinkSql(Prisma.sql`al`).sql
    );
    expect(statement?.sql).toContain(
      "JOIN branch_detail b ON b.artifact_id = al.target_id"
    );
  });
});

function seed(sessionCount: number) {
  linkRows = Array.from({ length: sessionCount }, (_, index) => ({
    sourceId: `session-${index}`,
    targetId: `branch-${index}`,
    metadata: null,
  }));
  sessionRows = Array.from({ length: sessionCount }, (_, index) =>
    sessionRow(`session-${index}`)
  );
  artifactFindMany.mockImplementation((args) =>
    Promise.resolve(requestedIds(args).map(targetRow))
  );
}

function isSessionRead(sql: PrismaNamespace.Sql): boolean {
  return sql.sql.includes('a.organization_id AS "organizationId"');
}

function linkReads(): PrismaNamespace.Sql[] {
  return queryRaw.mock.calls
    .map(([sql]) => sql)
    .filter((sql) => !isSessionRead(sql));
}

function sessionReads(): PrismaNamespace.Sql[] {
  return queryRaw.mock.calls.map(([sql]) => sql).filter(isSessionRead);
}

function rawBindCounts(): number[] {
  return queryRaw.mock.calls.map(([sql]) => sql.values.length);
}

function boundAfter(
  sql: PrismaNamespace.Sql | undefined,
  fragment: string
): unknown {
  const index = sql?.strings.findIndex((part) => part.endsWith(fragment));
  return index === undefined || index < 0 ? undefined : sql?.values[index];
}

function requestedIds(args: unknown): string[] {
  return (
    (args as { where?: { id?: { in?: string[] } } } | undefined)?.where?.id
      ?.in ?? []
  );
}

function longestInList(delegate: { mock: { calls: unknown[][] } }): number {
  let longest = 0;
  const walk = (node: unknown, isBindList: boolean) => {
    if (Array.isArray(node)) {
      if (isBindList) {
        longest = Math.max(longest, node.length);
      }
      for (const item of node) {
        walk(item, false);
      }
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        walk(value, key === "in");
      }
    }
  };
  for (const call of delegate.mock.calls) {
    walk(call[0], false);
  }
  return longest;
}

function sessionRow(artifactId: string) {
  return {
    artifactId,
    inputTokens: 1n,
    outputTokens: 1n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    estimatedCost: 1,
    organizationId: "org-1",
  };
}

function targetRow(id: string) {
  return {
    id,
    organizationId: "org-1",
    branch: {
      branchName: `feat/${id}`,
      repository: { fullName: "acme/web" },
      currentPullRequestDetail: null,
    },
    pullRequestDetails: [],
  };
}
