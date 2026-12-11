import {
  BRANCH_CONTRIBUTOR_USER_ID_PARAM,
  BRANCH_SESSION_PRESENCE_PARAM,
  BranchSessionPresence,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { branchListCohortKey } from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_MAX_FILTER_VALUES,
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListLastActiveRange,
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
  RETIRED_BRANCH_LIST_COLLABORATORS_FILTER,
} from "@repo/api/src/types/branch-list-contract";
import { CLOUD_BRANCH_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/branch-list-query-capabilities";
import { BRANCH_LIST_QUERY_VOCABULARY } from "@repo/api/src/types/branch-list-query-registry";
import { Priority } from "@repo/api/src/types/common";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { describe, expect, it } from "vitest";
import {
  BRANCH_LIST_QUERY_PARAM_KEYS,
  branchAnalyticsQuerySchema,
  branchListQuerySchema,
} from "./branch-list-query";
import { toBranchServerPageQuery } from "./branch-server-page-query";

describe("branchListQuerySchema priority (ISS-10332)", () => {
  const serverPage = {
    pageMode: BranchListPageMode.Server,
    limit: BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: 0,
  };

  it("accepts the priority sort and the priorities facet, and carries both into the strict page query", () => {
    const parsed = branchListQuerySchema.parse({
      ...serverPage,
      sortKey: BranchListSortKey.Priority,
      priorities: [Priority.High, PRIORITY_UNSET_VALUE],
    });
    expect(toBranchServerPageQuery(parsed)).toMatchObject({
      sortKey: BranchListSortKey.Priority,
      priorities: [Priority.High, PRIORITY_UNSET_VALUE],
    });
    expect(
      branchListQuerySchema.parse({ ...serverPage, priorities: Priority.Low })
        .priorities
    ).toEqual([Priority.Low]);
    expect(
      toBranchServerPageQuery(branchListQuerySchema.parse(serverPage))
    ).not.toHaveProperty("priorities");
  });

  it("rejects an off-vocabulary priority, and the facet outside server page mode", () => {
    expect(
      branchListQuerySchema.safeParse({ ...serverPage, priorities: ["urgent"] })
        .success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ priorities: [Priority.Low] }).success
    ).toBe(false);
  });
});

describe("branchListQuerySchema server-page vocabulary", () => {
  it("accepts every aligned filter and rejects unsupported or unaligned input", () => {
    const query = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 40,
      names: ["feature/x"],
      owners: ["closedloop:user-1"],
      statuses: [BranchStatus.Review, BranchStatus.Blocked],
      pullRequests: [BranchListPullRequestPresence.Linked],
      lastActiveRanges: [BranchListLastActiveRange.WithinLastHour],
      repositories: ["closedloop-ai/closedloop-ai"],
      tags: ["tag-1"],
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    };

    expect(branchListQuerySchema.parse(query)).toMatchObject(query);
    expect(
      branchListQuerySchema.parse({ ...query, limit: 50, offset: 100 })
    ).toMatchObject({ limit: 50, offset: 100 });
    expect(
      branchListQuerySchema.safeParse({ ...query, limit: 30 }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ ...query, offset: 1 }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ ...query, limit: 50, offset: 40 })
        .success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({
        ...query,
        unsupportedFacet: ["x"],
      }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ ...query, repo: ["acme/web"] }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({
        ...query,
        [BRANCH_SESSION_PRESENCE_PARAM]: BranchSessionPresence.Has,
      }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ names: ["feature/x"] }).success
    ).toBe(false);
  });

  it("keeps every advertised aligned page and canonical filter selection reachable", () => {
    const names = Array.from(
      { length: BRANCH_LIST_MAX_FILTER_VALUES },
      (_, index) => `feature/${index}`
    );
    const query = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 10_020,
      names,
      sortKey: BranchListSortKey.Name,
      sortDir: BranchListSortDirection.Asc,
    };

    expect(branchListQuerySchema.parse(query)).toMatchObject(query);
    expect(
      branchListQuerySchema.safeParse({
        ...query,
        names: [...names, "feature/overflow"],
      }).success
    ).toBe(false);
  });

  it("parses a full server-page query without rewriting its cohort key", () => {
    const wireQuery = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 40,
      startDate: "2026-08-01T00:00:00.000Z",
      endDate: "2026-08-18T23:59:59.999Z",
      names: ["feature/x", "feature/y"],
      owners: ["closedloop:user-1"],
      statuses: [BranchStatus.Open, BranchStatus.Merged],
      pullRequests: [BranchListPullRequestPresence.Linked],
      lastActiveRanges: [BranchListLastActiveRange.WithinLastHour],
      repositories: ["closedloop-ai/closedloop-ai", "closedloop-ai/pensero"],
      tags: ["release", "hotfix"],
      locMin: 5,
      locMax: 500,
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
    };

    expect(branchListCohortKey(branchListQuerySchema.parse(wireQuery))).toBe(
      branchListCohortKey(wireQuery)
    );

    const minimalWireQuery = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    };

    expect(
      branchListCohortKey(branchListQuerySchema.parse(minimalWireQuery))
    ).toBe(branchListCohortKey(minimalWireQuery));
  });

  it("injects internal paging only after analytics omits wire limit and offset", () => {
    expect(
      branchAnalyticsQuerySchema.parse({
        pageMode: BranchListPageMode.Server,
        names: ["feature/x"],
        sortKey: BranchListSortKey.Name,
        sortDir: BranchListSortDirection.Asc,
      })
    ).toMatchObject({
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      names: ["feature/x"],
    });
  });
});

describe("branchListQuerySchema retired parameters", () => {
  const serverPage = {
    pageMode: BranchListPageMode.Server,
    limit: BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: 0,
    owners: ["closedloop:user-1"],
  };
  const collaborators = RETIRED_BRANCH_LIST_COLLABORATORS_FILTER;

  it("drops collaborators= and parses to the same query as without it", () => {
    const parsed = branchListQuerySchema.parse({
      ...serverPage,
      [collaborators]: ["github:2", "github:3"],
    });
    expect(parsed).not.toHaveProperty(collaborators);
    expect(parsed).toEqual(branchListQuerySchema.parse(serverPage));
  });

  it("drops collaborators= on the legacy arm and keeps contributorUserId", () => {
    const contributor = "019c2a66-37e4-7221-9c3b-e159549f4c93";
    const legacy = { [BRANCH_CONTRIBUTOR_USER_ID_PARAM]: contributor };
    const parsed = branchListQuerySchema.parse({
      ...legacy,
      [collaborators]: "github:2",
    });
    expect(parsed).toEqual(branchListQuerySchema.parse(legacy));
    expect(parsed[BRANCH_CONTRIBUTOR_USER_ID_PARAM]).toBe(contributor);
  });

  it("drops a listQuery clause on collaborators and keeps the other clauses", () => {
    const expression = (fields: string[]) =>
      serializeListQueryExpression({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: fields.map((field) => ({
          field,
          operator: ListFilterOperator.IsAnyOf,
          values: ["x"],
        })),
      });
    const page = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
    };
    const parsed = branchListQuerySchema.parse({
      ...page,
      [LIST_QUERY_EXPRESSION_PARAM]: expression([
        collaborators,
        BranchListField.Name,
      ]),
    });
    expect(parsed).not.toHaveProperty(collaborators);
    expect(parsed).toEqual(
      branchListQuerySchema.parse({
        ...page,
        [LIST_QUERY_EXPRESSION_PARAM]: expression([BranchListField.Name]),
      })
    );
    expect(parsed.names).toEqual(["x"]);
  });
});

describe("Branches listQuery vocabulary", () => {
  it("accepts only aligned server cursor requests beside listQuery without changing the cohort", () => {
    const cursor = `v1:${"a".repeat(64)}:50:1795456800000`;
    const query = {
      pageMode: BranchListPageMode.Server,
      limit: 50,
      offset: 0,
      offsetCursor: cursor,
      [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: BranchListField.Name,
            operator: ListFilterOperator.IsAnyOf,
            values: ["feature/example"],
          },
        ],
      }),
    };
    const parsed = branchListQuerySchema.parse(query);
    expect(parsed.offsetCursor).toBe(cursor);
    expect(parsed.names).toEqual(["feature/example"]);
    expect(branchListCohortKey(parsed)).toBe(
      branchListCohortKey(
        branchListQuerySchema.parse({
          pageMode: query.pageMode,
          limit: query.limit,
          offset: query.offset,
          [LIST_QUERY_EXPRESSION_PARAM]: query[LIST_QUERY_EXPRESSION_PARAM],
        })
      )
    );
    expect(
      branchListQuerySchema.safeParse({ ...query, offset: 50 }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ offsetCursor: cursor }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({ ...query, offsetCursor: "invalid" })
        .success
    ).toBe(false);
  });

  it("classifies every param the list schema admits", () => {
    const unclassified = BRANCH_LIST_QUERY_PARAM_KEYS.filter(
      (name) =>
        !(
          BRANCH_LIST_QUERY_VOCABULARY.fieldByLegacyParam.has(name) ||
          Object.hasOwn(BRANCH_LIST_QUERY_VOCABULARY.nonFieldParams, name)
        )
    );
    expect(unclassified).toEqual([]);
  });

  it("declares exactly the statuses and recency buckets the schema reads", () => {
    const fields = CLOUD_BRANCH_LIST_QUERY_CAPABILITY.fields;
    const statuses = fields[BranchListField.Status]?.values ?? [];
    const ranges = fields[BranchListField.LastActivity]?.values ?? [];
    const serverPage = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
    };

    expect(
      branchListQuerySchema.parse({ ...serverPage, statuses: [...statuses] })
    ).toMatchObject({ statuses });
    expect(
      branchListQuerySchema.parse({
        ...serverPage,
        lastActiveRanges: [...ranges],
      })
    ).toMatchObject({ lastActiveRanges: ranges });
    expect(
      branchListQuerySchema.safeParse({ ...serverPage, statuses: ["stale"] })
        .success
    ).toBe(false);
  });
});
