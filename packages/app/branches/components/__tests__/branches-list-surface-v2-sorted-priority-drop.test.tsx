import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { Priority } from "@repo/api/src/types/common";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { BRANCH_PRIORITY_COLUMN_ID } from "@repo/app/branches/lib/branch-column-view-model";
import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { rowDragHandle } from "@repo/app/shared/test-fixtures/row-drag-handle";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { GRID_ROW_DRAG_TYPE } from "@repo/design-system/lib/grid-table-v2-group-drop";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurfaceAnalyticsProvider } from "../../../shared/observability/surface-analytics-context";
import { branchRow } from "../../lib/__tests__/branch-row-fixture";
import { BranchesListSurfaceV2 } from "../branches-list-surface-v2";
import { inertBranchesDataSource } from "./branch-detail-page.fixtures";
import { branchesListSurfaceV2SummaryPropsFixture } from "./branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "./branches-toolbar-props.fixtures";

const LOW: BranchRow = branchRow({
  artifactId: "artifact-low",
  branchName: "feat/low",
  id: "branch-low",
  priority: Priority.Low,
});
const URGENT: BranchRow = branchRow({
  artifactId: "artifact-urgent",
  branchName: "feat/urgent",
  id: "branch-urgent",
  priority: Priority.Urgent,
});
const ROWS = [LOW, URGENT];
const VISIBLE_COLUMNS = new Set(["owner", "status", BRANCH_PRIORITY_COLUMN_ID]);

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  restoreWidth = stubContainerWidthPx(1200);
});

afterEach(() => {
  cleanup();
  restoreWidth?.();
});

function bandOf(label: string): HTMLElement {
  const band = [
    ...document.querySelectorAll<HTMLElement>('[role="rowgroup"]'),
  ].find((group) => group.textContent?.includes(label));
  if (!band) {
    throw new Error(`no ${label} band`);
  }
  return band;
}

describe("Branches sorted and grouped by Priority", () => {
  it("keeps the handle live and writes a drop into another Priority band", async () => {
    const updatePriority = vi.fn().mockResolvedValue({});
    const source = { ...inertBranchesDataSource(), updatePriority };
    render(
      <AppCoreStoryProviders>
        <QueryClientProvider client={new QueryClient()}>
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter({
              enabledFlags: [BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY],
            })}
          >
            <SurfaceAnalyticsProvider
              capture={() => undefined}
              surface={Surface.Web}
            >
              <BranchesDataSourceProvider dataSource={source}>
                <BranchesListSurfaceV2
                  allRows={ROWS}
                  grouping={{
                    ...EMPTY_TABLE_GROUPING,
                    primary: {
                      ...EMPTY_TABLE_GROUPING.primary,
                      fieldId: BRANCH_PRIORITY_COLUMN_ID,
                    },
                  }}
                  hasActiveFilters={false}
                  hasWindow={false}
                  isError={false}
                  isPending={false}
                  isPlaceholderData={false}
                  items={ROWS}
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
                  tagsReadOnly={false}
                  {...branchesListSurfaceV2SummaryPropsFixture()}
                  toolbar={branchesToolbarPropsFixture({
                    rows: ROWS,
                    visibleColumns: VISIBLE_COLUMNS,
                  })}
                  total={ROWS.length}
                  totalPages={1}
                  visibleColumns={VISIBLE_COLUMNS}
                />
              </BranchesDataSourceProvider>
            </SurfaceAnalyticsProvider>
          </FeatureFlagAdapterProvider>
        </QueryClientProvider>
      </AppCoreStoryProviders>
    );

    const row = screen
      .getByText(LOW.branchName)
      .closest<HTMLElement>("[data-grid-row]");
    if (!row) {
      throw new Error("no grid row for the Low branch");
    }
    const handle = rowDragHandle(row);
    expect(handle).toBeEnabled();
    expect(handle).toHaveAttribute("draggable", "true");

    const values = new Map<string, string>();
    const dataTransfer = {
      dropEffect: "",
      effectAllowed: "",
      getData: (type: string) => values.get(type) ?? "",
      setData: (type: string, value: string) => values.set(type, value),
      setDragImage: () => undefined,
      types: [GRID_ROW_DRAG_TYPE],
    };
    fireEvent.dragStart(handle, { dataTransfer });
    const target = bandOf(PRIORITY_LABELS[Priority.Urgent]);
    fireEvent.dragEnter(target, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() => expect(updatePriority).toHaveBeenCalledTimes(1));
    expect(updatePriority).toHaveBeenCalledWith(
      LOW.artifactId,
      expect.objectContaining({ priority: Priority.Urgent })
    );
  });
});
