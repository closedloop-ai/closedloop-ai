import type { RememberedOptionsMenuProbe } from "@repo/app/shared/remembered-view/testing/options-menu-probe";
import { BranchesListToolbarV2 } from "../components/branches-list-toolbar-v2";
import { useUrlSyncedBranchServerState } from "../hooks/use-branch-filter-state";
import { useBranchViewState } from "../hooks/use-branch-view-state";

export function branchesOptionsMenuProbe(
  persistKey: string
): RememberedOptionsMenuProbe {
  return {
    Page: () => <BranchesOptionsMenuPage persistKey={persistKey} />,
    triggers: ["Options", "View"],
  };
}

function BranchesOptionsMenuPage({ persistKey }: { persistKey: string }) {
  const view = useBranchViewState(persistKey, true);
  const server = useUrlSyncedBranchServerState({ remembered: view.remembered });
  const { commitGrouping, replaceViewParams } = server;
  return (
    <BranchesListToolbarV2
      approved
      columnControls={{
        grouping: server.grouping,
        onGroupingChange: (grouping) => {
          commitGrouping(grouping);
          replaceViewParams();
        },
        onResetSort: ignore,
        onSortChange: view.setSort,
        sortDir: view.sortDir,
        sortKey: view.sortKey,
      }}
      dateRange={view.dateRange}
      filters={server.filters}
      hiddenSummaryCards={view.hiddenSummaryCards}
      onDateRangeChange={view.setDateRange}
      onFiltersChange={server.handleFiltersChange}
      onResetView={server.resetView}
      onToggleColumn={view.toggleColumn}
      onToggleSummaryCard={view.toggleSummaryCard}
      rows={[]}
      visibleColumns={view.visibleColumns}
    />
  );
}

function ignore() {
  return;
}
