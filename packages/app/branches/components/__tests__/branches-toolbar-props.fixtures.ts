import { DEFAULT_BRANCH_FILTERS } from "../../lib/branch-row";
import type { BranchesToolbarProps } from "../branches-toolbar-model";

export function branchesToolbarPropsFixture(
  overrides: Pick<BranchesToolbarProps, "rows" | "visibleColumns"> &
    Partial<BranchesToolbarProps>
): BranchesToolbarProps {
  return {
    approved: true,
    dateRange: "30d",
    filters: DEFAULT_BRANCH_FILTERS,
    onDateRangeChange: () => undefined,
    onFiltersChange: () => undefined,
    onToggleColumn: () => undefined,
    ...overrides,
  };
}
