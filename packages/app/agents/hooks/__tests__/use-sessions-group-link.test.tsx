import { useSessionsGroupLink } from "@repo/app/agents/hooks/use-sessions-group-link";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import {
  type TableCollapsedGroups,
  tableGroupingAxisKey,
} from "@repo/app/shared/lib/table-collapsed-groups";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { buildSubgroupKey } from "@repo/design-system/lib/grid-table-v2-rows";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const BY_STATUS: TableGroupingState = {
  primary: {
    fieldId: SESSIONS_STATUS_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: EMPTY_TABLE_GROUPING.secondary,
};
const BY_STATUS_THEN_OWNER: TableGroupingState = {
  ...BY_STATUS,
  secondary: {
    fieldId: SESSIONS_OWNER_COLUMN_ID,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

function band(
  key: string,
  subgroups?: readonly string[]
): GridTableV2Group<SessionTableRow> {
  return {
    items: [],
    key,
    label: key,
    subgroups: subgroups?.map((sub) => ({ items: [], key: sub, label: sub })),
  };
}

const BANDS = [band("Active", ["Alex"]), band("Done", ["Alex"])];

describe("useSessionsGroupLink", () => {
  it("keeps a collapse in the mount when the host has no remembered view", () => {
    const { result } = renderHook(() =>
      useSessionsGroupLink({ grouping: BY_STATUS, groups: BANDS })
    );

    act(() => result.current?.setCollapsed("Active", true));

    expect(result.current?.isCollapsed("Active")).toBe(true);
    expect(result.current?.isCollapsed("Done")).toBe(false);
  });

  it("closes an owner under one status without closing it under another", () => {
    const { result } = renderHook(() =>
      useSessionsGroupLink({ grouping: BY_STATUS_THEN_OWNER, groups: BANDS })
    );
    const activeAlex = buildSubgroupKey("Active", "Alex");

    act(() => result.current?.setCollapsed(activeAlex, true));

    expect(result.current?.isCollapsed(activeAlex)).toBe(true);
    expect(result.current?.isCollapsed(buildSubgroupKey("Done", "Alex"))).toBe(
      false
    );
  });

  it("renders the remembered bands and hands the reader's collapse to the remembered view", () => {
    const axis = tableGroupingAxisKey(BY_STATUS) ?? "";
    const setCollapsedGroups = vi.fn<(next: TableCollapsedGroups) => void>();
    const onGroupedViewChange = vi.fn();
    const { result } = renderHook(() =>
      useSessionsGroupLink({
        grouping: BY_STATUS,
        groups: BANDS,
        memory: { collapsedGroups: { [axis]: ["Done"] }, setCollapsedGroups },
        onGroupedViewChange,
      })
    );

    expect(result.current?.isCollapsed("Done")).toBe(true);
    expect(onGroupedViewChange).toHaveBeenLastCalledWith({
      collapsedGroups: { [axis]: ["Done"] },
      grouping: BY_STATUS,
    });

    act(() => result.current?.setCollapsed("Active", true));

    expect(setCollapsedGroups).toHaveBeenCalledWith({
      [axis]: expect.arrayContaining(["Active", "Done"]),
    });
  });
});
