import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import {
  type TableCollapsedGroups,
  tableGroupingAxisKey,
} from "@repo/app/shared/lib/table-collapsed-groups";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import type { RememberedUniverses } from "@repo/app/shared/remembered-view/remembered-view-policy";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { SavedViewCollection } from "@repo/design-system/lib/table-saved-views";
import { useCallback, useMemo } from "react";
import {
  ADA,
  GRACE,
  makeProjectSummaryRow,
} from "../__tests__/project-summary-row-fixtures";
import { useProjectArrangement } from "../hooks/use-project-arrangement";
import { writeProjectFilterParams } from "../lib/project-filter-state";
import type {
  ProjectColumnPreferences,
  ProjectViewState,
} from "../lib/project-saved-views";
import {
  PROJECT_SUMMARY_COLUMN_IDS,
  PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
} from "../lib/project-summary-columns";
import { projectOwnerKey } from "../lib/project-summary-row";
import {
  INITIAL_PROJECT_FILTERS,
  ProjectProgressFilter,
  type ProjectSummaryFilters,
} from "../lib/project-summary-view";
import {
  type ProjectsRememberedFields,
  projectsRememberedView,
  projectsRememberedViewHost,
} from "../lib/projects-remembered-view";

const HOST = projectsRememberedViewHost("team-contract", false);

export const PROJECTS_CONTRACT_PATH = HOST.route;

export const PROJECTS_CONTRACT_VIEW = projectsRememberedView(HOST.route);

const ROWS = [
  makeProjectSummaryRow({ id: "1", name: "Apollo", owner: ADA }),
  makeProjectSummaryRow({ id: "2", name: "Borealis", owner: GRACE }),
];

const SAMPLE_GROUPING: TableGroupingState = {
  primary: {
    fieldId: "owner",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: "priority",
    order: TableGroupOrder.Descending,
    showEmptyGroups: true,
  },
};

const ALTERNATE_GROUPING: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Custom,
    showEmptyGroups: true,
  },
  secondary: {
    fieldId: null,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

const LINKED: ProjectSummaryFilters = {
  ...INITIAL_PROJECT_FILTERS,
  priorities: [Priority.Urgent],
};

const SAMPLE_COLUMNS: ProjectColumnPreferences = {
  columnOrder: [...PROJECT_SUMMARY_COLUMN_IDS].reverse(),
  columnWidths: { owner: 200 },
  hiddenColumnIds: ["priority"],
  leadingColumnWidth: PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX + 40,
};

const SAMPLE_ARRANGEMENT: ProjectViewState = {
  columnOrder: [...PROJECT_SUMMARY_COLUMN_IDS],
  columnWidths: {},
  filters: INITIAL_PROJECT_FILTERS,
  groupBy: "owner",
  groupOrder: TableGroupOrder.Ascending,
  layout: "list",
  leadingColumnWidth: PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
  secondaryGroupBy: "none",
  secondaryGroupOrder: TableGroupOrder.Ascending,
  showEmptyGroups: true,
  showEmptySubgroups: true,
  sortActive: false,
  sortBy: "name",
  sortDir: "asc",
  visibleColumnIds: [...PROJECT_SUMMARY_COLUMN_IDS],
};

const SAMPLE_SAVED_VIEWS: SavedViewCollection<ProjectViewState> = {
  activeViewId: "mine",
  views: [{ arrangement: SAMPLE_ARRANGEMENT, id: "mine", name: "Mine" }],
};

export const PROJECTS_CONTRACT_HARNESS: RememberedViewContractHarness<ProjectsRememberedFields> =
  contractHarness(PROJECTS_CONTRACT_VIEW, HOST.key, {
    alternates: {
      collapsedGroups: bands(ALTERNATE_GROUPING, ProjectStatus.InProgress),
      columns: { ...SAMPLE_COLUMNS, hiddenColumnIds: ["owner"] },
      filters: {
        ...INITIAL_PROJECT_FILTERS,
        statuses: [ProjectProgressFilter.Complete],
      },
      grouping: ALTERNATE_GROUPING,
      layout: "list",
      savedViews: { ...SAMPLE_SAVED_VIEWS, activeViewId: null },
      sortActive: false,
      sortBy: "updated",
      sortDir: "asc",
    },
    corrupt: {
      collapsedGroups: "owner",
      columns: { hiddenColumnIds: "owner" },
      filters: "high",
      grouping: { primary: "owner" },
      layout: "kanban",
      savedViews: { views: "mine" },
      sortActive: "yes",
      sortBy: "velocity",
      sortDir: "up",
    },
    links: [{ search: linkSearch(LINKED), values: { filters: LINKED } }],
    samples: {
      collapsedGroups: bands(SAMPLE_GROUPING, projectOwnerKey(ADA)),
      columns: SAMPLE_COLUMNS,
      filters: { ...INITIAL_PROJECT_FILTERS, priorities: [Priority.High] },
      grouping: SAMPLE_GROUPING,
      layout: "board",
      savedViews: SAMPLE_SAVED_VIEWS,
      sortActive: true,
      sortBy: "priority",
      sortDir: "desc",
    },
    universe: {
      expected: {
        ...INITIAL_PROJECT_FILTERS,
        assigneeIds: [projectOwnerKey(ADA)],
      },
      field: "filters",
      members: new Set([
        rosterCoverage<ProjectSummaryFilters>("assigneeIds"),
        rosterMember<ProjectSummaryFilters>(
          "assigneeIds",
          projectOwnerKey(ADA)
        ),
      ]),
      stored: {
        ...INITIAL_PROJECT_FILTERS,
        assigneeIds: [projectOwnerKey(ADA), projectOwnerKey(GRACE)],
      },
    },
    useSurface: useProjectsSurface,
  });

function useProjectsSurface(
  universes?: RememberedUniverses<ProjectsRememberedFields>
) {
  const arrangement = useProjectArrangement({
    rememberedView: HOST,
    ownerRoster: ROWS,
    universes,
  });
  const {
    applyLayout,
    applySort,
    clearSort,
    collapsedGroups,
    filters,
    grouping,
    isReady,
    layout,
    rememberedView,
    setCollapsedGroups,
    setFilters,
    setGrouping,
    sortActive,
    sortBy,
    sortDir,
  } = arrangement;
  const set = useCallback(
    (field: keyof ProjectsRememberedFields, value: unknown) => {
      const gestures: Record<keyof ProjectsRememberedFields, () => void> = {
        collapsedGroups: () =>
          setCollapsedGroups(value as typeof collapsedGroups),
        columns: () =>
          rememberedView.setColumns(value as ProjectColumnPreferences),
        filters: () => setFilters(value as ProjectSummaryFilters),
        grouping: () => setGrouping(value as typeof grouping),
        layout: () => applyLayout(value as typeof layout),
        savedViews: () =>
          rememberedView.setSavedViews(
            value as SavedViewCollection<ProjectViewState>
          ),
        sortActive: () => (value ? applySort(sortBy, sortDir) : clearSort()),
        sortBy: () => applySort(value as string, sortDir),
        sortDir: () => applySort(sortBy, value as typeof sortDir),
      };
      gestures[field]();
    },
    [
      applyLayout,
      applySort,
      clearSort,
      rememberedView,
      setCollapsedGroups,
      setFilters,
      setGrouping,
      sortBy,
      sortDir,
    ]
  );
  const { columns, savedViews } = rememberedView.value;
  const value = useMemo(
    () => ({
      collapsedGroups,
      columns,
      filters,
      grouping,
      layout,
      savedViews,
      sortActive,
      sortBy,
      sortDir,
    }),
    [
      collapsedGroups,
      columns,
      filters,
      grouping,
      layout,
      savedViews,
      sortActive,
      sortBy,
      sortDir,
    ]
  );
  return { isReady, set, value };
}

function bands(
  grouping: TableGroupingState,
  band: string
): TableCollapsedGroups {
  return { [tableGroupingAxisKey(grouping) ?? ""]: [band] };
}

function linkSearch(filters: ProjectSummaryFilters): string {
  const params = new URLSearchParams();
  writeProjectFilterParams(params, filters);
  return params.toString();
}
