import {
  SESSION_COST_BUCKETS,
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ListFilterOperator } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import {
  RETIRED_DISPLAY_FACET_SPELLINGS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mocks as dbMocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import type {
  AgentSessionListQuery,
  AgentSessionUsageQuery,
} from "../validators";
import {
  sessionAutonomySql,
  sessionChangePresenceSql,
  sessionCostBucketSql,
  sessionPrAssociationSql,
} from "./session-list-field-sql";
import { sessionListLegacyFilterClauses } from "./session-list-legacy-request";
import { SESSION_COST_SORT_BY } from "./session-sort-rules";
import {
  compileSessionSummaryCohorts,
  sessionSummaryCohortRecordRows,
} from "./session-summary-cohort";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const TEAM_ID = "22222222-2222-7222-8222-222222222222";
const USER_ID = "33333333-3333-7333-8333-333333333333";
const PROJECT_SCOPE_ID = "44444444-4444-7444-8444-444444444444";
const PROJECT_FACET_ID = "55555555-5555-7555-8555-555555555555";
const WINDOW_START = "2026-06-01T00:00:00.000Z";
const WINDOW_END = "2026-06-25T00:00:00.000Z";
const COMPLETED_AFTER = "2026-06-20T00:00:00.000Z";
const TRUE_SQL = "TRUE";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Sessions summary cohort: the list's filters (ISS-13034)", () => {
  it("never narrows on a cost SORT, and reads no candidate set (ISS-6892)", async () => {
    const listParams: AgentSessionListQuery = { sortBy: SESSION_COST_SORT_BY };
    const [unsorted, costSorted] = await Promise.all([
      cohortWhere({}),
      cohortWhere(listParams),
    ]);

    expect(costSorted.sql).toBe(unsorted.sql);
    expect(costSorted.values).toEqual(unsorted.values);
    expect(dbMocks.withDb).not.toHaveBeenCalled();
  });

  it("narrows a cost FILTER on the stored cost in SQL, and adds no cost clause unfiltered (ISS-7176)", async () => {
    const [filtered, unfiltered] = await Promise.all([
      cohortWhere({ costBuckets: ["under_1"] }),
      cohortWhere({}),
    ]);

    expect(filtered.sql).toContain("sd.estimated_cost");
    expect(unfiltered.sql).not.toContain("sd.estimated_cost");
    expect(dbMocks.withDb).not.toHaveBeenCalled();
  });

  it("ANDs the scope, the completion boundary, the window and the facets", async () => {
    const where = await cohortWhere({
      viewerScope: AgentSessionViewerScope.Team,
      teamId: TEAM_ID,
      userId: USER_ID,
      projectId: PROJECT_SCOPE_ID,
      projectIds: [PROJECT_FACET_ID],
      statuses: [SESSION_STATUS.ACTIVE],
      completedAfter: COMPLETED_AFTER,
      startDate: WINDOW_START,
    });

    for (const predicate of [
      "tm.team_id = ?::uuid",
      "a.assignee_id = ?::uuid",
      "a.project_id = ?::uuid",
      "pd.project_id = ANY(?::uuid[])",
      "a.status IN (?)",
      "sd.session_ended_at >=",
      "sd.last_activity_at) >=",
    ]) {
      expect(where.sql, predicate).toContain(predicate);
    }
    expect(where.sql).not.toMatch(OR_PATTERN);
    expect(where.values).toEqual(
      expect.arrayContaining([
        ORG_ID,
        TEAM_ID,
        USER_ID,
        PROJECT_SCOPE_ID,
        [PROJECT_FACET_ID],
        SESSION_STATUS.ACTIVE,
        COMPLETED_AFTER,
        WINDOW_START,
      ])
    );
  });

  it("filters the Model facet on the primary model, not the token-usage rows (FEA-4303)", async () => {
    const where = await cohortWhere({ models: ["claude-haiku"] });

    expect(where.sql).toContain("sd.model = ANY(?::text[])");
    expect(where.sql).not.toContain("token_usage");
  });

  it("matches a search term literally: % and _ are escaped on every column (ISS-13007)", async () => {
    const where = await cohortWhere({ search: "100%_done" });
    const columns = where.sql.match(ILIKE_PATTERN) ?? [];

    expect(columns.length).toBeGreaterThan(0);
    expect(where.sql.match(ILIKE_ESCAPE_PATTERN)).toHaveLength(columns.length);
    expect(
      where.values.filter((value) => value === String.raw`%100\%\_done%`)
    ).toHaveLength(columns.length);
  });

  it.each(RETIRED_DISPLAY_FACET_SPELLINGS)(
    "makes an all-retired status selection (%s) admit nothing rather than match a stored literal (ISS-10629)",
    async (retired) => {
      const where = await cohortWhere({ statuses: [retired] });

      expect(where.sql).not.toContain("a.status IN");
      expect(where.sql).toContain("FALSE");
      expect(where.values).not.toContain(retired);
    }
  );

  it("drops retired values from a MIXED status selection and keeps the persisted ones (ISS-10629)", async () => {
    const where = await cohortWhere({
      statuses: [
        SESSION_STATUS.ACTIVE,
        ...RETIRED_DISPLAY_FACET_SPELLINGS,
        SESSION_STATUS.ERROR,
      ],
    });

    expect(where.sql).toContain("a.status IN (?,?)");
    expect(where.values).toEqual(
      expect.arrayContaining([SESSION_STATUS.ACTIVE, SESSION_STATUS.ERROR])
    );
    for (const retired of RETIRED_DISPLAY_FACET_SPELLINGS) {
      expect(where.values).not.toContain(retired);
    }
  });
});

describe("legacy Sessions params as list clauses (ISS-13034)", () => {
  it.each([
    ["only a lower bound", { startDate: WINDOW_START }, { min: WINDOW_START }],
    ["only an upper bound", { endDate: WINDOW_END }, { max: WINDOW_END }],
  ])(
    "windows Last activity with %s, writing only that bound",
    (_name, filters, bound) => {
      expect(sessionListLegacyFilterClauses(filters).clauses).toStrictEqual([
        {
          field: SessionListField.LastActivity,
          operator: ListFilterOperator.IsBetween,
          ...bound,
        },
      ]);
    }
  );

  it("adds no clause for an empty selection", () => {
    expect(
      sessionListLegacyFilterClauses({
        statuses: [],
        priorities: [],
        projectIds: [],
        costBuckets: [],
        autonomyTiers: [],
      }).clauses
    ).toEqual([]);
  });

  it("adds no search term for a blank one", () => {
    expect(sessionListLegacyFilterClauses({ search: "   " }).search).toBe(
      undefined
    );
  });
});

describe("Sessions facet predicates (ISS-13034)", () => {
  it("treats an exhaustive cost selection as no narrowing (ISS-4481)", () => {
    expect(
      sessionCostBucketSql([
        ...SESSION_COST_BUCKETS.map((bucket) => bucket.id),
        SESSION_UNKNOWN_COST_BUCKET_ID,
      ]).sql
    ).toBe(TRUE_SQL);
  });

  it("drops a cost bucket id the vocabulary does not know", () => {
    expect(sessionCostBucketSql(["not-a-bucket"]).sql).toBe(TRUE_SQL);
    expect(sessionCostBucketSql(["not-a-bucket", "from_1_to_10"])).toEqual(
      sessionCostBucketSql(["from_1_to_10"])
    );
  });

  it.each([
    ["autonomy tier", sessionAutonomySql, "guided"],
    [
      "change-presence",
      sessionChangePresenceSql,
      SessionChangePresenceId.HasChanges,
    ],
    [
      "PR-association",
      (options: readonly string[]) => sessionPrAssociationSql(ORG_ID, options),
      SessionPrAssociationId.NoPr,
    ],
  ])(
    "ignores an unrecognized %s option, alone or beside a recognized one",
    (_name, build, recognized) => {
      expect(build(["bogus"]).sql).toBe(TRUE_SQL);
      expect(build(["bogus", recognized])).toEqual(build([recognized]));
    }
  );

  it("bounds the mixed autonomy tier on both ends and leaves high open above", () => {
    const mixed = sessionAutonomySql(["mixed"]);
    const high = sessionAutonomySql(["high"]);

    expect(mixed.sql).toContain("sd.autonomy >= ? AND sd.autonomy < ?");
    expect(mixed.values).toEqual([35, 70]);
    expect(high.sql).toContain("sd.autonomy >= ?");
    expect(high.sql).not.toContain("sd.autonomy <");
    expect(high.values).toEqual([70]);
  });
});

describe("Sessions summary cohort records (ISS-13034)", () => {
  it("reads the cohort's rows and their copies, bound to the caller's org", async () => {
    const { cohort } = await compileSessionSummaryCohorts({
      organizationId: ORG_ID,
      filters: {},
    });
    const records = sessionSummaryCohortRecordRows(ORG_ID, cohort);

    expect(records.whereSql.sql).toMatch(RECORDS_WHERE_PREFIX);
    expect(records.whereSql.values[0]).toBe(ORG_ID);
    expect(records.idSql.sql).toContain(
      "WHERE r.organization_id = ?::uuid\n      AND r.canonical_copy_id IN ("
    );
    expect(records.idSql.sql).toContain(
      `SELECT c.id FROM (${cohort.idSql.sql}) c`
    );
  });
});

const OR_PATTERN = /\bOR\b/;
const ILIKE_PATTERN = /ILIKE \?/g;
const ILIKE_ESCAPE_PATTERN = /ILIKE \? ESCAPE '\\'/g;
const RECORDS_WHERE_PREFIX =
  /^sd\.organization_id = \?::uuid\s+AND sd\.artifact_id IN \(/;

async function cohortWhere(filters: AgentSessionUsageQuery) {
  const { cohort } = await compileSessionSummaryCohorts({
    organizationId: ORG_ID,
    filters,
  });
  return cohort.whereSql;
}
