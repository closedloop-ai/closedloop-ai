"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import {
  emptySavedViewCollection,
  type SavedViewCollection,
} from "@repo/design-system/lib/table-saved-views";
import { useMemo } from "react";
import type { buildGrouping } from "../../shared/components/table-toolbar-controls";
import {
  enumField,
  scalarField,
} from "../../shared/remembered-view/field-kinds";
import {
  collapsedGroupsField,
  groupingField,
} from "../../shared/remembered-view/remembered-grouping";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import { rememberedField } from "../../shared/remembered-view/remembered-view-field";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import {
  useMemoryRememberedStore,
  useOwnRecordStore,
} from "../../shared/remembered-view/remembered-view-stores";
import { rosterUniverse } from "../../shared/remembered-view/roster-universe";
import { useRememberedView } from "../../shared/remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../../shared/remembered-view/use-remembered-view-list-writer";
import {
  PROJECT_FILTERS_FIELD,
  ProjectFilterRouteParam,
  parseProjectFilterParams,
  writeProjectFilterParams,
} from "./project-filter-state";
import {
  type ProjectColumnPreferences,
  type ProjectViewState,
  parseProjectColumnPreferences,
  parseProjectSavedViews,
} from "./project-saved-views";
import {
  PROJECT_SUMMARY_COLUMN_IDS,
  PROJECT_SUMMARY_COLUMNS,
  PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
  PROJECT_SUMMARY_TOOLBAR_FIELDS,
} from "./project-summary-columns";
import {
  type ProjectSummaryRow,
  projectOwnerKeys,
} from "./project-summary-row";
import {
  PROJECT_SUMMARY_SORT_COLUMNS,
  type ProjectLayout,
  type ProjectSummaryFilters,
} from "./project-summary-view";

export type ProjectsRememberedViewHost = {
  readonly key: string;
  readonly route: string;
};

export function projectsRememberedView(route?: string) {
  return defineRememberedView({
    fields: PROJECTS_REMEMBERED_FIELDS,
    id: "projects",
    keyPrefix: PROJECTS_KEY_PREFIX,
    route,
    units: {
      filters: {
        url: {
          params: Object.values(ProjectFilterRouteParam),
          read: (params) => {
            const filters = parseProjectFilterParams(params);
            return filters ? { filters } : undefined;
          },
          write: (params, values) =>
            writeProjectFilterParams(params, values.filters),
        },
      },
    },
  });
}

export type ProjectsRememberedFields = typeof PROJECTS_REMEMBERED_FIELDS;

export function projectsViewStateKey(teamId: string, archived: boolean) {
  return `${PROJECTS_KEY_PREFIX}${projectsRememberedKey(teamId, archived)}`;
}

export function projectsRememberedViewHost(
  teamId: string,
  archived: boolean
): ProjectsRememberedViewHost {
  return {
    key: projectsRememberedKey(teamId, archived),
    route: `/teams/${teamId}/projects${archived ? "/archived" : ""}`,
  };
}

export function projectFilterUniverses(
  rows: readonly ProjectSummaryRow[]
): RememberedUniverses<ProjectsRememberedFields> {
  const filters = rosterUniverse<ProjectSummaryFilters>([
    { facet: "assigneeIds", ids: projectOwnerKeys(rows), needed: true },
  ]);
  return filters ? { filters } : {};
}

export function useProjectsRememberedView(
  host: ProjectsRememberedViewHost | undefined,
  universes: RememberedUniverses<ProjectsRememberedFields> | undefined
) {
  const route = host?.route;
  const declaration = useMemo(() => projectsRememberedView(route), [route]);
  const ownRecordStore = useOwnRecordStore(declaration, host?.key);
  const memoryStore = useMemoryRememberedStore<ProjectsRememberedFields>();
  const view = useRememberedView(declaration, {
    store: host ? ownRecordStore : memoryStore,
    universes,
  });
  useRememberedViewListWriter(view);
  return view;
}

export type ProjectGroupingLevels = Parameters<typeof buildGrouping>[0];

export function projectGroupingLevels(
  grouping: TableGroupingState
): ProjectGroupingLevels {
  return {
    groupBy: grouping.primary.fieldId ?? "none",
    groupOrder: grouping.primary.order,
    secondaryGroupBy: grouping.secondary.fieldId ?? "none",
    secondaryGroupOrder: grouping.secondary.order,
    showEmptyGroups: grouping.primary.showEmptyGroups,
    showEmptySubgroups: grouping.secondary.showEmptyGroups,
  };
}

export function distinctProjectGrouping(
  grouping: TableGroupingState
): TableGroupingState {
  const { primary, secondary } = grouping;
  return primary.fieldId !== null && secondary.fieldId === primary.fieldId
    ? { ...grouping, secondary: { ...secondary, fieldId: null } }
    : grouping;
}

const PROJECTS_KEY_PREFIX = "table:view:";

const PROJECTS_KEY_BASE = "team-projects-portable";

function projectsTeamScope(teamId: string, archived: boolean) {
  return `${teamId}:${archived ? "archived" : "active"}`;
}

function projectsRememberedKey(teamId: string, archived: boolean) {
  return `${PROJECTS_KEY_BASE}:${projectsTeamScope(teamId, archived)}`;
}

const PROJECT_LAYOUTS = {
  board: true,
  list: true,
} as const satisfies Record<ProjectLayout, true>;

const SORT_DIRECTIONS = {
  asc: true,
  desc: true,
} as const satisfies Record<SortDirection, true>;

const PROJECT_DEFAULT_GROUPING: TableGroupingState = {
  primary: { ...EMPTY_TABLE_GROUPING.primary, showEmptyGroups: true },
  secondary: { ...EMPTY_TABLE_GROUPING.secondary, showEmptyGroups: true },
};

const DEFAULT_COLUMN_PREFERENCES: ProjectColumnPreferences = {
  columnOrder: [...PROJECT_SUMMARY_COLUMN_IDS],
  columnWidths: Object.fromEntries(
    PROJECT_SUMMARY_COLUMNS.map((column) => [
      column.id,
      column.width.default ?? MIN_COLUMN_WIDTH_PX,
    ])
  ),
  hiddenColumnIds: [],
  leadingColumnWidth: PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
};

const PROJECTS_REMEMBERED_FIELDS = {
  collapsedGroups: collapsedGroupsField(),
  columns: rememberedField<ProjectColumnPreferences>({
    default: DEFAULT_COLUMN_PREFERENCES,
    optionsMenu: false,
    parse: parseProjectColumnPreferences,
  }),
  filters: PROJECT_FILTERS_FIELD,
  grouping: groupingField({
    default: PROJECT_DEFAULT_GROUPING,
    isGroupableField: (fieldId) =>
      PROJECT_SUMMARY_TOOLBAR_FIELDS.some(
        (field) => field.groupable && field.id === fieldId
      ),
  }),
  layout: enumField(Object.keys(PROJECT_LAYOUTS) as ProjectLayout[], {
    default: "list",
  }),
  savedViews: rememberedField<SavedViewCollection<ProjectViewState>>({
    default: emptySavedViewCollection<ProjectViewState>(),
    optionsMenu: false,
    parse: parseProjectSavedViews,
  }),
  sortActive: scalarField<boolean>("boolean", {
    default: false,
  }),
  sortBy: enumField(PROJECT_SUMMARY_SORT_COLUMNS, {
    default: "name",
  }),
  sortDir: enumField(Object.keys(SORT_DIRECTIONS) as SortDirection[], {
    default: "asc",
  }),
};
