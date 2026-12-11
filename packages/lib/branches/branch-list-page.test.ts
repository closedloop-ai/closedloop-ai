import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_MAX_FILTER_VALUES,
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListLastActiveRange,
  BranchListSortDirection,
  BranchListSortKey,
  type BranchServerPageQuery,
} from "@repo/api/src/types/branch-list-contract";
import { branchServerPageQuerySchema } from "@repo/api/src/types/branch-list-contract-schema";
import {
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import { Priority } from "@repo/api/src/types/common";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { describe, expect, it } from "vitest";
import {
  buildBranchServerPage,
  buildBranchServerPageSnapshot,
} from "./branch-list-page";
import {
  branchServerPageQuery as query,
  branchRow as row,
} from "./branch-list-page.test-fixtures";

const NOW = "2026-08-18T18:00:00.000Z";

describe("Branch server page contract", () => {
  it("repairs an out-of-range page after deterministic unavailable-last sort", () => {
    const rows = Array.from({ length: 47 }, (_, index) =>
      row({
        id: `branch-${index}`,
        branchName: `branch-${String(index).padStart(2, "0")}`,
        lastActivityAt:
          index === 0
            ? ""
            : new Date(Date.parse(NOW) - index * 60_000).toISOString(),
      })
    );

    const result = buildBranchServerPage(rows, query({ offset: 60 }), NOW);

    expect(result.pageInfo).toMatchObject({
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      requestedOffset: 60,
      offset: 40,
      now: NOW,
    });
    expect(result.items).toHaveLength(7);
    expect(result.total).toBe(47);
    expect(result.items.at(-1)?.id).toBe("branch-0");
  });

  it("returns the exact producer cohort with the repaired page", () => {
    const rows = [
      row({ id: "b", branchName: "b" }),
      row({ id: "a", branchName: "a" }),
      row({ id: "merged", status: BranchStatus.Merged }),
    ];

    const snapshot = buildBranchServerPageSnapshot(
      rows,
      query({ statuses: [BranchStatus.Open] }),
      NOW
    );

    expect(snapshot.cohortRows.map((item) => item.id)).toEqual(["a", "b"]);
    expect(snapshot.page.items).toEqual(snapshot.cohortRows);
    expect(snapshot.page.total).toBe(2);
  });

  it("returns zero-aware self-excluding counts and full repository identities", () => {
    const rows = [
      row({ id: "a", owner: "Alice", status: BranchStatus.Open }),
      row({ id: "b", owner: "Alice", status: BranchStatus.Merged }),
      row({
        id: "c",
        owner: "Bob",
        repoFullName: "other/web",
        status: BranchStatus.Open,
      }),
    ];

    const result = buildBranchServerPage(
      rows,
      query({ owners: ["Alice"], statuses: [BranchStatus.Open] }),
      NOW
    );

    expect(result.items.map((item) => item.id)).toEqual(["a"]);
    expect(facetCounts(result.facets.statuses.options)).toEqual({
      [BranchStatus.Open]: 1,
      [BranchStatus.Review]: 0,
      [BranchStatus.Merged]: 1,
      [BranchStatus.Draft]: 0,
      [BranchStatus.Blocked]: 0,
      [BranchStatus.Closed]: 0,
    });
    expect(facetCounts(result.facets.owners.options)).toEqual({
      Alice: 1,
      Bob: 1,
    });
    expect(
      result.facets.repositories.options.map(({ id, label }) => ({ id, label }))
    ).toEqual([
      { id: "acme/web", label: "acme/web" },
      { id: "other/web", label: "other/web" },
    ]);
  });

  it("uses one request instant for half-open Last-active facet buckets", () => {
    const rows = [
      row({ id: "recent", lastActivityAt: "2026-08-18T17:30:00.000Z" }),
      row({ id: "older", lastActivityAt: "2026-08-18T10:00:00.000Z" }),
    ];
    const result = buildBranchServerPage(
      rows,
      query({
        lastActiveRanges: [BranchListLastActiveRange.WithinLastHour],
      }),
      NOW
    );

    expect(result.items.map((item) => item.id)).toEqual(["recent"]);
    expect(facetCounts(result.facets.lastActiveRanges.options)).toEqual({
      [BranchListLastActiveRange.WithinLastHour]: 1,
      [BranchListLastActiveRange.OneToSixHours]: 0,
      [BranchListLastActiveRange.SevenToTwentyFourHours]: 1,
      [BranchListLastActiveRange.OneDayOrMore]: 0,
    });
  });
});

describe("Branch server page status ordering", () => {
  it("orders by the visible label A to Z (ISS-13971)", () => {
    const rows = [
      row({ id: "closed", status: BranchStatus.Closed }),
      row({ id: "open", status: BranchStatus.Open }),
      row({ id: "draft", status: BranchStatus.Draft }),
      row({ id: "merged", status: BranchStatus.Merged }),
      row({ id: "blocked", status: BranchStatus.Blocked }),
      row({ id: "review", status: BranchStatus.Review }),
    ];

    const result = buildBranchServerPage(
      rows,
      query({
        sortKey: BranchListSortKey.Status,
        sortDir: BranchListSortDirection.Asc,
      }),
      NOW
    );

    expect(result.items.map((item) => item.id)).toEqual(LABEL_ASCENDING);
  });

  it("lists the Status facet menu in its own order, not the sort's", () => {
    const rows = [row({ id: "only", status: BranchStatus.Open })];

    const result = buildBranchServerPage(rows, query(), NOW);

    expect(result.facets.statuses.options.map(({ id }) => id)).toEqual([
      "open",
      "review",
      "merged",
      "draft",
      "blocked",
      "closed",
    ]);
  });
});

describe("Branch server page priority (ISS-10332)", () => {
  const rows = [
    row({ id: "low", priority: Priority.Low }),
    row({ id: "unset", priority: null }),
    row({ id: "urgent", priority: Priority.Urgent }),
    row({ id: "unknown-producer" }),
    row({ id: "high", priority: Priority.High }),
    row({ id: "medium", priority: Priority.Medium }),
  ];
  const idsFor = (overrides: Partial<BranchServerPageQuery>) =>
    buildBranchServerPage(rows, query(overrides), NOW).items.map(
      (item) => item.id
    );

  it("orders by the wire ordinal, not the enum spelling, with no-priority rows last in BOTH directions", () => {
    expect(
      idsFor({
        sortKey: BranchListSortKey.Priority,
        sortDir: BranchListSortDirection.Asc,
      })
    ).toEqual(["low", "medium", "high", "urgent", "unknown-producer", "unset"]);
    expect(
      idsFor({
        sortKey: BranchListSortKey.Priority,
        sortDir: BranchListSortDirection.Desc,
      })
    ).toEqual(["urgent", "high", "medium", "low", "unknown-producer", "unset"]);
  });

  it("filters by member, by the unset arm, and by both; an empty selection admits every row", () => {
    expect(
      idsFor({ priorities: [Priority.High, Priority.Low] }).sort()
    ).toEqual(["high", "low"]);
    expect(idsFor({ priorities: [PRIORITY_UNSET_VALUE] })).toEqual(["unset"]);
    expect(
      idsFor({ priorities: [Priority.Urgent, PRIORITY_UNSET_VALUE] }).sort()
    ).toEqual(["unset", "urgent"]);
    expect(idsFor({ priorities: [] })).toHaveLength(rows.length);
  });

  it("drops the priority predicate from no other facet's counted population", () => {
    const page = buildBranchServerPage(
      rows,
      query({ priorities: [Priority.Urgent] }),
      NOW
    );
    expect(
      page.facets.statuses.options.find(
        (option) => option.id === BranchStatus.Open
      )?.count
    ).toBe(1);
  });

  it("rejects an off-vocabulary priority at the strict boundary", () => {
    expect(
      branchServerPageQuerySchema.safeParse(
        query({ priorities: ["CRITICAL" as Priority] })
      ).success
    ).toBe(false);
    expect(
      branchServerPageQuerySchema.safeParse(
        query({ priorities: [Priority.Low, PRIORITY_UNSET_VALUE] })
      ).success
    ).toBe(true);
  });
});

describe("Branch server page status ordering shapes", () => {
  const UNRANKED = "not-a-branch-status" as BranchStatus;

  const statusRows = () => [
    row({ id: "closed", status: BranchStatus.Closed }),
    row({ id: "open", status: BranchStatus.Open }),
    row({ id: "draft", status: BranchStatus.Draft }),
    row({ id: "merged", status: BranchStatus.Merged }),
    row({ id: "blocked", status: BranchStatus.Blocked }),
    row({ id: "review", status: BranchStatus.Review }),
    row({ id: "unranked", status: UNRANKED }),
  ];

  it.each([
    ["default", DEFAULT_BRANCH_STATUS_ORDERING],
    ["root-first", ROOT_FIRST_BRANCH_STATUS_ORDERING],
  ])(
    "sorts the %s page by visible label, unranked last in BOTH directions",
    (_name, ordering) => {
      const asc = buildBranchServerPage(
        statusRows(),
        query({
          sortKey: BranchListSortKey.Status,
          sortDir: BranchListSortDirection.Asc,
        }),
        NOW,
        ordering
      );
      const desc = buildBranchServerPage(
        statusRows(),
        query({
          sortKey: BranchListSortKey.Status,
          sortDir: BranchListSortDirection.Desc,
        }),
        NOW,
        ordering
      );

      expect(asc.items.map((item) => item.id)).toEqual([
        ...LABEL_ASCENDING,
        "unranked",
      ]);
      expect(desc.items.map((item) => item.id)).toEqual([
        ...[...LABEL_ASCENDING].reverse(),
        "unranked",
      ]);
    }
  );

  it("keeps the default Status facet menu order", () => {
    const result = buildBranchServerPage(
      statusRows(),
      query(),
      NOW,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.statuses.options.map(({ id }) => id)).toEqual([
      "open",
      "review",
      "merged",
      "draft",
      "blocked",
      "closed",
    ]);
  });

  it("moves the Status facet menu with the ordering", () => {
    const result = buildBranchServerPage(
      statusRows(),
      query(),
      NOW,
      ROOT_FIRST_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.statuses.options.map(({ id }) => id)).toEqual([
      "draft",
      "open",
      "review",
      "blocked",
      "merged",
      "closed",
    ]);
    expect(result.facets.statuses.options.map(({ label }) => label)).toEqual([
      "Draft",
      "Open",
      "In review",
      "Changes requested",
      "Merged",
      "Closed",
    ]);
  });

  it("partitions the same corpus with no drop and no duplicate under either ordering", () => {
    const corpus = Array.from({ length: 47 }, (_, index) =>
      row({
        id: `branch-${String(index).padStart(2, "0")}`,
        branchName: `feature/${String(index).padStart(2, "0")}`,
        status: PARTITION_STATUSES[index % PARTITION_STATUSES.length],
      })
    );

    for (const ordering of [
      DEFAULT_BRANCH_STATUS_ORDERING,
      ROOT_FIRST_BRANCH_STATUS_ORDERING,
    ]) {
      const whole = buildBranchServerPageSnapshot(
        corpus,
        query({
          sortKey: BranchListSortKey.Status,
          sortDir: BranchListSortDirection.Asc,
        }),
        NOW,
        ordering
      ).cohortRows.map((item) => item.id);
      const paged: string[] = [];
      for (
        let offset = 0;
        offset < corpus.length;
        offset += BRANCH_LIST_SERVER_PAGE_SIZE
      ) {
        paged.push(
          ...buildBranchServerPage(
            corpus,
            query({
              offset,
              sortKey: BranchListSortKey.Status,
              sortDir: BranchListSortDirection.Asc,
            }),
            NOW,
            ordering
          ).items.map((item) => item.id)
        );
      }

      expect(paged).toEqual(whole);
      expect(new Set(paged).size).toBe(corpus.length);
    }
  });
});

const PARTITION_STATUSES: readonly BranchStatus[] = [
  BranchStatus.Closed,
  BranchStatus.Open,
  BranchStatus.Draft,
  BranchStatus.Merged,
  BranchStatus.Blocked,
  BranchStatus.Review,
];

describe("branchServerPageQuerySchema", () => {
  it("rejects unknown fields, unsupported statuses, inverted LOC, and unaligned pages", () => {
    expect(() =>
      branchServerPageQuerySchema.parse({ ...query(), futureFilter: ["x"] })
    ).toThrow();
    expect(() =>
      branchServerPageQuerySchema.parse({
        ...query(),
        statuses: ["not-a-status"],
      })
    ).toThrow();
    expect(() =>
      branchServerPageQuerySchema.parse({ ...query(), locMin: 10, locMax: 9 })
    ).toThrow();
    expect(() =>
      branchServerPageQuerySchema.parse({ ...query(), offset: 1 })
    ).toThrow();
  });

  it("accepts aligned offsets beyond the former ceiling and the full filter cap", () => {
    expect(() =>
      branchServerPageQuerySchema.parse({
        ...query({ offset: 10_020 }),
        names: Array.from(
          { length: BRANCH_LIST_MAX_FILTER_VALUES },
          (_, index) => `feature/${index}`
        ),
      })
    ).not.toThrow();
  });
});

function facetCounts(
  options: readonly { id: string; count: number }[]
): Record<string, number> {
  return Object.fromEntries(options.map((option) => [option.id, option.count]));
}

const LABEL_ASCENDING = [
  "closed",
  "merged",
  "draft",
  "blocked",
  "open",
  "review",
];
