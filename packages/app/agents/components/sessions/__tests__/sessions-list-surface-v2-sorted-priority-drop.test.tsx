import { Priority } from "@repo/api/src/types/common";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import {
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { DateRange } from "@repo/app/shared/lib/format-utils";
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
import { inertAgentSessionsDataSource } from "../../../data-source/__tests__/inert-agent-sessions-data-source";
import {
  createFullyPopulatedSessionsUsageFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";

const LOW = createSessionTableRowFixture({
  id: "ses-low",
  name: "agent/low",
  priority: Priority.Low,
});
const URGENT = createSessionTableRowFixture({
  id: "ses-urgent",
  name: "agent/urgent",
  priority: Priority.Urgent,
});

const SORTED_AND_GROUPED_BY_PRIORITY: SessionsListViewState = {
  dateRange: DateRange.AllTime,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  grouping: {
    ...EMPTY_TABLE_GROUPING,
    primary: {
      ...EMPTY_TABLE_GROUPING.primary,
      fieldId: SESSIONS_PRIORITY_COLUMN_ID,
    },
  },
  page: 0,
  scopeUserId: null,
  search: "",
  sortBy: SESSIONS_OWNER_COLUMN_ID,
  sortDir: "asc",
  visibleColumnIds: new Set(["status", SESSIONS_PRIORITY_COLUMN_ID]),
};

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  restoreWidth = stubContainerWidthPx(1200);
});

afterEach(() => {
  cleanup();
  restoreWidth?.();
});

function dataRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`no grid row for ${name}`);
  }
  return row;
}

function bandOf(label: string): HTMLElement {
  const band = [
    ...document.querySelectorAll<HTMLElement>('[role="rowgroup"]'),
  ].find((group) => group.textContent?.includes(label));
  if (!band) {
    throw new Error(`no ${label} band`);
  }
  return band;
}

describe("Sessions sorted and grouped by Priority", () => {
  it("keeps the handle live and writes a drop into another Priority band", async () => {
    const updatePriority = vi.fn().mockResolvedValue(undefined);
    const source = {
      ...inertAgentSessionsDataSource("scope"),
      updatePriority,
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <AppCoreStoryProviders>
        <QueryClientProvider client={client}>
          <AgentSessionsDataSourceProvider dataSource={source}>
            <SessionsListSurfaceV2
              controlledView={{
                onChange: () => undefined,
                value: SORTED_AND_GROUPED_BY_PRIORITY,
              }}
              rows={[LOW, URGENT]}
              usage={createFullyPopulatedSessionsUsageFixture()}
            />
          </AgentSessionsDataSourceProvider>
        </QueryClientProvider>
      </AppCoreStoryProviders>
    );

    const handle = rowDragHandle(dataRow(LOW.name));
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
      LOW.id,
      expect.objectContaining({ priority: Priority.Urgent })
    );
  });
});
