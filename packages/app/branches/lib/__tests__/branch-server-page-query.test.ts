import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import {
  BranchSessionPresence,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { branchListCohortKey } from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_MAX_OFFSET,
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListLastActiveRange,
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { branchServerPageQuerySchema } from "@repo/api/src/types/branch-list-contract-schema";
import { Priority } from "@repo/api/src/types/common";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { resolveMaxPageIndex } from "@repo/api/src/utils/math";
import { describe, expect, it } from "vitest";
import type { BranchFilters } from "../branch-row";
import { DEFAULT_BRANCH_FILTERS } from "../branch-row";
import { buildBranchServerPageFilters } from "../branch-server-page-query";

const CONSUMER_PAGE = 2;
const CONSUMER_START_DATE = "2026-08-01T00:00:00.000Z";
const CONSUMER_END_DATE = "2026-08-18T23:59:59.999Z";

const FACET_WIRE_KEYS = {
  names: "names",
  statuses: "statuses",
  owners: "owners",
  repos: "repositories",
  pullRequests: "pullRequests",
  lastActiveRanges: "lastActiveRanges",
  tags: "tags",
  priorities: "priorities",
  locMin: "locMin",
  locMax: "locMax",
  sessionPresence: null,
} satisfies Record<keyof BranchFilters, keyof BranchQueryFilters | null>;

const EXERCISED_BRANCH_FILTERS = {
  names: ["feature/x", " feature/padded "],
  statuses: [BranchStatus.Open, BranchStatus.Merged],
  owners: ["closedloop:user-1"],
  repos: ["closedloop-ai/closedloop-ai", "closedloop-ai/pensero"],
  pullRequests: [BranchListPullRequestPresence.Linked],
  lastActiveRanges: [BranchListLastActiveRange.WithinLastHour],
  tags: ["release ", " hotfix"],
  priorities: [Priority.High, PRIORITY_UNSET_VALUE],
  sessionPresence: [BranchSessionPresence.Has],
  locMin: 5,
  locMax: 500,
} satisfies BranchFilters & Record<keyof BranchFilters, unknown>;

describe("branch server-page consumer query", () => {
  it("keys identically to the Desktop producer's post-coercion query", () => {
    const consumerFilters = buildBranchServerPageFilters({
      filters: EXERCISED_BRANCH_FILTERS,
      page: CONSUMER_PAGE,
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
      startDate: CONSUMER_START_DATE,
      endDate: CONSUMER_END_DATE,
    });
    const producerQuery = branchServerPageQuerySchema.parse(consumerFilters);

    expect(branchListCohortKey(consumerFilters)).toBe(
      branchListCohortKey(producerQuery)
    );
  });

  it("sends no search term", () => {
    const built = buildBranchServerPageFilters({
      filters: EXERCISED_BRANCH_FILTERS,
      page: CONSUMER_PAGE,
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
      startDate: CONSUMER_START_DATE,
      endDate: CONSUMER_END_DATE,
    });
    const searchWireKey: keyof BranchQueryFilters = "search";
    expect(built).not.toHaveProperty(searchWireKey);
  });

  it("keys one filter set identically across its pages and sorts", () => {
    const atPage = (page: number, sortDir: BranchListSortDirection) =>
      branchListCohortKey(
        buildBranchServerPageFilters({
          filters: { ...DEFAULT_BRANCH_FILTERS, owners: ["closedloop:user-1"] },
          page,
          sortKey: BranchListSortKey.Owner,
          sortDir,
          startDate: "2026-08-01T00:00:00.000Z",
        })
      );

    expect(atPage(3, BranchListSortDirection.Desc)).toBe(
      atPage(0, BranchListSortDirection.Asc)
    );
  });

  it("maps every active control under its wire name", () => {
    expect(
      buildBranchServerPageFilters({
        filters: EXERCISED_BRANCH_FILTERS,
        page: CONSUMER_PAGE,
        sortKey: BranchListSortKey.Owner,
        sortDir: BranchListSortDirection.Asc,
        startDate: CONSUMER_START_DATE,
        endDate: CONSUMER_END_DATE,
      })
    ).toEqual({
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: CONSUMER_PAGE * BRANCH_LIST_SERVER_PAGE_SIZE,
      startDate: CONSUMER_START_DATE,
      endDate: CONSUMER_END_DATE,
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
      ...expectedWireFacets(),
    });
  });

  it("omits empty facets and the legacy-only session-presence control", () => {
    expect(
      buildBranchServerPageFilters({
        filters: {
          ...DEFAULT_BRANCH_FILTERS,
          sessionPresence: [BranchSessionPresence.Has],
        },
        page: 0,
        sortKey: BranchListSortKey.Owner,
        sortDir: BranchListSortDirection.Asc,
      })
    ).toEqual({
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      sortKey: BranchListSortKey.Owner,
      sortDir: BranchListSortDirection.Asc,
    });
  });

  it("maps the Grid Table v2 page size into the server page boundary", () => {
    expect(
      buildBranchServerPageFilters({
        filters: DEFAULT_BRANCH_FILTERS,
        page: 2,
        pageSize: 50,
        sortKey: BranchListSortKey.LastActivity,
        sortDir: BranchListSortDirection.Desc,
      })
    ).toEqual({
      pageMode: BranchListPageMode.Server,
      limit: 50,
      offset: 100,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    });
  });

  it("clamps an over-cap page to the last servable offset (ISS-10434)", () => {
    const pageSize = 25;
    const maxPage = resolveMaxPageIndex(BRANCH_LIST_MAX_OFFSET, pageSize);
    const result = buildBranchServerPageFilters({
      filters: DEFAULT_BRANCH_FILTERS,
      page: 400_000_000_000_000,
      pageSize,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(result.offset).toBe(maxPage * pageSize);
    expect(Number.isSafeInteger(result.offset)).toBe(true);
    expect(result.offset).toBeLessThanOrEqual(BRANCH_LIST_MAX_OFFSET);
  });

  it("leaves a normal page unchanged after the clamp (ISS-10434)", () => {
    const result = buildBranchServerPageFilters({
      filters: DEFAULT_BRANCH_FILTERS,
      page: 3,
      pageSize: 25,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(result.offset).toBe(75);
  });
});

function expectedWireFacets(): Record<string, unknown> {
  const expected: Record<string, unknown> = {};
  for (const [facet, wireKey] of Object.entries(FACET_WIRE_KEYS)) {
    if (wireKey !== null) {
      expected[wireKey] =
        EXERCISED_BRANCH_FILTERS[facet as keyof BranchFilters];
    }
  }
  return expected;
}
