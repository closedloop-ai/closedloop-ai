import type { ComponentProps } from "react";
import {
  HOST_CAPABILITY,
  PRESENTATION,
  type SurfaceCapabilityKinds,
} from "../../shared/lib/surface-capability-kind";
import type { BranchesListSurfaceV2 } from "./branches-list-surface-v2";

export const BRANCHES_LIST_SURFACE_V2_CAPABILITY_KINDS = {
  bulkActions: HOST_CAPABILITY,
  className: HOST_CAPABILITY,

  collapsedGroups: HOST_CAPABILITY,
  columnOrder: HOST_CAPABILITY,
  columnWidths: HOST_CAPABILITY,
  continuation: HOST_CAPABILITY,

  customFields: HOST_CAPABILITY,
  getBranchHref: HOST_CAPABILITY,
  getSessionHref: HOST_CAPABILITY,
  getSessionsHref: HOST_CAPABILITY,

  grouping: HOST_CAPABILITY,
  hasCompletePopulation: HOST_CAPABILITY,
  historyListTestId: PRESENTATION,

  includePriorityColumn: HOST_CAPABILITY,

  includeProjectColumn: HOST_CAPABILITY,

  includeTagsColumn: HOST_CAPABILITY,

  githubConnect: HOST_CAPABILITY,

  githubConnectOutcome: HOST_CAPABILITY,
  githubReturnStatus: HOST_CAPABILITY,
  onColumnOrderChange: HOST_CAPABILITY,
  onColumnWidthChange: HOST_CAPABILITY,
  onCollapsedGroupsChange: HOST_CAPABILITY,
  onGroupingChange: HOST_CAPABILITY,
  renderBranchLink: HOST_CAPABILITY,
  renderBranchStatus: PRESENTATION,

  serverGroups: HOST_CAPABILITY,

  stallCta: HOST_CAPABILITY,

  stallPhase: HOST_CAPABILITY,
  tableScrollRef: HOST_CAPABILITY,
  tableScrollTestId: PRESENTATION,
  tagsReadOnly: HOST_CAPABILITY,
} as const satisfies SurfaceCapabilityKinds<
  ComponentProps<typeof BranchesListSurfaceV2>
>;
