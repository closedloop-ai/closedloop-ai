import { describe, expect, it } from "vitest";
import {
  buildGroups,
  FIXTURE_ORDER,
  ROWS,
  sortRows,
} from "../stories/grid-table-v2-story-model";

describe("sortRows", () => {
  it("sorts the name column by the row's title", () => {
    const titles = sortRows(ROWS, "name", "asc").map((row) => row.title);

    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
    expect(titles).not.toEqual(ROWS.map((row) => row.title));
  });

  it("sorts the updated column by the sortable date rather than the row's own order", () => {
    expect(sortRows(ROWS, "updated", "asc").map((row) => row.id)).toEqual([
      "artifact-4",
      "artifact-3",
      "artifact-2",
      "artifact-1",
    ]);
  });

  it("orders a cross-year date by its sortable value, not by its label", () => {
    const later = {
      ...ROWS[0],
      id: "artifact-later",
      updated: "Apr 3, 2027",
      updatedAt: "2027-04-03",
    };

    expect(
      sortRows([later, ...ROWS], "updated", "asc").map((row) => row.id)
    ).toEqual([
      "artifact-4",
      "artifact-3",
      "artifact-2",
      "artifact-1",
      "artifact-later",
    ]);
  });

  it("leaves the order alone for a column no row carries a value for", () => {
    expect(sortRows(ROWS, "not-a-column", "asc").map((row) => row.id)).toEqual(
      FIXTURE_ORDER
    );
  });

  it("returns a copy rather than sorting the shared fixture in place", () => {
    sortRows(ROWS, "name", "desc");

    expect(ROWS.map((row) => row.id)).toEqual(FIXTURE_ORDER);
  });
});

describe("buildGroups", () => {
  it("groups every row under the value it sorts by", () => {
    const groups = buildGroups(ROWS, "status");

    const grouped = groups?.flatMap((group) =>
      group.items.map((row) => row.id)
    );
    expect(grouped?.slice().sort()).toEqual([...FIXTURE_ORDER].sort());
    for (const group of groups ?? []) {
      expect(group.items.map((row) => row.status)).toEqual(
        group.items.map(() => group.key)
      );
    }
  });

  it("collapses every row into one empty band for a column with no values", () => {
    const groups = buildGroups(ROWS, "not-a-column");

    expect(groups).toEqual([{ key: "", label: "", items: [...ROWS] }]);
  });

  it("reports no grouping at all when no column is chosen", () => {
    expect(buildGroups(ROWS, null)).toBeUndefined();
  });
});
