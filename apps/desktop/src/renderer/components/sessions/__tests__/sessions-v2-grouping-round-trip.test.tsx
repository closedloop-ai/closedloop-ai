import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import {
  type TableFieldOption,
  TableGroupOrder,
} from "@closedloop-ai/design-system/components/ui/table-toolbar-model";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { SessionsListPagedSource } from "@repo/app/agents/components/sessions/sessions-list-surface-v2-props";
import type { SessionsListViewState } from "@repo/app/agents/components/sessions/sessions-list-view-state";
import type { AgentSessionsKeysetWalk } from "@repo/app/agents/hooks/use-agent-sessions-keyset";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SESSIONS_PRIORITY_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { createLocalAgentSessionsDataSource } from "../../../shared-agent-sessions/local-agent-sessions-data-source";

const controlled: {
  groupOptions: readonly TableFieldOption[] | null;
  priorityColumn: boolean | null;
  value: SessionsListViewState | null;
  patch: Partial<SessionsListViewState> | null;
  pagedSource: SessionsListPagedSource | null;
  tableScrollRef: ((node: HTMLElement | null) => void) | null;
} = {
  groupOptions: null,
  priorityColumn: null,
  value: null,
  patch: null,
  pagedSource: null,
  tableScrollRef: null,
};

const { priorityWrite } = vi.hoisted(() => ({
  priorityWrite: {
    supported: true,
    local: null as null | { preloadCarriesWrite: boolean },
  },
}));
const { groupedWalkOverride } = vi.hoisted(() => ({
  groupedWalkOverride: { current: null as AgentSessionsKeysetWalk | null },
}));

vi.mock("../sessions-v2-view", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sessions-v2-view")>();
  const RealSessionsV2View = actual.SessionsV2View;
  return {
    ...actual,
    SessionsV2View: (props: Parameters<typeof RealSessionsV2View>[0]) => (
      <RealSessionsV2View
        {...props}
        input={
          groupedWalkOverride.current
            ? { ...props.input, pagedSource: groupedWalkOverride.current }
            : props.input
        }
      />
    ),
  };
});

vi.mock("@repo/app/agents/data-source/provider", async (original) => {
  const actual =
    await original<typeof import("@repo/app/agents/data-source/provider")>();
  return {
    ...actual,
    useAgentSessionsDataSource: () => {
      const { updatePriority, ...source } = actual.useAgentSessionsDataSource();
      if (priorityWrite.local) {
        return {
          ...source,
          updatePriority: localSourceUpdatePriority(
            priorityWrite.local.preloadCarriesWrite
          ),
        };
      }
      return priorityWrite.supported
        ? { ...source, updatePriority: updatePriority ?? vi.fn() }
        : source;
    },
  };
});

vi.mock(
  "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  () => ({
    SESSIONS_HISTORY_LIST_TEST_ID: "sessions-history-list",
    SessionsListSurfaceV2: (props: {
      controlledView?: {
        onChange: (next: SessionsListViewState) => void;
        value: SessionsListViewState;
      };
      groupOptions?: readonly TableFieldOption[];
      renderPriority?: unknown;
      pagedSource?: SessionsListPagedSource;
      tableScrollRef?: (node: HTMLElement | null) => void;
    }) => {
      const view = props.controlledView;
      controlled.value = view?.value ?? null;
      controlled.groupOptions = props.groupOptions ?? null;
      controlled.priorityColumn = props.renderPriority !== undefined;
      controlled.pagedSource = props.pagedSource ?? null;
      controlled.tableScrollRef = props.tableScrollRef ?? null;
      return (
        <button
          data-testid="report-grouping"
          onClick={() =>
            view?.onChange({ ...view.value, ...(controlled.patch ?? {}) })
          }
          type="button"
        >
          report
        </button>
      );
    },
  })
);

import type { SessionsRememberedFields } from "@repo/app/agents/lib/sessions-remembered-fields";
import { useMemoryRememberedStore } from "@repo/app/shared/remembered-view/remembered-view-stores";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  keysetWalkFromPageDataRead,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

const LOCAL_SOURCE_READY = {
  localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
};
const REPORT_BUTTON = "report-grouping";

beforeEach(() => {
  vi.clearAllMocks();
  controlled.groupOptions = null;
  controlled.priorityColumn = null;
  controlled.value = null;
  controlled.patch = null;
  controlled.pagedSource = null;
  controlled.tableScrollRef = null;
  groupedWalkOverride.current = null;
  priorityWrite.supported = true;
  priorityWrite.local = null;
  applyDefaultSessionsViewHooks();
  sessionsViewHookMocks().useSessionsViewState.mockImplementation(
    useRealGroupingViewState
  );
  sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
    data: { list: listWith([{ id: "ses-1" }]) },
    isError: false,
    isFetching: false,
    isLoading: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  });
  installDesktopApiStub({
    getLocalSessionSourceStatus: vi.fn().mockResolvedValue(LOCAL_SOURCE_READY),
    onDbChanged: () => () => undefined,
  });
});

afterEach(() => {
  cleanup();
  restoreDesktopApi();
});

function reportGrouping(patch: Partial<SessionsListViewState>): void {
  if (!controlled.value) {
    throw new Error("the desktop v2 branch supplied no controlled view");
  }
  controlled.patch = patch;
  fireEvent.click(screen.getByTestId(REPORT_BUTTON));
}

describe("desktop v2 grouping round trip (ISS-9107 AC8)", () => {
  it("ISS-14257 AC-7 forwards the exact grouped Status walk and scroll ref to the shared surface", async () => {
    const completed = createAgentSessionListItemFixture({
      id: "completed-1",
      status: SESSION_STATUS.INACTIVE,
    });
    const failed = createAgentSessionListItemFixture({
      id: "failed-1",
      status: SESSION_STATUS.ERROR,
    });
    const groupedContinuation = {
      hasMore: true,
      isFetching: false,
      isReady: true,
      loadedVersion: 2,
      loadMore: vi.fn(),
      onCellNearEnd: vi.fn(),
    };
    const groupedWalk: AgentSessionsKeysetWalk = {
      ...keysetWalkFromPageDataRead({
        data: {
          list: {
            items: [completed, failed],
            total: 85,
            viewerScope: AgentSessionViewerScope.Self,
          },
        },
      }),
      firstPage: undefined,
      groups: [
        { key: SESSION_STATUS.INACTIVE, count: 75 },
        { key: SESSION_STATUS.ERROR, count: 10 },
      ],
      groupRequest: {
        filters: {},
        groupBy: SessionListField.Status,
        limit: DEFAULT_TABLE_PAGE_SIZE,
      },
      cellRowIds: {
        [pagedListCellId(SESSION_STATUS.INACTIVE, null)]: [completed.id],
        [pagedListCellId(SESSION_STATUS.ERROR, null)]: [failed.id],
      },
      groupedContinuation,
    };
    groupedWalkOverride.current = groupedWalk;
    await renderSessionsView();
    reportGrouping({
      grouping: {
        primary: {
          fieldId: SessionGroupBy.Status,
          order: TableGroupOrder.Custom,
          showEmptyGroups: false,
        },
        secondary: {
          fieldId: null,
          order: TableGroupOrder.Custom,
          showEmptyGroups: false,
        },
      },
    });

    expect(controlled.value?.grouping.primary.fieldId).toBe(
      SessionGroupBy.Status
    );
    expect(controlled.pagedSource).toBe(groupedWalk);
    expect(controlled.pagedSource?.groups).toBe(groupedWalk.groups);
    expect(controlled.pagedSource?.groupRequest).toBe(groupedWalk.groupRequest);
    expect(controlled.pagedSource?.cellRowIds).toBe(groupedWalk.cellRowIds);
    expect(controlled.pagedSource?.groupedContinuation).toBe(
      groupedContinuation
    );
    expect(controlled.tableScrollRef).toEqual(expect.any(Function));
  });

  it("keeps the sub-group, its order and show-empty-groups across the next render", async () => {
    await renderSessionsView();

    reportGrouping({
      grouping: {
        primary: {
          fieldId: null,
          order: TableGroupOrder.Descending,
          showEmptyGroups: true,
        },
        secondary: {
          fieldId: "harness",
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
      },
    });

    const next = controlled.value?.grouping;
    expect(next?.secondary?.fieldId).toBe("harness");
    expect(next?.secondary?.order).toBe(TableGroupOrder.Ascending);
    expect(next?.primary?.order).toBe(TableGroupOrder.Descending);
    expect(next?.primary?.showEmptyGroups).toBe(true);
  });
});

describe("desktop v2 group options", () => {
  it.each([
    [false, false],
    [true, true],
  ])(
    "matches Priority visibility to the row operand and write support (%s)",
    async (supported, expected) => {
      priorityWrite.supported = supported;
      const rowWithPriority = { id: "ses-1", priority: null };
      sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
        data: { list: listWith([rowWithPriority]) },
        isError: false,
        isFetching: false,
        isLoading: false,
        isPlaceholderData: false,
        refetch: vi.fn(),
      });
      await renderSessionsView();

      const offered = controlled.groupOptions?.map((option) => option.id) ?? [];
      expect(offered).toContain(SessionGroupBy.Status);
      expect(offered.includes(SESSIONS_PRIORITY_COLUMN_ID)).toBe(expected);
      expect(controlled.priorityColumn).toBe(expected);
    }
  );
});

describe("desktop local mode priority", () => {
  it.each([true, false])(
    "follows the local source's own write (preload carries it: %s)",
    async (preloadCarriesWrite) => {
      priorityWrite.local = { preloadCarriesWrite };
      const localRow = {
        id: "ses-1",
        ...(preloadCarriesWrite ? { priority: null } : {}),
      };
      sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
        data: {
          list: listWith([localRow]),
        },
        isError: false,
        isFetching: false,
        isLoading: false,
        isPlaceholderData: false,
        refetch: vi.fn(),
      });
      await renderSessionsView();

      const offered = controlled.groupOptions?.map((option) => option.id) ?? [];
      expect(offered.includes(SESSIONS_PRIORITY_COLUMN_ID)).toBe(
        preloadCarriesWrite
      );
      expect(controlled.priorityColumn).toBe(preloadCarriesWrite);
    }
  );
});

function localSourceUpdatePriority(preloadCarriesWrite: boolean) {
  return createLocalAgentSessionsDataSource({
    agentSessionsApi: {
      ...(preloadCarriesWrite ? { updatePriority: vi.fn() } : {}),
    },
  } as Parameters<typeof createLocalAgentSessionsDataSource>[0]).updatePriority;
}

function useRealGroupingViewState() {
  const rememberedStore = useMemoryRememberedStore<SessionsRememberedFields>();
  return {
    columnOrder: undefined,
    hiddenSummaryCards: new Set<string>(),
    isViewReady: true,
    rememberedStore,
    resetView: vi.fn(),
    secondarySorts: [],
    setColumnOrder: vi.fn(),
    setSecondarySorts: vi.fn(),
    setSort: vi.fn(),
    sortDir: "desc",
    sortKey: null,
    toggleColumn: vi.fn(),
    toggleSummaryCard: vi.fn(),
    visibleColumns: VISIBLE_COLUMNS,
  };
}

const VISIBLE_COLUMNS = new Set<string>(["name", "status"]);
