import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_CUSTOM_FIELD_PREFIX,
  SessionListField,
} from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  createAgentSessionListItemFixture,
  createSessionCustomFieldFixture,
} from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX } from "@repo/app/agents/components/sessions/sessions-list-view-state";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import type { AgentSessionsKeysetRequest } from "@repo/app/agents/data-source/agent-sessions-keyset";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS } from "@repo/app/agents/lib/sessions-active-refetch";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { customFieldKeys } from "@repo/app/custom-fields/hooks/use-custom-fields";
import {
  pagedListCellId,
  pagedListUiCellId,
  pagedListUiCellIdFromKeys,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import { tableGroupingAxisKey } from "@repo/app/shared/lib/table-collapsed-groups";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { act, render, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AgentSessionsKeysetWalk,
  SessionsKeysetRow,
} from "../use-agent-sessions-keyset";
import { useAgentSessionsKeysetRead } from "../use-agent-sessions-keyset-groups";

const NEXT_CURSOR = "cursor-2";
const CLAUDE = pagedListUiCellId({ id: "", groupKey: "claude", count: 2 });
const CODEX = pagedListUiCellId({ id: "", groupKey: "codex", count: 1 });
const BY_HARNESS: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: SESSIONS_HARNESS_COLUMN_ID,
  },
};
const STAGE_FIELD = createSessionCustomFieldFixture({
  id: "0197f3c2-0000-7000-8000-000000000001",
  fieldType: CustomFieldType.Enum,
});
const BY_STAGE: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: `${SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX}${STAGE_FIELD.id}`,
  },
};

describe("useAgentSessionsKeysetRead grouped (PLN-2230 D11)", () => {
  it("reads the headers once and surfaces a group's next-page phase while paging its own cursor", async () => {
    const nextPage = createDeferred<AgentSessionKeysetListPage>();
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("claude-1", true))
      .mockReturnValueOnce(nextPage.promise);
    const read = renderRead(listPage, {
      grouping: BY_HARNESS,
      collapsedGroups: {},
    });
    await waitFor(() => expect(read.walk().total).toBe(3));
    expect(listPage).not.toHaveBeenCalled();

    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    await waitFor(() => expect(read.walk().rows).toHaveLength(1));
    expect(read.walk().isFetchingNextPage).toBe(false);
    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    await waitFor(() => expect(listPage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(read.walk().isFetchingNextPage).toBe(true));
    expect(read.walk().isFetching).toBe(true);
    expect(read.walk().groupedContinuation?.isFetching).toBe(true);

    await act(async () => nextPage.resolve(page("claude-2", false)));
    await waitFor(() => expect(read.walk().rows).toHaveLength(2));
    expect(read.walk().isFetchingNextPage).toBe(false);

    expect(listPage.mock.calls.map(([request]) => request)).toEqual([
      { filters: {}, limit: 1, group: claudeGroup() },
      { filters: {}, limit: 1, group: claudeGroup(), cursor: NEXT_CURSOR },
    ]);
    expect(read.walk().cellRowIds).toEqual({
      [JSON.stringify(["claude", null])]: ["claude-1", "claude-2"],
    });
  });

  it("ISS-13708 AC-3 (ISS-13697 ruling) names only the band whose next page is loading, and none once it lands", async () => {
    const nextPage = createDeferred<AgentSessionKeysetListPage>();
    const listPage = vi.fn(({ group, cursor }: AgentSessionsKeysetRequest) => {
      if (group?.groupKey === "claude" && cursor === NEXT_CURSOR) {
        return nextPage.promise;
      }
      return Promise.resolve(
        page(`${group?.groupKey}-1`, group?.groupKey === "claude")
      );
    });
    const read = renderRead(listPage, {
      grouping: BY_HARNESS,
      collapsedGroups: {},
    });
    await waitFor(() => expect(read.walk().total).toBe(3));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(CODEX));
    await waitFor(() => expect(read.walk().rows).toHaveLength(2));
    expect(read.walk().loadingCellIds).toEqual(new Set());

    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    await waitFor(() =>
      expect(read.walk().loadingCellIds).toEqual(
        new Set([pagedListUiCellIdFromKeys("claude")])
      )
    );

    await act(async () => nextPage.resolve(page("claude-2", false)));
    await waitFor(() => expect(read.walk().rows).toHaveLength(3));
    expect(read.walk().loadingCellIds).toEqual(new Set());
  });

  it("loads nothing for a collapsed group the reader reaches", async () => {
    const listPage = vi.fn().mockResolvedValue(page("codex-1", false));
    const read = renderRead(listPage, {
      grouping: BY_HARNESS,
      collapsedGroups: {
        [tableGroupingAxisKey(BY_HARNESS) ?? ""]: ["claude"],
      },
    });
    await waitFor(() => expect(read.walk().hasData).toBe(true));

    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(CODEX));
    await waitFor(() => expect(read.walk().rows).toHaveLength(1));

    expect(listPage.mock.calls.map(([request]) => request.group)).toEqual([
      { groupBy: SessionListField.Harness, groupKey: "codex" },
    ]);
  });

  it("reports a group whose own read failed as a walk that stopped short", async () => {
    const listPage = vi.fn().mockRejectedValue(new Error("group read failed"));
    const read = renderRead(listPage, {
      grouping: BY_HARNESS,
      collapsedGroups: {},
    });
    await waitFor(() => expect(read.walk().hasData).toBe(true));
    expect(read.walk().isContinuationError).toBe(false);

    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));

    await waitFor(() => expect(read.walk().isContinuationError).toBe(true));
  });

  it("joins a refresh already in flight when the caller asks not to cancel it", async () => {
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("claude-1", false))
      .mockImplementation(() => new Promise(() => undefined));
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(HEADERS)
      .mockImplementation(() => new Promise(() => undefined));
    const read = renderRead(
      listPage,
      { grouping: BY_HARNESS, collapsedGroups: {} },
      listGroups
    );
    await waitFor(() => expect(read.walk().total).toBe(3));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(CLAUDE));
    await waitFor(() => expect(read.walk().rows).toHaveLength(1));

    await act(async () => {
      read.walk().refetch({ cancelRefetch: false });
      read.walk().refetch({ cancelRefetch: false });
      await Promise.resolve();
    });

    expect(listPage).toHaveBeenCalledTimes(2);
    expect(listGroups).toHaveBeenCalledTimes(2);
  });

  it("walks the list flat when a level names a field the server cannot group", async () => {
    const listPage = vi.fn().mockResolvedValue(page("ses-1", false));
    const listGroups = vi.fn();
    const read = renderRead(
      listPage,
      {
        grouping: {
          primary: {
            ...BY_HARNESS.primary,
            fieldId: SESSIONS_STATUS_COLUMN_ID,
          },
          secondary: {
            ...BY_HARNESS.secondary,
            fieldId: "constructor",
          },
        },
        collapsedGroups: {},
      },
      listGroups
    );
    await waitFor(() => expect(read.walk().rows).toHaveLength(1));

    expect(listGroups).not.toHaveBeenCalled();
    expect(listPage).toHaveBeenCalledWith({ filters: {}, limit: 1 });
  });

  it("reads a custom-field level's headers and cells from the server by its customField field (PLN-2230 T-6.6)", async () => {
    const fieldId = STAGE_FIELD.id;
    const listPage = vi.fn().mockResolvedValue(page("claude-1", false));
    const listGroups = vi.fn().mockResolvedValue({
      ...HEADERS,
      groups: [
        { key: "claude", count: 2, subgroups: [{ key: null, count: 2 }] },
      ],
    });
    const read = renderRead(
      listPage,
      {
        grouping: {
          primary: BY_HARNESS.primary,
          secondary: {
            ...BY_HARNESS.secondary,
            fieldId: `${SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX}${fieldId}`,
          },
        },
        collapsedGroups: {},
      },
      listGroups,
      { queryData: [[customFieldKeys.list({}), [STAGE_FIELD]]] }
    );
    await waitFor(() => expect(read.walk().hasData).toBe(true));

    act(() =>
      read.walk().groupedContinuation?.onCellNearEnd(
        pagedListUiCellId({
          id: "",
          groupKey: "claude",
          secondaryGroupKey: null,
          count: 2,
        })
      )
    );
    await waitFor(() => expect(read.walk().rows).toHaveLength(1));

    const secondaryGroupBy = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${fieldId}`;
    expect(listGroups).toHaveBeenCalledWith({
      filters: {},
      limit: 1,
      groupBy: SessionListField.Harness,
      secondaryGroupBy,
    });
    expect(listPage.mock.calls.map(([request]) => request.group)).toEqual([
      {
        groupBy: SessionListField.Harness,
        groupKey: "claude",
        secondaryGroupBy,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    ]);
  });

  it.each<[string, CustomFieldWithOptions[]]>([
    ["the organization no longer has", []],
    [
      "that does not apply to Sessions",
      [{ ...STAGE_FIELD, entityTypes: [CustomFieldEntityType.Document] }],
    ],
    [
      "of a type the list does not group",
      [{ ...STAGE_FIELD, fieldType: CustomFieldType.Text }],
    ],
  ])(
    "walks the list flat, and does not error, when a custom-field level names a field %s",
    async (_name, fields) => {
      const listPage = vi.fn().mockResolvedValue(page("ses-1", false));
      const listGroups = vi.fn();
      const read = renderRead(
        listPage,
        { grouping: BY_STAGE, collapsedGroups: {} },
        listGroups,
        { queryData: [[customFieldKeys.list({}), fields]] }
      );
      await waitFor(() => expect(read.walk().rows).toHaveLength(1));

      expect(read.walk().isError).toBe(false);
      expect(listGroups).not.toHaveBeenCalled();
      expect(listPage.mock.calls.map(([request]) => request)).toEqual([
        { filters: {}, limit: 1 },
      ]);
    }
  );

  it("reads nothing until the field list answers, then only the custom-field level's headers", async () => {
    let answer: (fields: CustomFieldWithOptions[]) => void = () => undefined;
    const fieldList = new Promise<CustomFieldWithOptions[]>((resolve) => {
      answer = resolve;
    });
    const listPage = vi.fn().mockResolvedValue(page("ses-1", false));
    const listGroups = vi.fn().mockResolvedValue(HEADERS);
    const read = renderRead(
      listPage,
      { grouping: BY_STAGE, collapsedGroups: {} },
      listGroups,
      {
        apiRoutes: [
          { method: "GET", path: "/custom-fields", respond: () => fieldList },
        ],
      }
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(read.walk().hasData).toBe(false);
    expect(listGroups).not.toHaveBeenCalled();

    await act(async () => {
      answer([STAGE_FIELD]);
      await fieldList;
    });

    await waitFor(() => expect(read.walk().total).toBe(3));
    expect(listGroups).toHaveBeenCalledWith({
      filters: {},
      limit: 1,
      groupBy: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${STAGE_FIELD.id}`,
    });
    expect(listPage).not.toHaveBeenCalled();
  });
});

describe("useAgentSessionsKeysetRead grouped, while a row runs (FEA-4203)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls the headers from the render a running row is loaded on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const listPage = vi.fn().mockResolvedValue(rowsPage([RUNNING]));
    const listGroups = vi.fn().mockResolvedValue(statusHeaders(1, 0));
    const read = renderRead(
      listPage,
      { grouping: BY_STATUS, collapsedGroups: {} },
      listGroups
    );
    await waitFor(() => expect(read.walk().hasData).toBe(true));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(ACTIVE_CELL));
    await waitFor(() => expect(read.walk().rows).toEqual([RUNNING]));
    expect(listGroups).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS
      );
    });

    await waitFor(() => expect(listGroups).toHaveBeenCalledTimes(2));
  });

  it("re-reads the headers and the other open band when a poll moves a row out of its band", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finished = false;
    const listPage = vi.fn((request: AgentSessionsKeysetRequest) => {
      if (request.group?.groupKey === SESSION_STATUS.ACTIVE) {
        return Promise.resolve(rowsPage(finished ? [LIVE] : [RUNNING, LIVE]));
      }
      return Promise.resolve(rowsPage(finished ? [FINISHED, DONE] : [DONE]));
    });
    const listGroups = vi.fn(() =>
      Promise.resolve(finished ? statusHeaders(1, 2) : statusHeaders(2, 1))
    );
    const read = renderRead(
      listPage,
      { grouping: BY_STATUS, collapsedGroups: {} },
      listGroups
    );
    await waitFor(() => expect(read.walk().total).toBe(3));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(ACTIVE_CELL));
    act(() => read.walk().groupedContinuation?.onCellNearEnd(INACTIVE_CELL));
    await waitFor(() => expect(read.walk().rows).toHaveLength(3));
    finished = true;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS
      );
    });

    await waitFor(() =>
      expect(read.walk().cellRowIds).toEqual({
        [ACTIVE_CELL_ID]: [LIVE.id],
        [INACTIVE_CELL_ID]: [FINISHED.id, DONE.id],
      })
    );
    expect(read.walk().rows).toEqual([LIVE, FINISHED, DONE]);
    expect(read.walk().groups).toEqual(statusHeaders(1, 2).groups);
  });
});

function renderRead(
  listPage: AgentSessionsDataSource["listPage"],
  groupedView: SessionsGroupedView,
  listGroups: AgentSessionsDataSource["listGroups"] = vi
    .fn()
    .mockResolvedValue(HEADERS),
  providers: Pick<
    ComponentProps<typeof AppCoreStoryProviders>,
    "apiRoutes" | "queryData"
  > = {}
) {
  const source: AgentSessionsDataSource = {
    scope: "keyset-groups-test",
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    listPage,
    listGroups,
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage: vi.fn().mockRejectedValue(new Error("usage unused")),
    pageData: vi.fn().mockRejectedValue(new Error("pageData unused")),
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
  };
  let latest: AgentSessionsKeysetWalk | undefined;
  function Harness() {
    const read = useAgentSessionsKeysetRead(
      {},
      { enabled: true, groupedView, limit: 1 }
    );
    latest = read.walk;
    return <>{read.sources}</>;
  }
  render(
    <AppCoreStoryProviders {...providers}>
      <AgentSessionsDataSourceProvider dataSource={source}>
        <Harness />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return {
    walk: () => {
      if (!latest) {
        throw new Error("the read has not rendered");
      }
      return latest;
    },
  };
}

function claudeGroup() {
  return { groupBy: SessionListField.Harness, groupKey: "claude" };
}

const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: 1,
  now: "2026-11-06T00:00:00.000Z",
} as const;

const HEADERS: ListPageGroups = {
  groups: [
    { key: "claude", count: 2 },
    { key: "codex", count: 1 },
  ],
  total: 3,
  pageInfo: PAGE_INFO,
};

const BY_STATUS: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: SESSIONS_STATUS_COLUMN_ID,
  },
};
const ACTIVE_CELL = pagedListUiCellId({
  id: "",
  groupKey: SESSION_STATUS.ACTIVE,
  count: 1,
});
const INACTIVE_CELL = pagedListUiCellId({
  id: "",
  groupKey: SESSION_STATUS.INACTIVE,
  count: 1,
});
const ACTIVE_CELL_ID = pagedListCellId(SESSION_STATUS.ACTIVE, null);
const INACTIVE_CELL_ID = pagedListCellId(SESSION_STATUS.INACTIVE, null);
const RUNNING: SessionsKeysetRow = {
  ...createAgentSessionListItemFixture({ id: "ses-run" }),
  status: SESSION_STATUS.ACTIVE,
  endedAt: null,
};
const FINISHED: SessionsKeysetRow = {
  ...createAgentSessionListItemFixture({ id: "ses-run" }),
  status: SESSION_STATUS.INACTIVE,
};
const LIVE: SessionsKeysetRow = {
  ...createAgentSessionListItemFixture({ id: "ses-live" }),
  status: SESSION_STATUS.ACTIVE,
  endedAt: null,
};
const DONE: SessionsKeysetRow = {
  ...createAgentSessionListItemFixture({ id: "ses-done" }),
  status: SESSION_STATUS.INACTIVE,
};

function statusHeaders(active: number, inactive: number): ListPageGroups {
  return {
    groups: [
      { key: SESSION_STATUS.ACTIVE, count: active },
      { key: SESSION_STATUS.INACTIVE, count: inactive },
    ],
    total: active + inactive,
    pageInfo: PAGE_INFO,
  };
}

function rowsPage(items: SessionsKeysetRow[]): AgentSessionKeysetListPage {
  return { items, hasMore: false, pageInfo: PAGE_INFO };
}

function page(id: string, hasMore: boolean): AgentSessionKeysetListPage {
  return {
    items: [
      {
        ...createAgentSessionListItemFixture({ id }),
        status: SESSION_STATUS.INACTIVE,
      },
    ],
    hasMore,
    ...(hasMore ? { nextCursor: NEXT_CURSOR } : {}),
    pageInfo: PAGE_INFO,
  };
}
