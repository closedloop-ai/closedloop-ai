import { BRANCH_STATUS_SORT_ORDER } from "@repo/api/src/types/branch-status-order";
import { branchRow } from "@repo/app/branches/lib/__tests__/branch-row-fixture";
import {
  BRANCH_STATUS_CONFIG,
  type BranchRow,
  BranchRowStatus,
} from "@repo/app/branches/lib/branch-row";
import {
  BranchSortDir,
  BranchSortKey,
  sortBranchRows,
} from "@repo/app/branches/lib/branch-sort-group";
import { afterEach, describe, expect, it } from "vitest";

const ORIGINAL_LABELS = new Map<string, string>(
  Object.entries(BRANCH_STATUS_CONFIG).map(
    ([status, config]) => [status, config.label] as const
  )
);

afterEach(() => {
  for (const [status, label] of ORIGINAL_LABELS) {
    BRANCH_STATUS_CONFIG[status as BranchRowStatus].label = label;
  }
});

describe("branch status sorting is independent of the display label", () => {
  it("keeps row order after every status label is renamed (approved comparator)", () => {
    const before = ids(
      sortBranchRows(statusRows(), BranchSortKey.Status, BranchSortDir.Asc)
    );

    renameEveryLabelToReverseAlphabetical();

    expect(
      ids(sortBranchRows(statusRows(), BranchSortKey.Status, BranchSortDir.Asc))
    ).toEqual(before);
  });

  it("keeps row order after every status label is renamed (legacy comparator)", () => {
    const before = ids(
      sortBranchRows(
        statusRows(),
        BranchSortKey.Status,
        BranchSortDir.Asc,
        false
      )
    );

    renameEveryLabelToReverseAlphabetical();

    expect(
      ids(
        sortBranchRows(
          statusRows(),
          BranchSortKey.Status,
          BranchSortDir.Asc,
          false
        )
      )
    ).toEqual(before);
  });

  it("orders rows by the rendered label A to Z, spelled out independently", () => {
    expect(
      ids(sortBranchRows(statusRows(), BranchSortKey.Status, BranchSortDir.Asc))
    ).toEqual(["closed", "merged", "draft", "blocked", "open", "review"]);
    expect(BRANCH_STATUS_SORT_ORDER).toEqual([
      "open",
      "review",
      "merged",
      "draft",
      "blocked",
      "closed",
    ]);
  });
});

function renameEveryLabelToReverseAlphabetical(): void {
  const statuses: string[] = [...ORIGINAL_LABELS.keys()].sort().reverse();
  for (const [index, status] of statuses.entries()) {
    BRANCH_STATUS_CONFIG[status as BranchRowStatus].label =
      `zz-${index}-${status}`;
  }
}

function statusRows(): BranchRow[] {
  return [
    BranchRowStatus.Closed,
    BranchRowStatus.Open,
    BranchRowStatus.Draft,
    BranchRowStatus.Merged,
    BranchRowStatus.Blocked,
    BranchRowStatus.Review,
  ].map((status) =>
    branchRow({ id: status, canonicalIdentity: status, status })
  );
}

function ids(rows: BranchRow[]): string[] {
  return rows.map((entry) => entry.id);
}
