import type { BranchMetricId } from "@repo/api/src/types/branch-metrics";
import type { TableToggleOption } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  BRANCHES_SUMMARY_CARD_ORDER,
  type BranchesSummaryCardId,
  branchesSummaryCardLabel,
} from "./branches-summary-card-ids";

export const BRANCHES_SUMMARY_CARD_IDS: readonly BranchesSummaryCardId[] =
  BRANCHES_SUMMARY_CARD_ORDER;

export function branchesSummaryCardOptions(
  labelFor: (id: BranchMetricId) => string
): TableToggleOption[] {
  return BRANCHES_SUMMARY_CARD_IDS.map((id) => ({
    key: id,
    label: branchesSummaryCardLabel(id, labelFor),
  }));
}

export function isBranchesSummaryCardVisible(
  id: BranchesSummaryCardId,
  hiddenCardIds: ReadonlySet<string> | undefined
): boolean {
  return !hiddenCardIds?.has(id);
}

export function resolveBranchesSummaryCardVisibility(
  hiddenCardIds: ReadonlySet<string> | undefined
): { allHidden: boolean; visibleCardKeys: ReadonlySet<string> } {
  const visibleCardKeys = new Set<string>(
    BRANCHES_SUMMARY_CARD_IDS.filter((id) =>
      isBranchesSummaryCardVisible(id, hiddenCardIds)
    )
  );
  return { allHidden: visibleCardKeys.size === 0, visibleCardKeys };
}
