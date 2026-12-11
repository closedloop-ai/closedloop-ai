"use client";

import {
  DocumentType,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import { documentCustomFieldCreationValues } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  DOCUMENTS_SUMMARY_CARD_INFO,
  DOCUMENTS_SUMMARY_CARD_LABELS,
  DocumentsSummaryCardId,
} from "@repo/app/documents/lib/documents-summary-cards";
import {
  genericArtifactFacetForKey,
  genericArtifactStatusFromRaw,
  genericArtifactStatusMatchesKey,
  genericArtifactStatusOptions,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  type ArtifactFilters,
  type ArtifactListColumn,
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ARTIFACT_LIST_SORT_LINK_ALIASES } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { formatRelativeTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import {
  getUserDisplayName,
  getUserInitials,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import {
  isPriorityValue,
  PRIORITY_RANK_NONE,
  priorityLabel,
  priorityRank,
} from "@repo/design-system/lib/priority-order";
import { compareNullableNumber } from "@repo/lib/sort-comparators";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "../lib/artifact-dependency-counts";

export const DOCUMENTS_PROTOTYPE_COLUMNS = [
  "owner",
  "collaborators",
  "status",
  "relatedSessions",
  "comments",
  "updated",
  "currentVersion",
  "tags",
] as const;

/**
 * ISS-14621: the Attributed session cost per matching artifact card's key.
 * Declared above the metric lists that read it at module evaluation.
 */
export const ARTIFACT_COST_PER_ARTIFACT_KEY = "cost-per-artifact";

export const DOCUMENTS_PROTOTYPE_METRICS = [
  {
    key: "documents",
    label: "Documents",
    info: {
      what: "Matching documents",
      how: "Count of documents in the current view.",
    },
  },
  {
    key: ArtifactCostCardKey.Total,
    // ISS-14615: the shared session cost card's artifact-view label.
    label: ATTRIBUTED_SESSION_COST_LABEL,
    info: {
      // Marisol Ashgrove, 2026-11-30 (#10234 copy ruling): supersedes ISS-13833.
      what: "Session cost attributed to matching artifacts",
      how: "Sums API charges and estimated subscription usage across the sessions linked to each artifact in this view.",
    },
  },
  {
    key: ARTIFACT_COST_PER_ARTIFACT_KEY,
    label: ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
    info: {
      what: ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
      // Cosimo Corrigan, 2026-12-07 (ISS-15222).
      how: "The average cost of artifacts with known cost that match the filter.",
    },
  },
  {
    key: "metric-four",
    label:
      DOCUMENTS_SUMMARY_CARD_LABELS[DocumentsSummaryCardId.ProducedBySessions],
    info: DOCUMENTS_SUMMARY_CARD_INFO[
      DocumentsSummaryCardId.ProducedBySessions
    ],
  },
  {
    key: "metric-five",
    label:
      DOCUMENTS_SUMMARY_CARD_LABELS[DocumentsSummaryCardId.UpdatedInWindow],
    info: DOCUMENTS_SUMMARY_CARD_INFO[DocumentsSummaryCardId.UpdatedInWindow],
  },
] as const;

export const DOCUMENTS_UNAVAILABLE_COLUMN_CAPABILITIES = {
  comments: { filterable: false, sortable: false, groupable: false },
  relatedSessions: { filterable: false, sortable: false, groupable: false },
} as const;

export const ISSUE_PROJECT_COLUMN_ID = "project" as const;
export const ISSUE_PRIORITY_COLUMN_ID = "priority" as const;

export const DOCUMENTS_RETIRED_COLUMN_IDS: readonly string[] = [
  "document-type",
  "kind",
  "type",
];

export function documentToPrototypeListRow(
  document: DocumentWithProject,
  now: number
): GenericArtifact {
  const updatedAt = new Date(document.updatedAt).getTime();
  const createdAt = new Date(document.createdAt).getTime();
  return {
    id: document.id,
    slug: document.slug,
    title: document.title,
    summary: "",
    kind:
      document.type === DocumentType.Feature
        ? ArtifactKind.Issue
        : ArtifactKind.Document,
    status:
      genericArtifactStatusFromRaw(
        document.type === DocumentType.Feature
          ? ArtifactKind.Issue
          : ArtifactKind.Document,
        document.status
      ) ?? ArtifactStatus.Draft,
    statusRaw: document.status,
    ownerId: document.assigneeId,
    creatorId: document.createdById,
    owner: document.assignee
      ? getUserDisplayName(document.assignee)
      : UNASSIGNED_ASSIGNEE_LABEL,
    ownerInitials: document.assignee
      ? getUserInitials(document.assignee.firstName, document.assignee.lastName)
      : "",
    ownerAvatarUrl: document.assignee?.avatarUrl ?? null,
    repository: null,
    project: document.project?.name ?? null,
    tags: document.tags?.map((tag) => tag.name) ?? [],
    tagIds: document.tags?.map((tag) => tag.id) ?? [],
    currentVersion: String(document.latestVersion),
    updated: formatRelativeTimeOrFallback(document.updatedAt),
    updatedAt: document.updatedAt,
    creationValues: {
      ...documentCustomFieldCreationValues(document),
      priority: document.priority,
      projectId: document.projectId,
    },
    updatedAgoMinutes: (now - updatedAt) / 60_000,
    createdAgoDays: (now - createdAt) / 86_400_000,

    collaborators: [],
    aiSpend: 0,
    timeToReadyMinutes: 0,
    outcomeScore: 0,
    activityCount: 0,
    relationshipCount: 0,
  };
}

export const ISSUES_PROTOTYPE_COLUMNS = [
  "owner",
  "collaborators",
  "status",
  "relatedSessions",
  "comments",
  "updated",
  "currentVersion",
  "tags",
  "priority",
] as const;

export const ISSUES_PROTOTYPE_METRICS = [
  {
    ...DOCUMENTS_PROTOTYPE_METRICS[0],
    key: "issues",
    label: "Issues",
    info: {
      what: "Matching issues",
      how: "Count of issues in the current view.",
    },
  },
  DOCUMENTS_PROTOTYPE_METRICS[1],
  DOCUMENTS_PROTOTYPE_METRICS[2],
  DOCUMENTS_PROTOTYPE_METRICS[3],
  DOCUMENTS_PROTOTYPE_METRICS[4],
] as const;

export function issuesPrototypeColumns(): ArtifactListColumnExtension[] {
  return [
    {
      id: ISSUE_PROJECT_COLUMN_ID,
      label: "Project",
      kind: ColumnFieldKind.Choice,
      width: columnWidthBounds(180),
      sortable: true,
      filterable: true,
      groupable: true,
      sortValue: (artifact) => artifact.project ?? "",
      filterValues: (artifact) => {
        const id = artifact.creationValues?.projectId;
        return typeof id === "string" ? [id] : [];
      },

      matchesFilter: (artifact, selectedValues) => {
        const id = artifact.creationValues?.projectId;
        return selectedValues.includes(
          typeof id === "string" && id.length > 0 ? id : ARTIFACT_GROUP_NO_VALUE
        );
      },
      groupValue: (artifact) => {
        const id = artifact.creationValues?.projectId;
        return typeof id === "string" ? id : "";
      },
      valueLabel: (value, artifacts) =>
        artifacts.find(
          (artifact) => artifact.creationValues?.projectId === value
        )?.project ?? value,
      renderCell: (artifact) => artifact.project,
    },
    artifactPriorityColumn(),
  ];
}

export function documentsPrototypeColumns(): ArtifactListColumnExtension[] {
  return issuesPrototypeColumns().map((column) =>
    column.id === ISSUE_PRIORITY_COLUMN_ID
      ? documentsPriorityColumn()
      : { ...column, filterable: false, groupable: false, sortable: false }
  );
}

export function artifactMetricDefinitions(
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue
) {
  return kind === ArtifactKind.Issue
    ? ISSUES_PROTOTYPE_METRICS
    : DOCUMENTS_PROTOTYPE_METRICS;
}

function displayPriority(value: string): string {
  return isPriorityValue(value) ? priorityLabel(value) : value;
}

const SHELL_SORT_COLUMNS: Readonly<Record<string, string>> =
  ARTIFACT_LIST_SORT_LINK_ALIASES.columns;

export function prototypeSortColumn(column: string): string {
  const shell = Object.keys(SHELL_SORT_COLUMNS).find(
    (id) => SHELL_SORT_COLUMNS[id] === column
  );
  return shell ?? column;
}

export function productionSortColumn(column: string): string {
  return Object.hasOwn(SHELL_SORT_COLUMNS, column)
    ? SHELL_SORT_COLUMNS[column]
    : column;
}

export function artifactListPersistenceKey(
  storageKey: string | null
): string | null {
  return storageKey ? `${storageKey}:prototype` : null;
}

function documentListFilters(filters: ArtifactFilters): ArtifactFilters {
  const statuses = filters.statuses.filter((key) => {
    if (genericArtifactFacetForKey([ArtifactKind.Document], key)) {
      return true;
    }
    return genericArtifactStatusOptions(ArtifactKind.Document).some((status) =>
      genericArtifactStatusMatchesKey(
        { kind: ArtifactKind.Document, status },
        key
      )
    );
  });
  if (
    filters.kinds.length === 0 &&
    statuses.length === filters.statuses.length
  ) {
    return filters;
  }
  return { ...filters, kinds: [], statuses };
}

const PRODUCTION_SORT_COLUMNS = [
  "title",
  "assignee",
  "updated",
  "status",
  "slug",
  "currentVersion",
  "tags",
  "stackRank",
] as const;

const DOCUMENTS_PRODUCTION_SORT_COLUMNS = PRODUCTION_SORT_COLUMNS.filter(
  (column) => column !== "tags"
);

export function documentListCapabilities(
  columns: readonly ArtifactListColumnExtension[],
  definitionsLoaded: boolean
) {
  if (!definitionsLoaded) {
    return { filterStateMask: documentListFilters };
  }
  return {
    allowedVisibleColumnIds: [
      ...DOCUMENTS_PROTOTYPE_COLUMNS,
      ...columns.map((column) => column.id),
    ],
    allowedExtensionFilterIds: columns
      .filter((column) => column.filterable)
      .map((column) => column.id),
    allowedSortColumnIds: [
      "name",
      "owner",
      ...DOCUMENTS_PRODUCTION_SORT_COLUMNS,
      ...columns.filter((column) => column.sortable).map((column) => column.id),
    ],
    allowedGroupColumnIds: [
      "none",
      "owner",
      "status",
      ...columns
        .filter((column) => column.groupable)
        .map((column) => column.id),
    ],
    filterStateMask: documentListFilters,
  };
}

export function artifactListSortColumns(
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  columns: readonly ArtifactListColumn[]
): string[] {
  const configured =
    kind === ArtifactKind.Issue
      ? columns
      : columns.filter((column) => column.sortable);
  const production =
    kind === ArtifactKind.Issue
      ? PRODUCTION_SORT_COLUMNS
      : DOCUMENTS_PRODUCTION_SORT_COLUMNS;
  return [...production, ...configured.map((column) => column.id)];
}

export function issueDependenciesColumn(): ArtifactListColumnExtension {
  return {
    id: ISSUE_DEPENDENCIES_COLUMN_ID,
    label: "Dependencies",
    kind: ColumnFieldKind.Number,
    width: columnWidthBounds(ISSUE_DEPENDENCIES_COLUMN_WIDTH_PX),
    sortable: false,
    filterable: false,
    groupable: false,
    renderCell: () => <GridEmptyValue title="Unavailable" />,
  };
}

/** ISS-14493 IL-22: leave room for the Dependencies label beside the header controls. */
export const ISSUE_DEPENDENCIES_COLUMN_WIDTH_PX = 128;

export function artifactPriorityColumn(): ArtifactListColumnExtension {
  return {
    id: ISSUE_PRIORITY_COLUMN_ID,
    label: "Priority",
    kind: ColumnFieldKind.Choice,
    width: columnWidthBounds(140),
    sortable: true,
    filterable: true,
    groupable: true,
    sortValue: (artifact) => priorityRank(artifactPriority(artifact)),
    filterValues: (artifact) =>
      artifactPriority(artifact) ? [artifactPriority(artifact)] : [],

    matchesFilter: (artifact, selectedValues) =>
      selectedValues.includes(
        artifactPriority(artifact) || ARTIFACT_GROUP_NO_VALUE
      ),
    groupValue: artifactPriority,
    valueLabel: displayPriority,
    renderCell: (artifact) => displayPriority(artifactPriority(artifact)),
  };
}

function artifactPriority(artifact: GenericArtifact): string {
  const value = artifact.creationValues?.priority;
  return typeof value === "string" ? value : "";
}

export function knownSortColumns(
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  columns: readonly ArtifactListColumn[],
  definitionsLoaded: boolean
): string[] | null {
  return definitionsLoaded ? artifactListSortColumns(kind, columns) : null;
}

export function documentsPriorityColumn(): ArtifactListColumnExtension {
  return { ...artifactPriorityColumn(), compare: compareDocumentPriority };
}

function compareDocumentPriority(
  left: GenericArtifact,
  right: GenericArtifact,
  direction: SortDirection
): number {
  return (
    compareNullableNumber(
      assignedPriorityRank(left),
      assignedPriorityRank(right),
      direction
    ) ||
    compareNullableNumber(
      finiteOrNull(left.createdAgoDays),
      finiteOrNull(right.createdAgoDays),
      "asc"
    ) ||
    compareListQueryText(right.id, left.id, ListQueryTextOrdering.CodeUnit)
  );
}

function assignedPriorityRank(artifact: GenericArtifact): number | null {
  const rank = priorityRank(artifactPriority(artifact));
  return rank === PRIORITY_RANK_NONE ? null : rank;
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

/**
 * ISS-14621: a metrics list stored before the per-artifact card (a remembered
 * view or a saved view) holds the retired `total-cost` key, and a stored list
 * is the set of visible cards, so without this the new card never shows for
 * that reader. The retired key widens to the total and the new card; once the
 * reader changes the cards, the stored list holds the current keys and the new
 * card can be hidden.
 */
export const ARTIFACT_LEGACY_METRIC_ALIASES: Readonly<
  Record<string, readonly string[]>
> = {
  "total-cost": [ArtifactCostCardKey.Total, ARTIFACT_COST_PER_ARTIFACT_KEY],
};
