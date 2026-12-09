"use client";

import {
  AgentComponentGroupBy,
  AgentComponentSortDir,
  AgentComponentSortKey,
  AgentMetricMode,
  LEGACY_AGENT_METRIC_MODES,
} from "@repo/api/src/types/agent-component";
import { GridPreferenceGridKey } from "@repo/api/src/types/grid-preferences";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { useCallback } from "react";
import { z } from "zod";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import {
  type RestoredTableView,
  usePersistedTableViewState,
} from "../../shared/hooks/use-persisted-table-view-state";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import {
  advanceViewStateVersions,
  PERSISTED_COLUMN_WIDTHS_SCHEMA,
  PERSISTED_PAGE_SIZE_SCHEMA,
  PERSISTED_STRING_ARRAY_SCHEMA,
  PERSISTED_VERSION_MARKER_SCHEMA,
  PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  persistedEnumValues,
  resolveViewStateVersions,
  ViewStateAxis,
  type ViewStateVersions,
  viewStateVersionOf,
} from "../../shared/lib/view-state-axes";
import type { RememberedRecordExtras } from "../../shared/remembered-view/remembered-view-declaration";
import { useTableRecordStore } from "../../shared/remembered-view/remembered-view-stores";
import {
  AGENTS_REMEMBERED_VIEW,
  type AgentsRememberedFields,
} from "../lib/agents-remembered-view";
import {
  AGENTS_SAVED_VIEW_VERSION,
  LEGACY_AGENTS_DEFAULT_SORT,
  migrateSavedSort,
  USAGE_AGENTS_DEFAULT_SORT,
} from "../lib/agents-saved-view-migration";
import { AGENTS_PAGE_SIZE } from "../lib/agents-timeframe";

export const AGENT_COMPONENT_TOGGLEABLE_COLUMNS = [
  { id: "type", label: "Type" },
  { id: "collaborators", label: AGENT_COMPONENT_AUTHORS_LABEL },
  { id: "source", label: "Source" },
  { id: "harness", label: "Harness" },
  {
    id: "metric",
    label:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged].label,
  },
  { id: "invocations", label: "Invocations" },
  { id: "sessions", label: "Sessions" },
] as const;

export type AgentComponentColumnId =
  (typeof AGENT_COMPONENT_TOGGLEABLE_COLUMNS)[number]["id"];

const AGENT_COMPONENT_COLUMN_IDS: readonly AgentComponentColumnId[] =
  AGENT_COMPONENT_TOGGLEABLE_COLUMNS.map((column) => column.id);

const SOURCE_COLUMN_HIDDEN_BY_DEFAULT: readonly AgentComponentColumnId[] = [
  "source",
];
const NO_COLUMNS_HIDDEN_BY_DEFAULT: readonly AgentComponentColumnId[] = [];

const SORT_KEYS = persistedEnumValues(AgentComponentSortKey);
const SORT_DIRS = persistedEnumValues(AgentComponentSortDir);
const GROUP_BY_VALUES = persistedEnumValues(AgentComponentGroupBy);
const METRIC_MODES = persistedEnumValues(AgentMetricMode);

const savedViewSchema = z.object({
  sortKey: z.enum(SORT_KEYS).default(LEGACY_AGENTS_DEFAULT_SORT.sortKey),
  sortDir: z.enum(SORT_DIRS).default(LEGACY_AGENTS_DEFAULT_SORT.sortDir),
  groupBy: z.enum(GROUP_BY_VALUES).default(AgentComponentGroupBy.None),
  metricMode: z
    .preprocess(
      (value) =>
        typeof value === "string" && value in LEGACY_AGENT_METRIC_MODES
          ? LEGACY_AGENT_METRIC_MODES[value]
          : value,
      z.enum(METRIC_MODES)
    )
    .default(AgentMetricMode.LocPerDollar),
  hiddenColumns: PERSISTED_STRING_ARRAY_SCHEMA,
  columnOrder: PERSISTED_STRING_ARRAY_SCHEMA,
  columnWidths: PERSISTED_COLUMN_WIDTHS_SCHEMA,
  pageSize: PERSISTED_PAGE_SIZE_SCHEMA,
  viewStateVersions: PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  savedViewVersion: PERSISTED_VERSION_MARKER_SCHEMA,
  ...AGENTS_REMEMBERED_VIEW.schemaShape,
});

type AgentComponentsExtras = RememberedRecordExtras<AgentsRememberedFields> & {
  groupBy: AgentComponentGroupBy;
  metricMode: AgentMetricMode;
  viewStateVersions: ViewStateVersions;
};

const DEFAULT_EXTRAS_MIGRATED: AgentComponentsExtras = {
  groupBy: AgentComponentGroupBy.None,
  metricMode: AgentMetricMode.LocPerDollar,
  viewStateVersions: { [ViewStateAxis.Sort]: AGENTS_SAVED_VIEW_VERSION },
};

const AGENTS_OPTIONS_MENU_EXTRAS: Partial<AgentComponentsExtras> = {
  groupBy: DEFAULT_EXTRAS_MIGRATED.groupBy,
};

function parseSavedViewWithMigrations(
  raw: unknown
): RestoredTableView<
  AgentComponentSortKey,
  AgentComponentSortDir,
  AgentComponentsExtras
> | null {
  return parseSavedViewInternal(raw, true);
}

function parseSavedViewInternal(
  raw: unknown,
  applyMigrations: boolean
): RestoredTableView<
  AgentComponentSortKey,
  AgentComponentSortDir,
  AgentComponentsExtras
> | null {
  const result = savedViewSchema.safeParse(raw);
  if (!result.success) {
    return null;
  }
  const {
    sortKey,
    sortDir,
    hiddenColumns,
    columnOrder,
    columnWidths,
    groupBy,
    metricMode,
    pageSize,
    viewStateVersions: envelopeVersions,
    savedViewVersion,
    ...remembered
  } = result.data;
  const storedVersions = resolveViewStateVersions(
    { [ViewStateAxis.Sort]: savedViewVersion },
    envelopeVersions
  );
  const storedSortVersion = viewStateVersionOf(
    storedVersions,
    ViewStateAxis.Sort
  );
  const migrated = applyMigrations
    ? migrateSavedSort({ sortDir, sortKey }, storedSortVersion)
    : { sort: { sortDir, sortKey }, version: storedSortVersion };
  const viewStateVersions = advanceViewStateVersions(storedVersions, {
    [ViewStateAxis.Sort]: migrated.version,
  });
  return {
    sortKey: migrated.sort.sortKey,
    sortDir: migrated.sort.sortDir,
    hiddenColumns,
    columnOrder,
    columnWidths,
    pageSize,
    extras: {
      ...remembered,
      groupBy,
      metricMode,
      viewStateVersions,
    },
  };
}

export function useAgentComponentsViewState(persistKey?: string) {
  const defaultSort = USAGE_AGENTS_DEFAULT_SORT;
  const sourceColumnOptIn = useFeatureFlagEnabledOptional(
    AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY
  );
  const {
    sortKey,
    sortDir,
    extras,
    setExtras: setRecordExtras,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    setSort,
    toggleSortDir,
    toggleColumn,
    resetColumns,
    isViewReady,
    pageSize,
    setPageSize,
  } = usePersistedTableViewState<
    AgentComponentSortKey,
    AgentComponentSortDir,
    AgentComponentColumnId,
    AgentComponentsExtras
  >({
    persistKey,
    keyPrefix: "agents:saved-view:",
    gridKey: GridPreferenceGridKey.Agents,
    columnIds: AGENT_COMPONENT_COLUMN_IDS,
    defaultHiddenColumns: sourceColumnOptIn
      ? SOURCE_COLUMN_HIDDEN_BY_DEFAULT
      : NO_COLUMNS_HIDDEN_BY_DEFAULT,
    defaultSortKey: defaultSort.sortKey,
    defaultSortDir: defaultSort.sortDir,
    sortDirs: [AgentComponentSortDir.Asc, AgentComponentSortDir.Desc],
    defaultExtras: DEFAULT_EXTRAS_MIGRATED,
    defaultPageSize: AGENTS_PAGE_SIZE,
    parse: parseSavedViewWithMigrations,
  });

  const { store: rememberedStore, setExtras } = useTableRecordStore(
    AGENTS_REMEMBERED_VIEW,
    {
      extras,
      isViewReady,
      optionsMenuExtras: AGENTS_OPTIONS_MENU_EXTRAS,
      pageSize,
      resetColumns,
      setExtras: setRecordExtras,
      setPageSize,
    }
  );

  const setGroupBy = useCallback(
    (groupBy: AgentComponentGroupBy) =>
      setExtras((prev) => ({ ...prev, groupBy })),
    [setExtras]
  );

  const setMetricMode = useCallback(
    (metricMode: AgentMetricMode) =>
      setExtras((prev) => ({ ...prev, metricMode })),
    [setExtras]
  );

  return {
    sortKey,
    sortDir,
    groupBy: extras.groupBy,
    metricMode: extras.metricMode,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    setSort,
    toggleSortDir,
    toggleColumn,
    resetColumns,
    setGroupBy,
    setMetricMode,
    pageSize,
    setPageSize,
    isViewReady,
    rememberedStore,
  };
}
