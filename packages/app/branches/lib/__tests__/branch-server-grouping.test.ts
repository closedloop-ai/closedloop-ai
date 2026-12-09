import {
  BranchListGroupField,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { describe, expect, it } from "vitest";
import {
  branchGroupCellFilters,
  branchGroupPopulationFilters,
  branchServerGrouping,
} from "../branch-server-grouping";

describe("branchServerGrouping (ISS-14421)", () => {
  it("maps each groupable column to the field the server counts", () => {
    expect(branchServerGrouping("repo", "priority")).toEqual({
      groupBy: BranchListGroupField.Repository,
      secondaryGroupBy: BranchListGroupField.Priority,
    });
    expect(branchServerGrouping("owner", null)).toEqual({
      groupBy: BranchListGroupField.Owner,
    });
  });

  it("keeps the page bands for no grouping or a column the server cannot group", () => {
    expect(branchServerGrouping(undefined, undefined)).toBeNull();
    expect(branchServerGrouping(null, null)).toBeNull();
    expect(branchServerGrouping("tags", null)).toBeNull();
    expect(branchServerGrouping("status", "tags")).toBeNull();
  });
});

describe("branchGroupCellFilters (ISS-14421)", () => {
  const population = branchGroupPopulationFilters({
    pageMode: BranchListPageMode.Server,
    limit: 20,
    offset: 40,
    repositories: ["acme/web", "acme/api"],
  });

  it("drops the page and narrows each grouped dimension to the cell's keys", () => {
    expect(population).toEqual({
      pageMode: BranchListPageMode.Server,
      repositories: ["acme/web", "acme/api"],
    });
    expect(
      branchGroupCellFilters(
        population,
        {
          groupBy: BranchListGroupField.Repository,
          secondaryGroupBy: BranchListGroupField.Status,
        },
        "acme/web",
        "merged"
      )
    ).toEqual({
      pageMode: BranchListPageMode.Server,
      repositories: ["acme/web"],
      statuses: ["merged"],
    });
  });

  it("names the unset priority band by the filter's unset token", () => {
    expect(
      branchGroupCellFilters(
        population,
        { groupBy: BranchListGroupField.Priority },
        null,
        undefined
      )?.priorities
    ).toEqual([PRIORITY_UNSET_VALUE]);
  });

  it("reads no cell for a priority key this build cannot name, never the unset band", () => {
    expect(
      branchGroupCellFilters(
        population,
        { groupBy: BranchListGroupField.Priority },
        "FUTURE_PRIORITY",
        undefined
      )
    ).toBeNull();
    expect(
      branchGroupCellFilters(
        population,
        {
          groupBy: BranchListGroupField.Repository,
          secondaryGroupBy: BranchListGroupField.Priority,
        },
        "acme/web",
        "FUTURE_PRIORITY"
      )
    ).toBeNull();
  });
});
