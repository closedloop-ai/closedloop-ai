import { Surface } from "@repo/api/src/types/surface-analytics";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import {
  countCellAccessibleName,
  countCellLoadingLabel,
  countCellUnavailableLabel,
  countCellZeroLabel,
} from "@repo/design-system/components/ui/count-cell";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { branchesListSurfaceV2SummaryPropsFixture } from "../components/__tests__/branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "../components/__tests__/branches-toolbar-props.fixtures";
import { BranchesListSurfaceV2 } from "../components/branches-list-surface-v2";
import type { BranchesDataSource } from "../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../data-source/provider";
import {
  BRANCH_COMMENTS_COLUMN_ID,
  BRANCH_COMMENTS_NOUN,
} from "../lib/branch-column-view-model";
import type { BranchRow } from "../lib/branch-row";

export const BRANCH_COMMENTS_LABEL = {
  loading: countCellLoadingLabel(BRANCH_COMMENTS_NOUN),
  unavailable: countCellUnavailableLabel(BRANCH_COMMENTS_NOUN),
  zero: countCellZeroLabel(BRANCH_COMMENTS_NOUN),
  count: (count: number) =>
    countCellAccessibleName(BRANCH_COMMENTS_NOUN, count),
} as const;

export function renderBranchesCommentsSurface({
  dataSource,
  rows,
}: {
  dataSource: BranchesDataSource;
  rows: BranchRow[];
}): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const visibleColumns = new Set([BRANCH_COMMENTS_COLUMN_ID]);
  render(
    <QueryClientProvider client={queryClient}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <SurfaceAnalyticsProvider
          capture={() => undefined}
          surface={Surface.Web}
        >
          <BranchesDataSourceProvider
            dataSource={dataSource}
            queryClient={queryClient}
          >
            <BranchesListSurfaceV2
              allRows={rows}
              hasActiveFilters={false}
              hasWindow={false}
              isError={false}
              isPending={false}
              isPlaceholderData={false}
              items={rows}
              onPageChange={() => undefined}
              onPageSizeChange={() => undefined}
              onRetry={() => undefined}
              onShowAllTime={() => undefined}
              onSort={() => undefined}
              page={0}
              pageSize={25}
              sortBy="lastActivity"
              sortDir="desc"
              stallCta={{
                signals: { hasAccount: true, isGitHubConnected: true },
              }}
              {...branchesListSurfaceV2SummaryPropsFixture()}
              toolbar={branchesToolbarPropsFixture({ rows, visibleColumns })}
              total={rows.length}
              totalPages={1}
              visibleColumns={visibleColumns}
            />
          </BranchesDataSourceProvider>
        </SurfaceAnalyticsProvider>
      </FeatureFlagAdapterProvider>
    </QueryClientProvider>
  );
  return queryClient;
}

export function branchCommentsCellState(branchName: string): {
  loading: boolean;
  unavailable: boolean;
} {
  const cell = within(branchCommentsCell(branchName));
  return {
    loading: cell.queryByText(BRANCH_COMMENTS_LABEL.loading) !== null,
    unavailable: cell.queryByText(BRANCH_COMMENTS_LABEL.unavailable) !== null,
  };
}

export function findBranchCommentsLabel(
  branchName: string,
  label: string
): Promise<HTMLElement> {
  return waitFor(() => within(branchCommentsCell(branchName)).getByText(label));
}

function branchCommentsCell(branchName: string): HTMLElement {
  const row = screen.getByText(branchName).closest("[data-grid-row]");
  const cell = row?.querySelector<HTMLElement>(
    `[data-column-id="${BRANCH_COMMENTS_COLUMN_ID}"][role="gridcell"]`
  );
  if (!cell) {
    throw new Error(`no Comments cell for ${branchName}`);
  }
  return cell;
}
