import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SESSIONS_PRIORITY_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import {
  BULK_PRIORITY_ACTION_LABEL,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { PriorityDrop } from "@repo/app/shared/lib/priority-group-drop";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inertAgentSessionsDataSource } from "../../../data-source/__tests__/inert-agent-sessions-data-source";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsPriorityDropScope } from "../sessions-priority-drop";

const GROUPED_BY_PRIORITY: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: SESSIONS_PRIORITY_COLUMN_ID,
  },
};

function renderScope(
  source: AgentSessionsDataSource,
  grouping: TableGroupingState,
  rowsMovedBy: (row: SessionTableRow) => readonly SessionTableRow[] = (row) => [
    row,
  ]
) {
  const seen: { drop: PriorityDrop<SessionTableRow> | undefined } = {
    drop: undefined,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <AppCoreStoryProviders>
      <QueryClientProvider client={client}>
        <AgentSessionsDataSourceProvider dataSource={source}>
          <SessionsPriorityDropScope
            grouping={grouping}
            rowsMovedBy={rowsMovedBy}
          >
            {(drop) => {
              seen.drop = drop;
              return null;
            }}
          </SessionsPriorityDropScope>
        </AgentSessionsDataSourceProvider>
      </QueryClientProvider>
    </AppCoreStoryProviders>
  );
  return seen;
}

function writableSource(updatePriority = vi.fn().mockResolvedValue(undefined)) {
  return {
    source: {
      ...inertAgentSessionsDataSource("scope"),
      updatePriority,
    },
    updatePriority,
  };
}

describe("SessionsPriorityDropScope", () => {
  it("offers no drop unless grouped by Priority", () => {
    const { source } = writableSource();
    expect(renderScope(source, EMPTY_TABLE_GROUPING).drop).toBeUndefined();
  });

  it("offers no drop when the source cannot write a priority", () => {
    const source = inertAgentSessionsDataSource("scope");
    expect(renderScope(source, GROUPED_BY_PRIORITY).drop).toBeUndefined();
  });

  it("writes the band's priority to every moved row through the source", async () => {
    const { source, updatePriority } = writableSource();
    const dragged = createSessionTableRowFixture({
      id: "dragged",
      priority: Priority.Low,
    });
    const selected = createSessionTableRowFixture({
      id: "selected",
      priority: null,
    });
    const seen = renderScope(source, GROUPED_BY_PRIORITY, () => [
      dragged,
      selected,
    ]);
    expect(seen.drop?.canDragRow(dragged)).toBe(true);
    const urgentLabel = PRIORITY_LABELS[Priority.Urgent];
    seen.drop?.onGroupDrop(dragged, {
      items: [
        createSessionTableRowFixture({
          id: "resident",
          priority: Priority.Urgent,
        }),
      ],
      key: urgentLabel,
      label: urgentLabel,
    });
    await waitFor(() => expect(updatePriority).toHaveBeenCalledTimes(2));
    expect(updatePriority).toHaveBeenCalledWith(
      dragged.id,
      expect.objectContaining({ priority: Priority.Urgent })
    );
    expect(updatePriority).toHaveBeenCalledWith(
      selected.id,
      expect.objectContaining({ priority: Priority.Urgent })
    );
  });

  it("shows no handle on a row whose producer omitted its priority", () => {
    const { source } = writableSource();
    const seen = renderScope(source, GROUPED_BY_PRIORITY);
    const unknown = createSessionTableRowFixture({ id: "unknown" });
    Reflect.deleteProperty(unknown, "priority");
    expect(seen.drop?.canDragRow(unknown)).toBe(false);
  });
});

describe("SessionsPriorityDropScope with a mixed selection", () => {
  const urgentLabel = PRIORITY_LABELS[Priority.Urgent];
  const urgentBand = { items: [], key: urgentLabel, label: urgentLabel };

  function mixedDrop() {
    const { source, updatePriority } = writableSource();
    const dragged = createSessionTableRowFixture({
      id: "dragged",
      name: "Dragged session",
      priority: Priority.Low,
    });
    const unknown = createSessionTableRowFixture({
      id: "unknown",
      name: "Unknown session",
    });
    Reflect.deleteProperty(unknown, "priority");
    const seen = renderScope(source, GROUPED_BY_PRIORITY, () => [
      dragged,
      unknown,
    ]);
    act(() => seen.drop?.onGroupDrop(dragged, urgentBand));
    const bulk = (row: SessionTableRow) => ({
      id: row.id,
      kind: ArtifactBulkKind.Session,
      label: row.name,
    });
    const copy = approvedMixedBulkActionCopy({
      actionLabel: BULK_PRIORITY_ACTION_LABEL,
      applicableRows: [bulk(dragged)],
      execute: () => Promise.resolve(true),
      inapplicableRows: [bulk(unknown)],
      selectedRows: [bulk(dragged), bulk(unknown)],
    });
    return { copy, dragged, unknown, updatePriority };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the dialog naming Change Priority and the row that cannot take it, writing nothing yet", () => {
    const { copy, unknown, updatePriority } = mixedDrop();
    expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(unknown.name);
    expect(updatePriority).not.toHaveBeenCalled();
  });

  it("writes only the row that can take it on confirm and reports it with the band's label", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const { copy, dragged, updatePriority } = mixedDrop();
    fireEvent.click(screen.getByRole("button", { name: copy.proceedLabel }));
    await waitFor(() =>
      expect(success).toHaveBeenCalledExactlyOnceWith(
        bulkFieldUpdatedMessage(1, urgentLabel)
      )
    );
    expect(updatePriority).toHaveBeenCalledExactlyOnceWith(
      dragged.id,
      expect.objectContaining({ priority: Priority.Urgent })
    );
  });

  it("writes nothing when the dialog is dismissed", () => {
    const { updatePriority } = mixedDrop();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(updatePriority).not.toHaveBeenCalled();
  });

  it("shows no dialog when every moved row can take the priority", async () => {
    const { source, updatePriority } = writableSource();
    const first = createSessionTableRowFixture({
      id: "first",
      priority: Priority.Low,
    });
    const second = createSessionTableRowFixture({
      id: "second",
      priority: null,
    });
    const seen = renderScope(source, GROUPED_BY_PRIORITY, () => [
      first,
      second,
    ]);
    act(() => seen.drop?.onGroupDrop(first, urgentBand));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(updatePriority).toHaveBeenCalledTimes(2));
  });
});
