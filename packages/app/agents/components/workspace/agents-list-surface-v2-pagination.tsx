"use client";

import { branchesRangeReadout } from "../../../branches/lib/branches-range-readout";
import { ListSurfacePaginationFooter } from "../../../shared/components/list-surface-pagination-footer";
import type { AgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";

export function AgentsListSurfaceV2Pagination({
  model,
}: {
  model: AgentsListSurfaceV2ViewModel;
}) {
  return (
    <ListSurfacePaginationFooter
      formatRange={branchesRangeReadout}
      isPlaceholderPage={false}
      onPageChange={model.onPageChange}
      onPageSizeChange={model.onPageSizeChange}
      page={model.page}
      pageSize={model.pageSize}
      rowsOnPage={model.rowsOnPage}
      total={model.total}
      totalPages={model.totalPages}
    />
  );
}
