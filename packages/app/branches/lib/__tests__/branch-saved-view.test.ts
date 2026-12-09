import { describe, expect, it } from "vitest";
import { parseBranchSavedView } from "../branch-saved-view";
import {
  BranchSortDir,
  BranchSortKey,
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
} from "../branch-sort-group";

describe("parseBranchSavedView hiddenSummaryCards (ISS-12664)", () => {
  const base = { sortKey: "name", sortDir: "asc" };

  it("keeps string ids, including ones this build does not know", () => {
    expect(
      parseBranchSavedView({
        ...base,
        hiddenSummaryCards: ["merge_rate", "card_from_a_newer_build"],
      })?.hiddenSummaryCards
    ).toEqual(["merge_rate", "card_from_a_newer_build"]);
  });

  it("drops non-string entries and degrades a non-array to []", () => {
    expect(
      parseBranchSavedView({
        ...base,
        hiddenSummaryCards: ["merge_rate", 7, null],
      })?.hiddenSummaryCards
    ).toEqual(["merge_rate"]);
    expect(
      parseBranchSavedView({ ...base, hiddenSummaryCards: "merge_rate" })
        ?.hiddenSummaryCards
    ).toEqual([]);
    expect(
      parseBranchSavedView({ ...base, hiddenSummaryCards: null })
        ?.hiddenSummaryCards
    ).toEqual([]);
  });
});

describe("parseBranchSavedView", () => {
  it("accepts a well-formed view", () => {
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        dateRange: "30d",
        hiddenColumns: ["points", "checks"],
        columnOrder: ["repo", "owner"],
        columnWidths: { repo: 200 },
      })
    ).toEqual({
      sortKey: "name",
      sortDir: "asc",
      dateRange: "30d",
      hiddenColumns: ["points", "checks"],
      columnOrder: ["repo", "owner"],
      columnWidths: { repo: 200 },
      hiddenSummaryCards: [],
      viewStateVersions: {},
    });
  });

  it("FEA-4021: defaults columnOrder to [] and drops non-string entries", () => {
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        columnOrder: ["repo", 7, null, "owner"],
      })?.columnOrder
    ).toEqual(["repo", "owner"]);
    expect(
      parseBranchSavedView({ sortKey: "name", sortDir: "asc" })?.columnOrder
    ).toEqual([]);
  });

  it("FEA-4168: defaults columnWidths to {} and drops malformed entries", () => {
    expect(
      parseBranchSavedView({ sortKey: "name", sortDir: "asc" })?.columnWidths
    ).toEqual({});
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        columnWidths: { repo: 200, owner: -5, status: "wide", checks: 0 },
      })?.columnWidths
    ).toEqual({ repo: 200 });
  });

  it("FEA-4168: degrades a non-object columnWidths to {}", () => {
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        columnWidths: ["not", "an", "object"],
      })?.columnWidths
    ).toEqual({});
  });

  it("FEA-4004: tolerates a legacy persisted showHidden key", () => {
    const parsed = parseBranchSavedView({
      sortKey: "name",
      sortDir: "asc",
      dateRange: "30d",
      hiddenColumns: ["points"],
      showHidden: true,
    });
    expect(parsed).toEqual({
      sortKey: "name",
      sortDir: "asc",
      dateRange: "30d",
      hiddenColumns: ["points"],
      columnOrder: [],
      columnWidths: {},
      hiddenSummaryCards: [],
      viewStateVersions: {},
      showHidden: true,
    });
    expect(parsed).toHaveProperty("showHidden");
  });

  it("ISS-9447 M5: keeps a key only a NEWER build names", () => {
    const parsed = parseBranchSavedView({
      sortKey: "name",
      sortDir: "asc",
      futureDimension: { mode: "compact" },
    });
    expect(parsed?.futureDimension).toEqual({ mode: "compact" });
    expect(parsed?.sortKey).toBe(BranchSortKey.Name);
    expect(parsed?.dateRange).toBe("7d");
  });

  it("ISS-9447 M5: validates the version envelope rather than passing it through", () => {
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        viewStateVersions: {
          columnOrder: 2,
          sort: 5_000_000,
          hiddenColumns: "one",
        },
      })?.viewStateVersions
    ).toEqual({ columnOrder: 2 });
    expect(
      parseBranchSavedView({
        sortKey: "name",
        sortDir: "asc",
        viewStateVersions: "corrupt",
      })
    ).toMatchObject({ sortKey: BranchSortKey.Name, viewStateVersions: {} });
  });

  it("defaults the time window to 7d when absent", () => {
    expect(
      parseBranchSavedView({ sortKey: "name", sortDir: "asc" })?.dateRange
    ).toBe("7d");
  });

  it("rejects non-objects", () => {
    expect(parseBranchSavedView(null)).toBeNull();
    expect(parseBranchSavedView("nope")).toBeNull();
  });

  it("ISS-9447 M5: falls back on an unusable sort instead of nulling the view", () => {
    const badKey = parseBranchSavedView({
      sortKey: "bogus",
      sortDir: BranchSortDir.Asc,
      dateRange: "30d",
      hiddenColumns: ["points"],
      columnOrder: ["repo"],
    });
    expect(badKey?.sortKey).toBe(DEFAULT_BRANCH_SORT_KEY);
    expect(badKey?.sortDir).toBe(BranchSortDir.Asc);
    expect(badKey?.dateRange).toBe("30d");
    expect(badKey?.hiddenColumns).toEqual(["points"]);
    expect(badKey?.columnOrder).toEqual(["repo"]);

    expect(
      parseBranchSavedView({
        sortKey: BranchSortKey.Priority,
        sortDir: BranchSortDir.Asc,
      })?.sortKey
    ).toBe(BranchSortKey.Priority);

    const badDir = parseBranchSavedView({
      sortKey: BranchSortKey.Name,
      sortDir: "sideways",
      hiddenColumns: ["points"],
    });
    expect(badDir?.sortDir).toBe(DEFAULT_BRANCH_SORT_DIR);
    expect(badDir?.sortKey).toBe(BranchSortKey.Name);
    expect(badDir?.hiddenColumns).toEqual(["points"]);

    const absent = parseBranchSavedView({ dateRange: "90d" });
    expect(absent?.sortKey).toBe(DEFAULT_BRANCH_SORT_KEY);
    expect(absent?.sortDir).toBe(DEFAULT_BRANCH_SORT_DIR);
    expect(absent?.dateRange).toBe("90d");
  });

  it("defaults hiddenColumns to [] and drops non-string entries", () => {
    expect(
      parseBranchSavedView({
        sortKey: "lastActivity",
        sortDir: "desc",
        hiddenColumns: ["points", 7, null],
      })?.hiddenColumns
    ).toEqual(["points"]);
    expect(
      parseBranchSavedView({
        sortKey: "lastActivity",
        sortDir: "desc",
      })?.hiddenColumns
    ).toEqual([]);
  });
});
