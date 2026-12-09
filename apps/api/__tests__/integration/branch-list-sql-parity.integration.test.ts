import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import { Priority } from "@repo/api/src/types/common";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { analyzeTables } from "@repo/database/__tests__/test-helpers/planner-fixture";
import { keys } from "@repo/database/keys";
import {
  BRANCH_OWNER_UNATTRIBUTED_LABEL,
  buildBranchServerPageSnapshot,
  countRetainedUnavailableBranchRows,
} from "@repo/lib/branches/branch-list-page";
import { afterEach, describe, expect, it } from "vitest";
import {
  NOW,
  operationQueryFor,
  PARITY_QUERIES,
  type ParityQuery,
  SEED_BRANCHES,
  seedCorpus,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  readOracleListValues,
  withOracleListValues,
} from "@/__tests__/support/stored-values/oracle-list-values";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  explainAnalyze,
  relationLoops,
  relationScans,
  subqueryRunLoops,
} from "@/__tests__/utils/explain-plan";
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";
import { BranchCandidateActivity } from "@/app/branches/branch-candidate-activity-sql";
import {
  branchCandidateFromClause,
  getBranchCandidateSnapshots,
} from "@/app/branches/branch-candidate-read";
import { createBranchListEnrichmentDomain } from "@/app/branches/branch-list-enrichment";
import {
  attachBranchListPageCostMetadata,
  projectBranchListRows,
} from "@/app/branches/branch-list-projection";
import type { BranchListOperationQuery } from "@/app/branches/branch-list-query";
import { decodeBranchServerPageRows } from "@/app/branches/branch-list-sql/branch-server-page-read";
import {
  type BranchListSqlRow,
  branchServerPageSql,
} from "@/app/branches/branch-list-sql/branch-server-page-sql";
import { loadBranchAnalyticsRowCohorts } from "@/app/branches/branch-read-service/analytics-row-cohorts";
import { getBranchRowsById } from "@/app/branches/branch-read-service/persisted-row-read";
import { listServerPageBranches } from "@/app/branches/branch-read-service/server-page-list";
import { toBranchServerPageQuery } from "@/app/branches/branch-server-page-query";
import { STORED_VALUES } from "@/app/stored-values/registry";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

async function readJsSnapshot(
  organizationId: string,
  operationQuery: BranchListOperationQuery
) {
  return await withDb(async (db) => {
    const candidates = await getBranchCandidateSnapshots(
      db,
      organizationId,
      operationQuery,
      BranchCandidateActivity.Stored
    );
    const rows = withOracleListValues(
      await getBranchRowsById(
        db,
        organizationId,
        candidates.map((candidate) => candidate.id),
        NOW
      ),
      await readOracleListValues(organizationId)
    );
    const projected = await projectBranchListRows(
      db,
      organizationId,
      rows,
      operationQuery,
      undefined,
      { includeAttributedCost: false }
    );
    const snapshot = buildBranchServerPageSnapshot(
      projected.items,
      toBranchServerPageQuery(operationQuery),
      NOW.toISOString(),
      DEFAULT_BRANCH_STATUS_ORDERING
    );
    const page = await attachBranchListPageCostMetadata(
      db,
      organizationId,
      projected,
      snapshot.page.items
    );
    return {
      items: page.items,
      pageIds: snapshot.page.items.map((item) => item.id),
      total: snapshot.page.total,
      repairedOffset: snapshot.page.pageInfo.offset,
      retainedUnavailableCount: countRetainedUnavailableBranchRows(
        snapshot.cohortRows,
        NOW.toISOString()
      ),
      facets: snapshot.page.facets,
    };
  });
}

async function readSqlSnapshot(
  organizationId: string,
  operationQuery: BranchListOperationQuery
) {
  return await withDb(async (db) => {
    const response = await listServerPageBranches(
      db,
      organizationId,
      undefined,
      operationQuery,
      NOW,
      createBranchListEnrichmentDomain(),
      DEFAULT_BRANCH_STATUS_ORDERING
    );
    if (!response.facets) {
      throw new Error("A server page must always carry its facets");
    }
    return {
      items: response.items,
      pageIds: response.items.map((item) => item.id),
      total: response.total,
      repairedOffset: response.pageInfo?.offset ?? 0,
      retainedUnavailableCount: Number(
        response.lastActiveCohort?.retainedUnavailable?.value ?? 0
      ),
      facets: response.facets,
    };
  });
}

describeIfDb("Branch list page — SQL and JavaScript kernel parity", () => {
  it("matches full filtered analytics cohorts at 7d/25 without limiting them to a page (ISS-13627)", async () => {
    const organizationId = await committedOrganizations.create();
    const otherOrganizationId = await committedOrganizations.create();
    const corpus = [
      ...SEED_BRANCHES,
      ...Array.from({ length: 31 }, (_, index) => ({
        branchName: `extra-${index}`,
        sessions: 1,
      })),
    ];
    await seedCorpus(organizationId, corpus);
    await seedCorpus(otherOrganizationId, [
      { branchName: "extra-0", sessions: 1 },
    ]);
    const facets = (
      await readSqlSnapshot(organizationId, operationQueryFor({}))
    ).facets;
    const tagId = facets.tags.options[0]?.id;
    const filters: Partial<BranchListOperationQuery>[] = [
      { names: corpus.map((branch) => branch.branchName) },
      { names: ["feat/alpha", "zeta"] },
      { locMin: 1, locMax: 50 },
      { owners: [BRANCH_OWNER_UNATTRIBUTED_LABEL] },
      { priorities: [Priority.Low, PRIORITY_UNSET_VALUE] },
      { statuses: [BranchStatus.Merged] },
      ...(tagId ? [{ tags: [tagId] }] : []),
    ];
    for (const filter of filters) {
      const query = operationQueryFor({
        ...filter,
        limit: 25,
        offset: 100,
        startDate: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000),
      });
      const [expected, actual] = await Promise.all([
        readJsSnapshot(organizationId, { ...query, limit: 500, offset: 0 }),
        withDb((db) =>
          loadBranchAnalyticsRowCohorts(
            db,
            organizationId,
            query,
            NOW.toISOString()
          )
        ),
      ]);
      expect(
        actual.rows.map((row) => row.id).sort(),
        JSON.stringify(filter)
      ).toEqual([...expected.pageIds].sort());
      expect(actual.rows.length).toBe(expected.total);
    }
  });

  it("agrees on every page, total, offset and facet across the matrix", async () => {
    const organizationId = await committedOrganizations.create();
    const otherOrganizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    await seedCorpus(otherOrganizationId, [
      { branchName: "feat/alpha", sessions: 5, lastActiveMinutesAgo: 1 },
      { branchName: "other-org-only", sessions: 1, lastActiveMinutesAgo: 2 },
    ]);

    const ownerFacet = (
      await readSqlSnapshot(organizationId, operationQueryFor({}))
    ).facets.owners;
    expect(
      ownerFacet.options.filter(
        (option) => option.id !== BRANCH_OWNER_UNATTRIBUTED_LABEL
      ).length
    ).toBeGreaterThan(0);
    expect(
      ownerFacet.options.some(
        (option) => option.id === BRANCH_OWNER_UNATTRIBUTED_LABEL
      )
    ).toBe(true);

    const resolvedOwnerId = ownerFacet.options.find(
      (option) => option.id !== BRANCH_OWNER_UNATTRIBUTED_LABEL
    )?.id;
    const tagId = (await readSqlSnapshot(organizationId, operationQueryFor({})))
      .facets.tags.options[0]?.id;
    const dynamicQueries: ParityQuery[] = [
      ...(resolvedOwnerId
        ? [
            {
              name: "owners filter",
              query: { owners: [resolvedOwnerId] },
            },
            {
              name: "owners filter on the unattributed fallback",
              query: { owners: [BRANCH_OWNER_UNATTRIBUTED_LABEL] },
            },
          ]
        : []),
      ...(tagId ? [{ name: "tags filter", query: { tags: [tagId] } }] : []),
    ];

    for (const parityQuery of [...PARITY_QUERIES, ...dynamicQueries]) {
      const operationQuery = operationQueryFor(parityQuery.query);
      const [jsSnapshot, sqlSnapshot] = await Promise.all([
        readJsSnapshot(organizationId, operationQuery),
        readSqlSnapshot(organizationId, operationQuery),
      ]);
      expect(sqlSnapshot, parityQuery.name).toEqual(jsSnapshot);
    }
  });

  it("agrees on a mid-corpus page and on repairing an offset past the end", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(
      organizationId,
      Array.from({ length: 45 }, (_, index) => ({
        branchName: `feat/page-${String(index).padStart(3, "0")}`,
        sessions: 1,
        lastActiveMinutesAgo: index + 1,
      }))
    );

    for (const [limit, offset] of [
      [20, 20],
      [20, 40],
      [20, 1000],
      [25, 50],
    ]) {
      const operationQuery = operationQueryFor({ limit, offset });
      const [jsSnapshot, sqlSnapshot] = await Promise.all([
        readJsSnapshot(organizationId, operationQuery),
        readSqlSnapshot(organizationId, operationQuery),
      ]);
      expect(sqlSnapshot, `limit ${limit}, offset ${offset}`).toEqual(
        jsSnapshot
      );
      if (limit === 25) {
        const sql = branchServerPageSql(
          organizationId,
          operationQuery,
          { ...toBranchServerPageQuery(operationQuery), offset: 30 },
          NOW,
          DEFAULT_BRANCH_STATUS_ORDERING
        );
        const floatRows = await withDb((db) =>
          db.$queryRaw<BranchListSqlRow[]>(
            Prisma.sql(
              sql.strings,
              ...sql.values.map((value) =>
                typeof value === "number" ? Prisma.sql`${value}::float8` : value
              )
            )
          )
        );
        const floatSnapshot = decodeBranchServerPageRows(
          floatRows,
          DEFAULT_BRANCH_STATUS_ORDERING
        );
        expect(floatSnapshot.repairedOffset).toBe(25);
        expect(floatSnapshot.pageIds).toEqual(jsSnapshot.pageIds);
      }
    }
  });

  it("ISS-10332: ranks priority by ordinal with unset last both ways, and serves it on the row", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    const prioritized = [
      "feat/alpha",
      "feat_alpha",
      "FEAT/alpha",
      "feat/Alpha",
    ];

    const namesFor = async (query: Partial<BranchListOperationQuery>) =>
      (await readSqlSnapshot(organizationId, operationQueryFor(query))).items;

    const ascending = await namesFor({
      sortKey: BranchListSortKey.Priority,
      sortDir: BranchListSortDirection.Asc,
    });
    const descending = await namesFor({
      sortKey: BranchListSortKey.Priority,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(ascending.slice(0, 4).map((row) => row.branchName)).toEqual(
      prioritized
    );
    expect(descending.slice(0, 4).map((row) => row.branchName)).toEqual(
      [...prioritized].reverse()
    );
    expect(ascending.slice(0, 4).map((row) => row.priority)).toEqual([
      Priority.Low,
      Priority.Medium,
      Priority.High,
      Priority.Urgent,
    ]);
    expect(ascending.slice(4).map((row) => row.priority)).toEqual(
      new Array(SEED_BRANCHES.length - 4).fill(null)
    );

    const unset = await namesFor({ priorities: [PRIORITY_UNSET_VALUE] });
    expect(unset).toHaveLength(SEED_BRANCHES.length - 4);
    expect(unset.every((row) => row.priority === null)).toBe(true);

    const highOrUnset = await namesFor({
      priorities: [Priority.High, PRIORITY_UNSET_VALUE],
    });
    expect(highOrUnset).toHaveLength(SEED_BRANCHES.length - 3);
  });

  it("keeps a second organization out of the page and every facet", async () => {
    const organizationId = await committedOrganizations.create();
    const otherOrganizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, [
      { branchName: "only-mine", sessions: 1, lastActiveMinutesAgo: 5 },
    ]);
    await seedCorpus(otherOrganizationId, [
      { branchName: "not-mine", sessions: 1, lastActiveMinutesAgo: 5 },
      { branchName: "also-not-mine", sessions: 1, lastActiveMinutesAgo: 6 },
    ]);

    const snapshot = await readSqlSnapshot(
      organizationId,
      operationQueryFor({})
    );

    expect(snapshot.total).toBe(1);
    expect(snapshot.facets.names.options.map((option) => option.id)).toEqual([
      "only-mine",
    ]);
  });

  it("agrees at 7, 30 and 90 days on every sort, keeping unknown and future activity (AC-010, AC-011)", async () => {
    const organizationId = await committedOrganizations.create();
    const dayMinutes = 24 * 60;
    await seedCorpus(organizationId, [
      ...SEED_BRANCHES,
      {
        branchName: "days/3",
        sessions: 1,
        lastActiveMinutesAgo: 3 * dayMinutes,
      },
      {
        branchName: "days/20",
        sessions: 2,
        lastActiveMinutesAgo: 20 * dayMinutes,
      },
      {
        branchName: "days/60",
        sessions: 1,
        lastActiveMinutesAgo: 60 * dayMinutes,
      },
      {
        branchName: "days/120",
        sessions: 1,
        lastActiveMinutesAgo: 120 * dayMinutes,
      },
    ]);
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        UPDATE session_detail
        SET last_activity_at = TIMESTAMP '1970-01-01 00:00:00'
        WHERE artifact_id IN (
          SELECT link.source_id
          FROM artifact_links link
          INNER JOIN artifacts branch ON branch.id = link.target_id
          WHERE branch.organization_id = ${organizationId}::uuid
            AND branch.name = 'feat-alpha'
        )
      `)
    );
    await drainUntilQuiescent();
    const totals = new Map<number, number>();
    for (const days of [7, 30, 90]) {
      for (const sortKey of Object.values(BranchListSortKey)) {
        for (const sortDir of Object.values(BranchListSortDirection)) {
          const operationQuery = operationQueryFor({
            startDate: new Date(NOW.getTime() - days * dayMinutes * 60_000),
            sortKey,
            sortDir,
          });
          const [jsSnapshot, sqlSnapshot] = await Promise.all([
            readJsSnapshot(organizationId, operationQuery),
            readSqlSnapshot(organizationId, operationQuery),
          ]);
          expect(sqlSnapshot, `${days}d ${sortKey} ${sortDir}`).toEqual(
            jsSnapshot
          );
          totals.set(days, sqlSnapshot.total);
          expect(sqlSnapshot.retainedUnavailableCount).toBe(2);
        }
      }
    }
    expect([totals.get(7), totals.get(30), totals.get(90)]).toEqual([
      SEED_BRANCHES.length + 1,
      SEED_BRANCHES.length + 2,
      SEED_BRANCHES.length + 3,
    ]);
  });

  it("reads no input relation of any registered value", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, SEED_BRANCHES);
    await withFixtureRawClient(
      "the PLN-2267 T-8.6 plan-guard ANALYZE",
      (client) => analyzeTables(client, PAGE_PLAN_SEEDED_TABLES)
    );
    const derivationInputs = [
      ...new Set(
        STORED_VALUES.flatMap((value) =>
          value.inputs.map((input) => input.table)
        )
      ),
    ].filter((table) => !PAGE_READ_MODEL_RELATIONS.has(table));
    expect(derivationInputs).toEqual(
      expect.arrayContaining([
        "artifact_links",
        "branch_activity_atoms",
        "branch_file_changes",
        "session_detail",
      ])
    );
    const pageQueries: Partial<BranchListOperationQuery>[] = [
      {},
      { sortKey: BranchListSortKey.Changes },
      { sortKey: BranchListSortKey.Sessions },
      { sortKey: BranchListSortKey.PullRequest },
      { startDate: new Date(NOW.getTime() - 7 * 24 * 60 * 60_000) },
      { locMin: 1, locMax: 50 },
      { search: "alpha" },
    ];
    for (const pageQuery of pageQueries) {
      const query = operationQueryFor(pageQuery);
      const plan = await explainAnalyze(
        branchServerPageSql(
          organizationId,
          query,
          toBranchServerPageQuery(query),
          NOW,
          DEFAULT_BRANCH_STATUS_ORDERING
        )
      );
      for (const table of derivationInputs) {
        expect(
          relationLoops(plan, table),
          `${JSON.stringify(pageQuery)} ${table}`
        ).toEqual([]);
      }
      for (const [relation, aliases] of PAGE_ONE_ROW_JOINS) {
        expect(
          relationScans(plan, relation)
            .map((scan) => scan.Alias)
            .filter((alias) => !aliases.includes(alias ?? "")),
          `${JSON.stringify(pageQuery)} ${relation}`
        ).toEqual([]);
      }
    }
  });

  it("reads the Live activity laterals once per Branch, and the session fallback only without an atom", async () => {
    const organizationId = await committedOrganizations.create();
    await seedCorpus(organizationId, [
      { branchName: "with-atom-1", sessions: 1, lastActiveMinutesAgo: 5 },
      { branchName: "with-atom-2", sessions: 1, lastActiveMinutesAgo: 50 },
      { branchName: "with-atom-3", sessions: 1, lastActiveMinutesAgo: 500 },
      { branchName: "no-atom", sessions: 1, lastActiveMinutesAgo: null },
      { branchName: "ineligible", lastActiveMinutesAgo: 5 },
    ]);
    const candidatePlan = await explainAnalyze(Prisma.sql`
      SELECT a.id, linked_session_activity.last_activity_at
      ${branchCandidateFromClause(BranchCandidateActivity.Live)}
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `);
    expect(relationLoops(candidatePlan, "branch_activity_atoms")).toEqual([5]);
    expect(subqueryRunLoops(candidatePlan, "session_detail")).toEqual([1]);
  });
});

const PAGE_ONE_ROW_JOINS: ReadonlyMap<string, readonly string[]> = new Map([
  ["pull_request_detail", ["list_pull_request", "search_pull_request"]],
  ["github_installation_repositories", ["branch_list_repository"]],
  ["github_installations", ["repository_installation"]],
]);

const PAGE_READ_MODEL_RELATIONS: ReadonlySet<string> = new Set([
  "artifacts",
  "branch_detail",
  ...PAGE_ONE_ROW_JOINS.keys(),
]);

const PAGE_PLAN_SEEDED_TABLES = [
  "artifacts",
  "branch_detail",
  "artifact_links",
  "session_detail",
  "branch_activity_atoms",
  "branch_file_changes",
  "pull_request_detail",
] as const;
