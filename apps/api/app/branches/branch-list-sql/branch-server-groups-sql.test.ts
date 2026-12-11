import {
  BranchListGroupField,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { describe, expect, it } from "vitest";
import { branchListGroupsQuerySchema } from "../branch-list-groups-query";
import { decodeBranchServerGroupRows } from "./branch-server-groups-sql";

describe("decodeBranchServerGroupRows (ISS-14421)", () => {
  it("orders headers by key with the no-value group last", () => {
    const decoded = decodeBranchServerGroupRows(
      [
        cell(null, null, 2),
        cell("acme/web", null, 26),
        cell("acme/api", null, 3),
      ],
      { groupBy: BranchListGroupField.Repository }
    );

    expect(decoded).toEqual({
      groups: [
        { key: "acme/api", count: 3 },
        { key: "acme/web", count: 26 },
        { key: null, count: 2 },
      ],
      total: 31,
    });
  });

  it("nests subgroups and counts each group as the sum of its cells", () => {
    const decoded = decodeBranchServerGroupRows(
      [
        cell("user-b", "open", 4, "Bea"),
        cell("user-a", "merged", 1, "Ada"),
        cell("user-a", "open", 7, "Ada"),
      ],
      {
        groupBy: BranchListGroupField.Owner,
        secondaryGroupBy: BranchListGroupField.Status,
      }
    );

    expect(decoded.groups).toEqual([
      {
        key: "user-a",
        label: "Ada",
        count: 8,
        subgroups: [
          { key: "merged", count: 1 },
          { key: "open", count: 7 },
        ],
      },
      {
        key: "user-b",
        label: "Bea",
        count: 4,
        subgroups: [{ key: "open", count: 4 }],
      },
    ]);
    expect(decoded.total).toBe(12);
  });
});

describe("branchListGroupsQuerySchema (ISS-14421)", () => {
  it("splits the grouping from the population and fills its paging", () => {
    const parsed = branchListGroupsQuerySchema.parse({
      pageMode: BranchListPageMode.Server,
      groupBy: BranchListGroupField.Repository,
      secondaryGroupBy: BranchListGroupField.Priority,
      repositories: "acme/web",
    });

    expect(parsed.grouping).toEqual({
      groupBy: BranchListGroupField.Repository,
      secondaryGroupBy: BranchListGroupField.Priority,
    });
    expect(parsed.list).toMatchObject({
      pageMode: BranchListPageMode.Server,
      repositories: ["acme/web"],
      offset: 0,
    });
  });

  it("refuses a grouping that repeats its field, an unknown field, and a legacy read", () => {
    const base = { pageMode: BranchListPageMode.Server };
    expect(
      branchListGroupsQuerySchema.safeParse({
        ...base,
        groupBy: BranchListGroupField.Status,
        secondaryGroupBy: BranchListGroupField.Status,
      }).success
    ).toBe(false);
    expect(
      branchListGroupsQuerySchema.safeParse({ ...base, groupBy: "tags" })
        .success
    ).toBe(false);
    expect(
      branchListGroupsQuerySchema.safeParse({
        groupBy: BranchListGroupField.Status,
      }).success
    ).toBe(false);
  });
});

function cell(
  groupKey: string | null,
  subgroupKey: string | null,
  count: number,
  groupLabel: string | null = null
) {
  return {
    group_key: groupKey,
    group_label: groupLabel,
    subgroup_key: subgroupKey,
    subgroup_label: null,
    count: BigInt(count),
  };
}
