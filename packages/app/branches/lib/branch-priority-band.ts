import {
  PRIORITY_RANK_NONE,
  priorityLabel,
  priorityRank,
} from "@repo/design-system/lib/priority-order";
import { BRANCH_UNAVAILABLE_LABEL } from "../components/branch-unavailable-value";
import type { BranchGroupBand } from "./branch-column-view-model";
import type { BranchRow } from "./branch-row";

export const BRANCH_PRIORITY_UNSET_BAND_KEY = "priority:none";
export const BRANCH_PRIORITY_OMITTED_BAND_KEY = "priority:unavailable";

export function branchPriorityBand(row: BranchRow): BranchGroupBand {
  if (row.priority === undefined) {
    return {
      key: BRANCH_PRIORITY_OMITTED_BAND_KEY,
      label: BRANCH_UNAVAILABLE_LABEL,
    };
  }
  return branchPriorityBandForKey(row.priority);
}

export function compareBranchPriorityBands(
  left: BranchRow | undefined,
  right: BranchRow | undefined
): number {
  return bandRank(left) - bandRank(right);
}

function bandRank(row: BranchRow | undefined): number {
  if (row?.priority === undefined) {
    return PRIORITY_RANK_NONE + 1;
  }
  return priorityRank(row.priority);
}

export function branchPriorityBandForKey(
  priority: string | null
): BranchGroupBand {
  if (priority === null) {
    return { key: BRANCH_PRIORITY_UNSET_BAND_KEY, label: priorityLabel(null) };
  }
  return { key: priority, label: priorityLabel(priority) };
}

export function compareBranchPriorityKeys(
  left: string | null,
  right: string | null
): number {
  return priorityRank(left) - priorityRank(right);
}
