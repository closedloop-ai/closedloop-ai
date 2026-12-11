"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  EMPTY_TABLE_COLLAPSED_GROUPS,
  type TableCollapsedGroups,
  tableGroupCollapsePort,
} from "@repo/app/shared/lib/table-collapsed-groups";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import { useEffect, useState } from "react";
import type { SessionsGroupedView } from "../lib/sessions-keyset-grouping";
import type { SessionsGroupLinkMemory } from "../lib/sessions-remembered-view";

export function useSessionsGroupLink({
  grouping,
  groups,
  memory,
  onGroupedViewChange,
}: {
  grouping: TableGroupingState;
  groups: readonly GridTableV2Group<SessionTableRow>[] | undefined;
  memory?: SessionsGroupLinkMemory;
  onGroupedViewChange?: (view: SessionsGroupedView) => void;
}) {
  const [mountCollapsedGroups, setMountCollapsedGroups] =
    useState<TableCollapsedGroups>(EMPTY_TABLE_COLLAPSED_GROUPS);
  const collapsedGroups = memory?.collapsedGroups ?? mountCollapsedGroups;
  const setCollapsedGroups =
    memory?.setCollapsedGroups ?? setMountCollapsedGroups;

  useEffect(() => {
    onGroupedViewChange?.({ grouping, collapsedGroups });
  }, [collapsedGroups, grouping, onGroupedViewChange]);

  return tableGroupCollapsePort({
    collapsedGroups,
    grouping,
    groups,
    isCompletePopulation: false,
    onCollapsedGroupsChange: setCollapsedGroups,
  });
}
