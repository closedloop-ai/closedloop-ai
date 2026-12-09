import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchListCohortScope } from "@repo/api/src/types/branch-list-cohort";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import { Priority } from "@repo/api/src/types/common";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runListPage: vi.fn(),
  runListGroups: vi.fn(),
  getBranchRowsById: vi.fn(),
  projectBranchListRows: vi.fn(),
  attachBranchListPageCostMetadata: vi.fn(),
  db: { marker: "db" },
  enrichment: { marker: "enrichment" },
}));

vi.mock("@/lib/list-compiler/run-list-page", () => ({
  runListPage: mocks.runListPage,
  runListGroups: mocks.runListGroups,
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: (read: (db: unknown) => unknown) => read(mocks.db),
}));

vi.mock("./branch-list-enrichment", () => ({
  retryWithoutFailedBranchListEnrichment: (
    _organizationId: string,
    attempt: (enrichment: unknown) => unknown
  ) => attempt(mocks.enrichment),
}));

vi.mock("./branch-read-service/persisted-row-read", () => ({
  getBranchRowsById: mocks.getBranchRowsById,
}));

vi.mock("./branch-list-projection", () => ({
  projectBranchListRows: mocks.projectBranchListRows,
  attachBranchListPageCostMetadata: mocks.attachBranchListPageCostMetadata,
  sliceBranchListMetadata: () => ({}),
}));

vi.mock("./branch-list-custom-field-values", () => ({
  withBranchListCustomFieldValues: (_organizationId: string, body: unknown) =>
    Promise.resolve(body),
}));

vi.mock("./branch-last-active-instant-report", () => ({
  BranchLastActiveScanScope: { Page: "page" },
  reportImpossibleBranchLastActiveInstants: vi.fn(),
}));

import {
  BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT,
  resetBranchLastActiveCohortThrottle,
} from "./branch-last-active-cohort";
import {
  readBranchListKeyset,
  readBranchListKeysetGroups,
} from "./branch-list-keyset-read";

const PAGE_NOW = "2026-08-20T12:00:00.000Z";
const STATUS_CLAUSE: ListFilterClause = {
  field: BranchListField.Status,
  operator: ListFilterOperator.IsAnyOf,
  values: [BranchStatus.Open],
};

function windowClause(min?: string, max?: string): ListFilterClause {
  return {
    field: BranchListField.LastActivity,
    operator: ListFilterOperator.IsBetween,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    includeEmpty: true,
  };
}

function read(listQuery: ListQueryExpression | undefined) {
  return readBranchListKeyset(
    {
      pageMode: ListPageMode.Keyset,
      limit: 2,
      ...(listQuery === undefined ? {} : { listQuery }),
    },
    { organizationId: "org-1", viewerId: "user-1" },
    DEFAULT_BRANCH_STATUS_ORDERING
  );
}

type ListPageRead = {
  buildDefinition: (now: Date) => Promise<unknown>;
  hydrate: (ids: string[]) => Promise<unknown[]>;
};

function servePage(aggregates: Record<string, unknown> = {}) {
  mocks.runListPage.mockImplementation(async (input: ListPageRead) => {
    await input.buildDefinition(new Date(PAGE_NOW));
    return {
      ok: true,
      page: {
        items: await input.hydrate(["id-2", "id-1"]),
        hasMore: true,
        nextCursor: "next",
        pageInfo: {
          capability: LIST_PAGE_CAPABILITY,
          limit: 2,
          now: PAGE_NOW,
        },
        ...aggregates,
      },
    };
  });
}

describe("readBranchListKeyset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetBranchLastActiveCohortThrottle();
    servePage();
    mocks.getBranchRowsById.mockResolvedValue([{ id: "row" }]);
    mocks.projectBranchListRows.mockResolvedValue({
      items: [{ id: "id-2" }, { id: "id-1" }],
    });
    mocks.attachBranchListPageCostMetadata.mockResolvedValue({
      items: [{ id: "id-2" }, { id: "id-1" }],
    });
  });

  it("hydrates the page ids at the page's instant inside the tightest requested window, and compiles the expression without its windows", async () => {
    const listQuery: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        windowClause("2026-08-01T00:00:00.000Z", "2026-08-20T00:00:00.000Z"),
        STATUS_CLAUSE,
        windowClause("2026-08-10T00:00:00.000Z", "2026-08-25T00:00:00.000Z"),
      ],
    };

    const result = await read(listQuery);

    expect(result).toMatchObject({
      ok: true,
      body: {
        items: [{ id: "id-2" }, { id: "id-1" }],
        hasMore: true,
        nextCursor: "next",
      },
    });
    expect(mocks.runListPage.mock.calls[0]?.[0].request).toEqual({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [STATUS_CLAUSE],
      },
      search: undefined,
      limit: 2,
    });
    expect(mocks.getBranchRowsById.mock.calls).toEqual([
      [mocks.db, "org-1", ["id-2", "id-1"], new Date(PAGE_NOW)],
    ]);
    expect(mocks.projectBranchListRows.mock.calls).toEqual([
      [
        mocks.db,
        "org-1",
        [{ id: "row" }],
        {
          evaluationNow: new Date(PAGE_NOW),
          startDate: new Date("2026-08-10T00:00:00.000Z"),
          endDate: new Date("2026-08-20T00:00:00.000Z"),
        },
        undefined,
        { includeAttributedCost: false, enrichment: mocks.enrichment },
      ],
    ]);
  });

  it("hydrates without a usage window when the request has none, and omits the cohort on a page that carries no total", async () => {
    const result = await read(undefined);

    expect(mocks.projectBranchListRows.mock.calls[0]?.[3]).toEqual({
      evaluationNow: new Date(PAGE_NOW),
    });
    expect(result.ok && "lastActiveCohort" in result.body).toBe(false);
  });

  it("reports a request pageMode=server cannot key through the invalid-cohort event, and serves the page without a cohort", async () => {
    servePage({
      total: 2,
      facets: {
        [BranchListField.LastActivity]: {
          availability: BranchListFacetAvailability.Complete,
          options: [{ value: null, count: 0 }],
        },
      },
    });

    const keyed = await read({
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [windowClause("2026-08-01T00:00:00.000Z")],
    });
    expect(keyed.ok && keyed.body.lastActiveCohort?.total).toBe(2);
    expect(log.warn).not.toHaveBeenCalled();

    const unkeyed = await read({
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        windowClause("2026-08-01T00:00:00.000Z"),
        windowClause(undefined, "2026-08-20T00:00:00.000Z"),
      ],
    });

    expect(unkeyed).toMatchObject({ ok: true, body: { total: 2 } });
    expect(unkeyed.ok && "lastActiveCohort" in unkeyed.body).toBe(false);
    expect(vi.mocked(log.warn).mock.calls).toEqual([
      [
        BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT,
        expect.objectContaining({
          organizationId: "org-1",
          scope: BranchListCohortScope.RequestFilters,
          total: 2,
          occurrences: 1,
        }),
      ],
    ]);
  });

  it("pages one group under its own cursor identity, without aggregates when asked, and serves no cohort for a member page that carries a total", async () => {
    servePage({
      total: 2,
      facets: {
        [BranchListField.LastActivity]: {
          availability: BranchListFacetAvailability.Complete,
          options: [{ value: null, count: 0 }],
        },
      },
    });
    const member = (groupKey: string, includeAggregates?: false) =>
      readBranchListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 2,
          groupBy: BranchListField.Priority,
          groupKey,
          ...(includeAggregates === undefined ? {} : { includeAggregates }),
        },
        { organizationId: "org-1", viewerId: "user-1" },
        DEFAULT_BRANCH_STATUS_ORDERING
      );

    const ungrouped = await read(undefined);
    const high = await member(Priority.High);
    await member(LIST_PAGE_EMPTY_GROUP_KEY, false);

    const [ungroupedCall, highCall, emptyCall] =
      mocks.runListPage.mock.calls.map(([input]) => input);
    expect(ungrouped.ok && ungrouped.body.lastActiveCohort?.total).toBe(2);
    expect(high).toMatchObject({ ok: true, body: { total: 2 } });
    expect(high.ok && "lastActiveCohort" in high.body).toBe(false);
    expect(highCall.request.group).toEqual({
      field: BranchListField.Priority,
      key: Priority.High,
    });
    expect(emptyCall.request.group).toEqual({
      field: BranchListField.Priority,
      key: null,
    });
    expect([highCall.includeAggregates, emptyCall.includeAggregates]).toEqual([
      undefined,
      false,
    ]);
    expect(
      new Set([ungroupedCall.identity, highCall.identity, emptyCall.identity])
        .size
    ).toBe(3);
  });

  it("reads group headers over the request's expression without its windows, and refuses a malformed window before compiling", async () => {
    const groups = {
      groups: [{ key: BranchStatus.Open, count: 3 }],
      total: 3,
      pageInfo: { capability: LIST_PAGE_CAPABILITY, limit: 2, now: PAGE_NOW },
    };
    mocks.runListGroups.mockResolvedValue({ ok: true, groups });
    const headers = (listQuery: ListQueryExpression) =>
      readBranchListKeysetGroups(
        {
          pageMode: ListPageMode.Keyset,
          limit: 2,
          listQuery,
          view: ListPageView.Groups,
          groupBy: BranchListField.Status,
          secondaryGroupBy: BranchListField.Owner,
        },
        { organizationId: "org-1", viewerId: "user-1" },
        DEFAULT_BRANCH_STATUS_ORDERING
      );

    const served = await headers({
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [windowClause("2026-08-01T00:00:00.000Z"), STATUS_CLAUSE],
    });
    const malformed = await headers({
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [windowClause("not-a-date")],
    });

    expect(served).toEqual({ ok: true, body: groups });
    expect(
      mocks.runListGroups.mock.calls.map(([input]) => input.request)
    ).toEqual([
      {
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [STATUS_CLAUSE],
        },
        search: undefined,
        limit: 2,
        groupHeadersBy: {
          field: BranchListField.Status,
          secondary: BranchListField.Owner,
        },
      },
    ]);
    expect(malformed).toMatchObject({
      ok: false,
      refused: { code: ListQueryRefusal.Malformed },
    });
  });

  it("refuses a malformed window before compiling or hydrating anything", async () => {
    const result = await read({
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [windowClause("not-a-date")],
    });

    expect(result).toMatchObject({
      ok: false,
      refused: { code: ListQueryRefusal.Malformed },
    });
    expect(mocks.runListPage).not.toHaveBeenCalled();
    expect(mocks.getBranchRowsById).not.toHaveBeenCalled();
  });
});
