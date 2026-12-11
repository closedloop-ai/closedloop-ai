"use client";

import { ActiveFiltersBar } from "@repo/design-system/components/ui/active-filters-bar";
import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import {
  TableChoiceCell,
  TableDateCell,
  TableIdentityCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/table-filters";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import {
  ColumnFieldKind,
  createColumnRegistry,
} from "@repo/design-system/lib/column-registry";
import { type Dispatch, type SetStateAction, useState } from "react";
import { DocumentsEmptyState } from "../../../documents/components/table/documents-empty-state";
import { formatRelativeTime } from "../../../shared/lib/date-utils";
import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "../../../shared/lib/facet-filter";
import { toggleListValue } from "../../../shared/lib/toggle-list-value";
import { ArtifactTypeIcons } from "../../../shell/v2/components/web-master-preview/shared/artifact-icons";
import {
  INBOX_NOTIFICATIONS_NOW,
  InboxArtifactType,
  inboxProjects,
  type OwnedArtifact,
} from "./inbox-notifications-fixtures";
import {
  inboxArtifactTypeLabels,
  inboxLabels,
} from "./inbox-notifications-labels";
import {
  EMPTY_MY_ARTIFACTS_FILTERS,
  isMyArtifactsFilterActive,
  type MyArtifactsFilters,
  myArtifactStatusOptions,
  selectMyArtifacts,
} from "./inbox-notifications-model";

const MyArtifactsColumn = {
  Type: "type",
  Project: "project",
  Status: "status",
  Updated: "updated",
} as const;

const iconByType = {
  [InboxArtifactType.Document]: ArtifactTypeIcons.Document,
  [InboxArtifactType.Branch]: ArtifactTypeIcons.Branch,
  [InboxArtifactType.Deployment]: ArtifactTypeIcons.Prototype,
  [InboxArtifactType.Session]: ArtifactTypeIcons.Session,
};

const columnRegistry = createColumnRegistry(
  [
    {
      id: MyArtifactsColumn.Type,
      label: inboxLabels.type,
      kind: ColumnFieldKind.Choice,
    },
    {
      id: MyArtifactsColumn.Project,
      label: inboxLabels.project,
      kind: ColumnFieldKind.Text,
    },
    {
      id: MyArtifactsColumn.Status,
      label: inboxLabels.status,
      kind: ColumnFieldKind.Choice,
    },
    {
      id: MyArtifactsColumn.Updated,
      label: inboxLabels.updated,
      kind: ColumnFieldKind.Date,
    },
  ].map((column) => ({
    ...column,
    width: { default: 168, min: 128 },
    movable: false,
    resizable: false,
    sortable: false,
    filterable: false,
    groupable: false,
  }))
);

const columnLayout = resolveColumnLayout(
  columnRegistry,
  {},
  { leadingTracks: ["minmax(18rem, 1fr)"] }
);

const projectNameById = new Map(
  inboxProjects.map((project) => [project.id, project.name])
);

export function MyArtifactsTable({
  artifacts,
  initialFilters = EMPTY_MY_ARTIFACTS_FILTERS,
}: {
  artifacts: readonly OwnedArtifact[];
  initialFilters?: MyArtifactsFilters;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const viewModel = buildFacetOnlyFiltersViewModel(
    facetGroups(artifacts, filters, setFilters)
  );
  const filterActive = isMyArtifactsFilterActive(filters);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 items-center justify-end gap-1.5 border-b px-3 py-1.5">
        <FilterPopover
          controller={NOOP_TABLE_FILTERS_CONTROLLER}
          onClear={
            filterActive
              ? () => setFilters(EMPTY_MY_ARTIFACTS_FILTERS)
              : undefined
          }
          viewModel={viewModel}
        />
      </div>
      {filterActive ? (
        <div className="shrink-0 border-b pt-2">
          <ActiveFiltersBar
            controller={NOOP_TABLE_FILTERS_CONTROLLER}
            showFilterControls={false}
            viewModel={viewModel}
          />
        </div>
      ) : null}
      <MyArtifactsGrid
        artifacts={artifacts}
        filters={filters}
        onFiltersChange={setFilters}
      />
    </div>
  );
}

function MyArtifactsGrid({
  artifacts,
  filters,
  onFiltersChange,
}: {
  artifacts: readonly OwnedArtifact[];
  filters: MyArtifactsFilters;
  onFiltersChange: (filters: MyArtifactsFilters) => void;
}) {
  const rows = selectMyArtifacts(artifacts, filters);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {rows.length ? (
        <GridTableV2
          columnOrder={columnLayout.columnOrder}
          columns={columnLayout.columns}
          columnWidths={columnLayout.columnWidths}
          getRowId={(artifact: OwnedArtifact) => artifact.id}
          gridTemplateColumns={columnLayout.gridTemplateColumns}
          items={rows}
          leadingLabel={inboxLabels.title}
          renderCell={renderCell}
          renderLead={(artifact) => (
            <TableIdentityCell
              icon={iconByType[artifact.type]}
              slug={artifact.id}
              title={artifact.title}
            />
          )}
          staticTableSemantics
          virtualizeRows={false}
        />
      ) : (
        <DocumentsEmptyState
          hasAnyItems={artifacts.length > 0}
          isFilterActive={isMyArtifactsFilterActive(filters)}
          onClearFilters={() => onFiltersChange(EMPTY_MY_ARTIFACTS_FILTERS)}
        />
      )}
    </div>
  );
}

function renderCell(columnId: string, artifact: OwnedArtifact) {
  switch (columnId) {
    case MyArtifactsColumn.Type:
      return <TableChoiceCell label={inboxArtifactTypeLabels[artifact.type]} />;
    case MyArtifactsColumn.Project:
      return (
        <TableTextCell
          value={
            artifact.projectId ? projectNameById.get(artifact.projectId) : null
          }
        />
      );
    case MyArtifactsColumn.Status:
      return <TableChoiceCell label={artifact.statusLabel} />;
    case MyArtifactsColumn.Updated:
      return (
        <TableDateCell
          value={formatRelativeTime(artifact.updatedAt, {
            now: INBOX_NOTIFICATIONS_NOW,
          })}
        />
      );
    default:
      return null;
  }
}

function facetGroups(
  artifacts: readonly OwnedArtifact[],
  filters: MyArtifactsFilters,
  onChange: Dispatch<SetStateAction<MyArtifactsFilters>>
): FilterMenuGroup[] {
  const types = Object.values(InboxArtifactType);
  return [
    {
      id: "project",
      label: inboxLabels.project,
      options: inboxProjects.map((project) => ({
        id: project.id,
        label: project.name,
      })),
      selectedValues: filters.projectIds,
      onToggle: (value) =>
        onChange((current) => ({
          ...current,
          projectIds: toggleListValue(current.projectIds, value),
        })),
    },
    {
      id: "artifact-type",
      label: inboxLabels.artifactType,
      options: types.map((type) => ({
        id: type,
        label: inboxArtifactTypeLabels[type],
      })),
      selectedValues: filters.artifactTypes,
      onToggle: (value) => {
        const type = types.find((candidate) => candidate === value);
        if (type) {
          onChange((current) => ({
            ...current,
            artifactTypes: toggleListValue(current.artifactTypes, type),
          }));
        }
      },
    },
    {
      id: "status",
      label: inboxLabels.status,
      options: myArtifactStatusOptions(artifacts),
      selectedValues: filters.statuses,
      onToggle: (value) =>
        onChange((current) => ({
          ...current,
          statuses: toggleListValue(current.statuses, value),
        })),
    },
  ];
}
