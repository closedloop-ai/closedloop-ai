import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import type { ArtifactListRememberedView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import {
  ARTIFACT_LIST_DEFAULT_FILTERS,
  type ArtifactListFilters,
  artifactListRestingGrouping,
  artifactRouteGrouping,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import { useGenericArtifactListController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { useArtifactListShellState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-state";
import type { SavedViewRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-saved-views";
import { GenericArtifactListView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import {
  ArtifactKind,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { tableGroupingAxisKey } from "@repo/app/shared/lib/table-collapsed-groups";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import type { RememberedValues } from "@repo/app/shared/remembered-view/remembered-view-field";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { createElement, useCallback } from "react";

type ShellFields = ArtifactListRememberedView["fields"];
type ShellField = keyof ShellFields & string;
type ShellValues = RememberedValues<ShellFields>;

const PERSIST_KEY = "contract-list";
const RESTING = artifactListRestingGrouping("none");
const STATUS_THEN_OWNER: TableGroupingState = artifactRouteGrouping(
  "status",
  "owner",
  TableGroupOrder.Descending,
  TableGroupOrder.Descending
);
const OWNER_THEN_STATUS: TableGroupingState = {
  primary: {
    fieldId: "owner",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: true,
  },
  secondary: {
    fieldId: "status",
    order: TableGroupOrder.Custom,
    showEmptyGroups: true,
  },
};
const STATUS_THEN_OWNER_AXIS = tableGroupingAxisKey(STATUS_THEN_OWNER) ?? "";
const OWNER_THEN_STATUS_AXIS = tableGroupingAxisKey(OWNER_THEN_STATUS) ?? "";
const OWNED_FILTERS: ArtifactListFilters = {
  ...ARTIFACT_LIST_DEFAULT_FILTERS,
  tags: ["tag-1"],
};

const SAVED_VIEW: SavedViewRecord = {
  id: "personal-1",
  name: "Mine",
  scope: "personal",
  state: {
    columnIds: ["owner"],
    filters: {
      favoritesOnly: false,
      kinds: [],
      mineOnly: true,
      owners: [],
      statuses: [],
      tags: [],
      updatedPreset: null,
    },
    groupBy: "none",
    groupOrder: "custom",
    layout: "list",
    metricKeys: [],
    secondaryGroupBy: "none",
    secondaryGroupOrder: "asc",
    showEmptyGroups: true,
    showEmptySubgroups: true,
    sortActive: false,
    sortBy: "name",
    sortDir: "asc",
  },
};

export function artifactListContractHarness(
  declaration: ArtifactListRememberedView,
  options: {
    readonly quickFilters: boolean;
    readonly dated: boolean;
  }
): RememberedViewContractHarness<ShellFields> {
  return contractHarness(declaration, PERSIST_KEY, {
    alternates: {
      activeSavedViewId: "personal-2",
      collapsedGroups: { [OWNER_THEN_STATUS_AXIS]: ["Alex"] },
      customFieldFilters: { stage: { min: 1 } },
      extensionFilters: { priority: { selectedValues: ["Low"] } },
      filters: {
        ...ARTIFACT_LIST_DEFAULT_FILTERS,
        favoritesOnly: true,
        kinds: [ArtifactKind.Issue],
      },
      grouping: OWNER_THEN_STATUS,
      layout: "list",
      columnOrder: ["owner"],
      columnWidths: { status: 140 },
      columns: ["status"],
      dateRange: "7d",
      hideCompleted: false,
      knownColumns: ["owner"],
      leadingWidth: 300,
      metrics: ["open"],
      pageSize: 100,
      savedViews: [],
    },
    corrupt: {
      activeSavedViewId: 5,
      collapsedGroups: "Draft",
      customFieldFilters: { priority: { selectedValues: "High" } },
      extensionFilters: ["priority"],
      filters: 7,
      grouping: { primary: { fieldId: 7 } },
      layout: "grid",
      columnOrder: "owner",
      columnWidths: { owner: "wide" },
      columns: 7,
      dateRange: "1y",
      hideCompleted: "yes",
      knownColumns: 7,
      leadingWidth: -4,
      metrics: [3],
      pageSize: 33,
      savedViews: [{ id: "broken" }],
    },
    flags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
    optionsMenu: {
      Page: artifactListPage(declaration),
      triggers: ["Options", "View"],
    },
    links: [
      {
        search: "columns=title,owner",
        values: { columns: ["title", "owner"] },
      },
      { search: "metrics=total", values: { metrics: ["total"] } },
      ...(options.quickFilters
        ? [{ search: "hideCompleted=true", values: { hideCompleted: true } }]
        : []),
      {
        search: "mine=true&statuses=in_review,Needs%20you",
        values: {
          customFieldFilters: {},
          extensionFilters: {},
          filters: {
            ...ARTIFACT_LIST_DEFAULT_FILTERS,
            mineOnly: true,
            statuses: [ARTIFACT_STATUS_ROOT.InReview],
          },
        },
      },
      {
        search: "group=status&subgroup=owner&emptyGroups=false",
        values: {
          grouping: {
            primary: {
              fieldId: "status",
              order: TableGroupOrder.Custom,
              showEmptyGroups: false,
            },
            secondary: { ...RESTING.secondary, fieldId: "owner" },
          },
        },
      },
      { search: "group=none", values: { grouping: RESTING } },
      { search: "layout=board", values: { layout: "board" } },
      {
        search: "view=personal-9",
        values: { activeSavedViewId: "personal-9" },
      },
      ...(options.dated
        ? [{ search: "range=30d", values: { dateRange: "30d" } }]
        : []),
    ],
    samples: {
      activeSavedViewId: "personal-1",
      collapsedGroups: { [STATUS_THEN_OWNER_AXIS]: ["Draft"] },
      customFieldFilters: { priority: { selectedValues: ["High"] } },
      extensionFilters: { stage: { max: 9 } },
      filters: {
        ...ARTIFACT_LIST_DEFAULT_FILTERS,
        mineOnly: true,
        owners: ["owner-1"],
        statuses: [ARTIFACT_STATUS_ROOT.InReview],
        tags: ["tag-1"],
      },
      grouping: STATUS_THEN_OWNER,
      layout: "board",
      columnOrder: ["status", "owner"],
      columnWidths: { owner: 180 },
      columns: ["owner", "status"],
      dateRange: "90d",
      hideCompleted: true,
      knownColumns: ["status"],
      leadingWidth: 420,
      metrics: ["open", "total"],
      pageSize: 50,
      savedViews: [SAVED_VIEW],
    },
    universe: {
      expected: { ...OWNED_FILTERS, owners: ["owner-kept"] },
      field: "filters",
      members: new Set([
        rosterCoverage<ArtifactListFilters>("owners"),
        rosterMember<ArtifactListFilters>("owners", "owner-kept"),
      ]),
      stored: { ...OWNED_FILTERS, owners: ["owner-kept", "owner-gone"] },
    },
    useSurface(universes) {
      const shell = useArtifactListShellState({
        configuredColumns: NO_COLUMNS,
        dateDimensionPresent: true,
        defaultGroupBy: "none",
        rememberedView: { declaration, key: PERSIST_KEY, universes },
        summaryMetricDefinitions: NO_METRICS,
        tableQuickFilters: options.quickFilters,
      });
      const {
        dateDimension,
        filters,
        rememberedView,
        setActiveSavedViewId,
        setArtifactColumnWidth,
        setCollapsedGroups,
        setColumnOrder,
        setColumnWidths,
        setCustomFieldFilters,
        setExtensionFilters,
        setFilters,
        setGrouping,
        setLayout,
        setPageSize,
        setVisibleColumnIds,
        setVisibleMetricKeys,
      } = shell;
      const { quickFilters } = options;
      const set = useCallback(
        <K extends ShellField>(field: K, value: ShellValues[K]) => {
          const gestures: {
            [F in ShellField]: (next: ShellValues[F]) => void;
          } = {
            activeSavedViewId: setActiveSavedViewId,
            collapsedGroups: setCollapsedGroups,
            customFieldFilters: setCustomFieldFilters,
            extensionFilters: setExtensionFilters,
            filters: (next) => setFilters({ ...filters, ...next }),
            grouping: setGrouping,
            layout: setLayout,
            columnOrder: (next) => setColumnOrder([...(next ?? [])]),
            columnWidths: (next) => setColumnWidths({ ...next }),
            columns: (next) => setVisibleColumnIds(new Set(next)),
            dateRange: (next) => {
              if (dateDimension.present && next !== null) {
                dateDimension.setRange(next);
              }
            },
            hideCompleted: (next) =>
              quickFilters
                ? setFilters({ ...filters, hideCompleted: next === true })
                : rememberedView.setHideCompleted(next),
            knownColumns: rememberedView.setKnownColumns,
            leadingWidth: (next) => {
              if (next !== null) {
                setArtifactColumnWidth(next);
              }
            },
            metrics: (next) => setVisibleMetricKeys(new Set(next)),
            pageSize: setPageSize,
            savedViews: rememberedView.setSavedViews,
          };
          gestures[field](value);
        },
        [
          dateDimension,
          filters,
          quickFilters,
          rememberedView,
          setActiveSavedViewId,
          setArtifactColumnWidth,
          setCollapsedGroups,
          setColumnOrder,
          setColumnWidths,
          setCustomFieldFilters,
          setExtensionFilters,
          setFilters,
          setGrouping,
          setLayout,
          setPageSize,
          setVisibleColumnIds,
          setVisibleMetricKeys,
        ]
      );
      return {
        isReady: rememberedView.isReady,
        reset: shell.resetView,
        set,
        value: rememberedView.value,
      };
    },
  });
}

const NO_COLUMNS = [] as const;
const NO_METRICS = [] as const;

function artifactListPage(declaration: ArtifactListRememberedView) {
  return function ArtifactListPage() {
    const controller = useGenericArtifactListController({
      artifacts: genericArtifacts,
      onOpenArtifact: openNothing,
      rememberedView: { declaration, key: PERSIST_KEY },
    });
    return createElement(GenericArtifactListView, { controller, host: {} });
  };
}

function openNothing() {
  return;
}

const SHELL_SORT_IDS = [
  ["name", "title"],
  ["owner", "assignee"],
  ["status", "status"],
  ["updated", "updated"],
  ["currentVersion", "currentVersion"],
  ["priority", "priority"],
  ["tags", "tags"],
  ["project", "project"],
  ["slug", "slug"],
  ["stackRank", "stackRank"],
] as const;

export const ARTIFACT_LIST_OLD_SORT_LINKS = [
  ...SHELL_SORT_IDS.map(([id, column]) => ({
    search: `sort=${id}&direction=desc`,
    values: { sort: { column, direction: "desc" as const } },
  })),
  {
    search: "sort=name",
    values: { sort: { column: "title", direction: "asc" as const } },
  },
];
