import { describe, expect, it } from "vitest";
import { ARTIFACT_STATUS_ROOT } from "./artifact-status.ts";
import { BRANCH_STATUS_MAPPING } from "./artifact-status-mapping.ts";
import { BranchStatus } from "./branch.ts";
import {
  BRANCH_STATUS_ROOT_FIRST_ORDER,
  BRANCH_STATUS_SORT_ORDER,
  BranchStatusOrderingName,
  branchStatusOrderingFor,
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "./branch-status-order.ts";

describe("BRANCH_STATUS_ROOT_FIRST_ORDER", () => {
  it("puts draft first and keeps the vocabulary order inside each root", () => {
    expect([...BRANCH_STATUS_ROOT_FIRST_ORDER]).toEqual([
      BranchStatus.Draft,
      BranchStatus.Open,
      BranchStatus.Review,
      BranchStatus.Blocked,
      BranchStatus.Merged,
      BranchStatus.Closed,
    ]);
  });

  it("is the same option SET as today, only reordered", () => {
    expect([...BRANCH_STATUS_ROOT_FIRST_ORDER].sort()).toEqual(
      [...BRANCH_STATUS_SORT_ORDER].sort()
    );
  });

  it("is non-decreasing in root rank, which is what makes it root-first", () => {
    const roots = BRANCH_STATUS_ROOT_FIRST_ORDER.map(
      (status) => BRANCH_STATUS_MAPPING[status as BranchStatus].root
    );
    const rootOrder = Object.values(ARTIFACT_STATUS_ROOT);
    const ranks = roots.map((root) => rootOrder.indexOf(root as never));

    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

const LABEL_ASCENDING = [
  BranchStatus.Closed,
  BranchStatus.Merged,
  BranchStatus.Draft,
  BranchStatus.Blocked,
  BranchStatus.Open,
  BranchStatus.Review,
];

describe.each([
  ["DEFAULT_BRANCH_STATUS_ORDERING", DEFAULT_BRANCH_STATUS_ORDERING],
  ["ROOT_FIRST_BRANCH_STATUS_ORDERING", ROOT_FIRST_BRANCH_STATUS_ORDERING],
])("%s sort rank", (_name, ordering) => {
  it("ranks every status by its visible label, A to Z", () => {
    const sorted = [...Object.values(BranchStatus)].sort(
      (left, right) =>
        (ordering.rank(left) ?? Number.POSITIVE_INFINITY) -
        (ordering.rank(right) ?? Number.POSITIVE_INFINITY)
    );
    expect(sorted).toEqual(LABEL_ASCENDING);
  });

  it("reports an unranked status as null, which parks it last in BOTH directions", () => {
    expect(ordering.rank("not-a-status")).toBe(null);
    expect(ordering.rank(null)).toBe(null);
    expect(ordering.rank(undefined)).toBe(null);
    expect(ordering.rank("")).toBe(null);
  });
});

describe("Status facet order", () => {
  it("is unchanged by the label sort", () => {
    expect(DEFAULT_BRANCH_STATUS_ORDERING.order).toBe(BRANCH_STATUS_SORT_ORDER);
    expect(ROOT_FIRST_BRANCH_STATUS_ORDERING.order).toBe(
      BRANCH_STATUS_ROOT_FIRST_ORDER
    );
  });
});

describe("branchStatusOrderingFor", () => {
  it("selects a whole ordering rather than handing back the boolean", () => {
    expect(branchStatusOrderingFor(false)).toBe(DEFAULT_BRANCH_STATUS_ORDERING);
    expect(branchStatusOrderingFor(true)).toBe(
      ROOT_FIRST_BRANCH_STATUS_ORDERING
    );
    expect(branchStatusOrderingFor(false).name).toBe(
      BranchStatusOrderingName.Vocabulary
    );
    expect(branchStatusOrderingFor(true).name).toBe(
      BranchStatusOrderingName.RootFirst
    );
  });
});
