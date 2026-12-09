import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import { describe, expect, it } from "vitest";
import { decodeBranchServerPageRows } from "./branch-server-page-read";
import {
  BranchListSqlAvailabilityMeasure,
  type BranchListSqlRow,
  BranchListSqlRowKind,
} from "./branch-server-page-sql";

describe("decodeBranchServerPageRows", () => {
  it("orders the page by ord, floors a null ord to the front, and drops a null-value page row", () => {
    const rows: BranchListSqlRow[] = [
      pageRow("branch-a", 2),
      pageRow(null, 1),
      pageRow("branch-b", null),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.pageIds).toEqual(["branch-b", "branch-a"]);
  });

  it("orders page rows tied on a null ordinal by unique branch id", () => {
    const rows: BranchListSqlRow[] = [
      pageRow("branch-z", null),
      pageRow("branch-a", null),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.pageIds).toEqual(["branch-a", "branch-z"]);
  });

  it("puts a non-finite page ordinal after finite ordinals", () => {
    const rows: BranchListSqlRow[] = [
      pageRow("branch-invalid", Number.NaN),
      pageRow("branch-valid", 1),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.pageIds).toEqual(["branch-valid", "branch-invalid"]);
  });

  it("reads total/offset/retained scalars and defaults an absent scalar to zero", () => {
    const rows: BranchListSqlRow[] = [
      scalarRow(BranchListSqlRowKind.Total, 7),
      scalarRow(BranchListSqlRowKind.Offset, 3),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.total).toBe(7);
    expect(result.repairedOffset).toBe(3);
    expect(result.retainedUnavailableCount).toBe(0);
  });

  it("falls back to the raw value as a facet option's label when no label was aggregated", () => {
    const rows: BranchListSqlRow[] = [
      facetRow("names", "alice", "Alice", 3),
      facetRow("names", "bob", null, null),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.names.options).toEqual([
      { id: "alice", label: "Alice", count: 3 },
      { id: "bob", label: "bob", count: 0 },
    ]);
  });

  it("excludes a null-valued row and a different-facet row from a facet's options", () => {
    const rows: BranchListSqlRow[] = [
      facetRow("names", "alice", "Alice", 3),
      { ...facetRow("names", "", null, 5), value: null },
      facetRow("owners", "someone", "Someone", 9),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.names.options).toEqual([
      { id: "alice", label: "Alice", count: 3 },
    ]);
  });

  it("breaks a facet-option label tie by id so equal-label options sort deterministically", () => {
    const rows: BranchListSqlRow[] = [
      facetRow("names", "b-id", "Same Label", 1),
      facetRow("names", "a-id", "Same Label", 2),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.names.options.map((option) => option.id)).toEqual([
      "a-id",
      "b-id",
    ]);
  });

  it("folds the owners availability tallies into an Incomplete facet state", () => {
    const rows: BranchListSqlRow[] = [
      availabilityRow("owners", BranchListSqlAvailabilityMeasure.Rows, 5),
      availabilityRow(
        "owners",
        BranchListSqlAvailabilityMeasure.NonComplete,
        2
      ),
      availabilityRow(
        "owners",
        BranchListSqlAvailabilityMeasure.Unavailable,
        0
      ),
      facetRow("owners", "someone", "Someone", 1),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.owners.availability).toBe(
      BranchListFacetAvailability.Incomplete
    );
  });

  it("does not mistake a same-named Facet-kind row for an Availability tally", () => {
    const rows: BranchListSqlRow[] = [
      facetRow("owners", BranchListSqlAvailabilityMeasure.Rows, null, 3),
      facetRow("owners", BranchListSqlAvailabilityMeasure.Unavailable, null, 3),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.owners.availability).toBe(
      BranchListFacetAvailability.Complete
    );
  });

  it("emits the retired Collaborators facet whatever the rows carry", () => {
    const rows: BranchListSqlRow[] = [
      facetRow("collaborators", "github:9", "reviewer", 3),
      availabilityRow(
        "collaborators",
        BranchListSqlAvailabilityMeasure.Rows,
        3
      ),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.collaborators).toEqual({
      availability: BranchListFacetAvailability.Unavailable,
      options: [],
    });
  });

  it("ignores an availability row with no facet name", () => {
    const rows: BranchListSqlRow[] = [
      {
        kind: BranchListSqlRowKind.Availability,
        facet: null,
        value: BranchListSqlAvailabilityMeasure.Rows,
        label: null,
        count: 9,
        ord: null,
      },
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.owners.availability).toBe(
      BranchListFacetAvailability.Complete
    );
  });

  it("treats a null availability tally count as zero rather than dropping the measure", () => {
    const rows: BranchListSqlRow[] = [
      {
        kind: BranchListSqlRowKind.Availability,
        facet: "owners",
        value: BranchListSqlAvailabilityMeasure.Rows,
        label: null,
        count: null,
        ord: null,
      },
      availabilityRow(
        "owners",
        BranchListSqlAvailabilityMeasure.Unavailable,
        0
      ),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.owners.availability).toBe(
      BranchListFacetAvailability.Complete
    );
  });

  it("labels a repository option with its short display name", () => {
    const rows: BranchListSqlRow[] = [
      facetRow(
        "repositories",
        "closedloop-ai/closedloop-ai",
        "closedloop-ai/closedloop-ai",
        4
      ),
    ];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.repositories.options).toEqual([
      {
        id: "closedloop-ai/closedloop-ai",
        label: "closedloop-ai",
        count: 4,
      },
    ]);
  });

  it("reports every fixed status option even when the corpus never produced a row for it", () => {
    const rows: BranchListSqlRow[] = [];

    const result = decodeBranchServerPageRows(
      rows,
      DEFAULT_BRANCH_STATUS_ORDERING
    );

    expect(result.facets.statuses.options.map((option) => option.id)).toEqual(
      DEFAULT_BRANCH_STATUS_ORDERING.order
    );
    expect(
      result.facets.statuses.options.every((option) => option.count === 0)
    ).toBe(true);
  });
});

function pageRow(value: string | null, ord: number | null): BranchListSqlRow {
  return {
    kind: BranchListSqlRowKind.Page,
    facet: null,
    value,
    label: null,
    count: null,
    ord,
  };
}

function scalarRow(
  kind: BranchListSqlRowKind,
  count: number
): BranchListSqlRow {
  return { kind, facet: null, value: null, label: null, count, ord: null };
}

function facetRow(
  facet: string,
  value: string,
  label: string | null,
  count: number | null
): BranchListSqlRow {
  return {
    kind: BranchListSqlRowKind.Facet,
    facet,
    value,
    label,
    count,
    ord: null,
  };
}

function availabilityRow(
  facet: string,
  measure: BranchListSqlAvailabilityMeasure,
  count: number
): BranchListSqlRow {
  return {
    kind: BranchListSqlRowKind.Availability,
    facet,
    value: measure,
    label: null,
    count,
    ord: null,
  };
}
