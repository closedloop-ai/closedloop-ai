import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  BranchListFilterFacet,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { artifactStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { groupRowEntries } from "@repo/app/shared/lib/table-grouping";
import type {
  TableGroupingState,
  TableGroupOrder,
  TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import type { ColumnViewModel } from "../../shared/lib/column-view-model";
import { PRIORITY_COLUMN_LABEL } from "../../shared/lib/priority-constants";
import {
  branchPriorityBand,
  compareBranchPriorityBands,
} from "./branch-priority-band";
import { repositoryDisplayLabels } from "./branch-repository-display-labels";
import {
  BRANCH_STATUS_CONFIG,
  type BranchRow,
  branchStatusEvidence,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
} from "./branch-row";
import {
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
} from "./branch-sort-group";

const BRANCH_OWNER_COLUMN_LABEL = "Owner";
const BRANCH_STATUS_COLUMN_LABEL = "Status";

export const BRANCH_NAME_COLUMN_ID = "name";

export const BRANCH_SESSIONS_COLUMN_ID = "sessions";

export const BRANCH_PRIORITY_COLUMN_ID = "priority";

export const BRANCH_TAGS_COLUMN_ID = "tags";

export const BRANCH_PROJECT_COLUMN_ID = "project";

export const BRANCH_COMMENTS_COLUMN_ID = "comments";

export const BRANCH_COLUMN_VIEW_MODEL = [
  {
    id: BRANCH_NAME_COLUMN_ID,
    label: LIST_LEAD_COLUMN_LABEL,
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Name,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: "owner",
    label: BRANCH_OWNER_COLUMN_LABEL,
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Owner,
    isGroupable: true,
    groupLabel: BRANCH_OWNER_COLUMN_LABEL,
  },
  {
    id: "collaborators",
    label: "Collaborators",
    isSortable: false,
    isFilterable: false,
    filterFacetId: null,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: BRANCH_SESSIONS_COLUMN_ID,
    label: "Linked sessions",
    isSortable: true,
    isFilterable: false,
    filterFacetId: null,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: "changes",
    label: "Changes",
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Changes,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: "status",
    label: BRANCH_STATUS_COLUMN_LABEL,
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Status,
    isGroupable: true,
    groupLabel: BRANCH_STATUS_COLUMN_LABEL,
  },
  {
    id: "pr",
    label: "Pull request",
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.PullRequest,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: "lastActivity",
    label: "Last active",
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.LastActive,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: "repo",
    label: "Repository",
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Repository,
    isGroupable: true,
    groupLabel: "Repository",
  },
  {
    id: BRANCH_TAGS_COLUMN_ID,
    label: "Tags",
    isSortable: false,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Tags,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: BRANCH_PRIORITY_COLUMN_ID,
    label: PRIORITY_COLUMN_LABEL,
    isSortable: true,
    isFilterable: true,
    filterFacetId: BranchListFilterFacet.Priority,
    isGroupable: true,
    groupLabel: PRIORITY_COLUMN_LABEL,
  },
  {
    id: BRANCH_PROJECT_COLUMN_ID,
    label: ARTIFACT_PROJECT_FIELD_LABEL,
    isSortable: false,
    isFilterable: false,
    filterFacetId: null,
    isGroupable: false,
    groupLabel: null,
  },
  {
    id: BRANCH_COMMENTS_COLUMN_ID,
    label: "Comments",
    isSortable: false,
    isFilterable: false,
    filterFacetId: null,
    isGroupable: false,
    groupLabel: null,
  },
] as const satisfies readonly ColumnViewModel[];

type BranchColumnViewModelEntry = (typeof BRANCH_COLUMN_VIEW_MODEL)[number];

export type BranchColumnViewModelId = BranchColumnViewModelEntry["id"];

export type BranchSortableColumnId = Extract<
  BranchColumnViewModelEntry,
  { isSortable: true }
>["id"];

export type BranchGroupableColumnId = Extract<
  BranchColumnViewModelEntry,
  { isGroupable: true }
>["id"];

export const BRANCH_COLUMN_SORT_KEYS = {
  [BRANCH_NAME_COLUMN_ID]: BranchListSortKey.Name,
  owner: BranchListSortKey.Owner,
  sessions: BranchListSortKey.Sessions,
  changes: BranchListSortKey.Changes,
  status: BranchListSortKey.Status,
  pr: BranchListSortKey.PullRequest,
  lastActivity: BranchListSortKey.LastActivity,
  repo: BranchListSortKey.Repo,
  priority: BranchListSortKey.Priority,
} as const satisfies Record<BranchSortableColumnId, BranchListSortKey>;

export const BRANCH_SORT_KEY_COLUMN_IDS = {
  [BranchListSortKey.Name]: BRANCH_NAME_COLUMN_ID,
  [BranchListSortKey.Owner]: "owner",
  [BranchListSortKey.Sessions]: BRANCH_SESSIONS_COLUMN_ID,
  [BranchListSortKey.Changes]: "changes",
  [BranchListSortKey.Status]: "status",
  [BranchListSortKey.PullRequest]: "pr",
  [BranchListSortKey.LastActivity]: "lastActivity",
  [BranchListSortKey.Repo]: "repo",
  [BranchListSortKey.Priority]: "priority",
} as const satisfies Record<BranchListSortKey, BranchSortableColumnId>;

export type BranchGroupBand = { key: string; label: string };

type BranchGroupDimension = (
  rows: readonly BranchRow[]
) => (row: BranchRow) => BranchGroupBand;

export const BRANCH_GROUP_FIELDS = {
  owner: () => ownerBand,
  repo: (rows: readonly BranchRow[]) => {
    const labels = repositoryDisplayLabels(rows);
    return (row: BranchRow) => repositoryBand(row, labels);
  },
  status: () => statusBand,
  priority: () => branchPriorityBand,
} as const satisfies Record<BranchGroupableColumnId, BranchGroupDimension>;

const UNIVERSAL_BRANCH_GROUP_FIELDS = {
  ...BRANCH_GROUP_FIELDS,
  status: () => universalStatusBand,
} as const satisfies Record<BranchGroupableColumnId, BranchGroupDimension>;

export function groupBranchRows(
  rows: readonly BranchRow[],
  grouping: TableGroupingState,
  labelRows: readonly BranchRow[]
): GridTableV2Group<BranchRow>[] {
  return groupBranchRowsWithFields(
    rows,
    grouping,
    labelRows,
    BRANCH_GROUP_FIELDS
  );
}

export function groupUniversalBranchRows(
  rows: readonly BranchRow[],
  grouping: TableGroupingState,
  labelRows: readonly BranchRow[]
): GridTableV2Group<BranchRow>[] {
  return groupBranchRowsWithFields(
    rows,
    grouping,
    labelRows,
    UNIVERSAL_BRANCH_GROUP_FIELDS
  );
}

function groupBranchRowsWithFields(
  rows: readonly BranchRow[],
  grouping: TableGroupingState,
  labelRows: readonly BranchRow[],
  fields: Readonly<Record<BranchGroupableColumnId, BranchGroupDimension>>
): GridTableV2Group<BranchRow>[] {
  const primary = resolveBranchGroupDimension(
    grouping.primary.fieldId,
    labelRows,
    fields
  );
  if (!primary) {
    return [];
  }
  const secondary = resolveBranchGroupDimension(
    grouping.secondary.fieldId,
    labelRows,
    fields
  );
  return partitionBranchRows(
    rows,
    primary,
    grouping.primary.order,
    BAND_ROW_COMPARATORS[grouping.primary.fieldId ?? ""]
  ).map((band) => ({
    ...band,
    subgroups: secondary
      ? partitionBranchRows(
          band.items,
          secondary,
          grouping.secondary.order,
          BAND_ROW_COMPARATORS[grouping.secondary.fieldId ?? ""]
        )
      : undefined,
  }));
}

export function branchSortRules(
  sortKey: string,
  sortDir: "asc" | "desc"
): readonly TableSortRule[] {
  if (
    sortKey === DEFAULT_BRANCH_SORT_KEY &&
    sortDir === DEFAULT_BRANCH_SORT_DIR
  ) {
    return [];
  }
  const fieldId = resolveBranchSortColumnId(sortKey);
  return fieldId ? [{ direction: sortDir, fieldId }] : [];
}

export function branchColumnLabel(columnId: BranchColumnViewModelId): string {
  return COLUMN_LABELS_BY_ID[columnId];
}

export function branchSortKeyForColumn(
  columnId: string
): BranchListSortKey | null {
  return SORT_KEYS_BY_COLUMN_ID[columnId as BranchSortableColumnId] ?? null;
}

export function resolveBranchSortColumnId(
  sortKey: string
): BranchSortableColumnId | null {
  return COLUMN_IDS_BY_SORT_KEY[sortKey as BranchListSortKey] ?? null;
}

const UNATTRIBUTED_BAND_LABEL = "Unattributed";
const UNAVAILABLE_REPOSITORY_BAND_LABEL = "Unavailable";
const UNKNOWN_STATUS_BAND_LABEL = "Unknown";
const UNATTRIBUTED_BAND_KEY = RENDER_UNATTRIBUTED;
const UNAVAILABLE_REPOSITORY_BAND_KEY = "";

function ownerBand(row: BranchRow): BranchGroupBand {
  if (row.owner === RENDER_UNATTRIBUTED || row.owner === "") {
    return { key: UNATTRIBUTED_BAND_KEY, label: UNATTRIBUTED_BAND_LABEL };
  }
  return { key: row.ownerKey ?? row.owner, label: row.owner };
}

function repositoryBand(
  row: BranchRow,
  labels: ReadonlyMap<string, string>
): BranchGroupBand {
  return branchRepositoryBandForKey(row.repo, labels);
}

function statusBand(row: BranchRow): BranchGroupBand {
  const label = BRANCH_STATUS_CONFIG[row.status]?.label;
  return label
    ? { key: row.status, label }
    : { key: row.status, label: UNKNOWN_STATUS_BAND_LABEL };
}

function universalStatusBand(row: BranchRow): BranchGroupBand {
  return branchStatusBandForKey(branchStatusEvidence(row));
}

const COLUMN_LABELS_BY_ID: Record<BranchColumnViewModelId, string> =
  Object.fromEntries(
    BRANCH_COLUMN_VIEW_MODEL.map((column) => [column.id, column.label])
  ) as Record<BranchColumnViewModelId, string>;

const SORT_KEYS_BY_COLUMN_ID: Record<string, BranchListSortKey | undefined> =
  Object.assign(Object.create(null), BRANCH_COLUMN_SORT_KEYS);
const COLUMN_IDS_BY_SORT_KEY: Record<
  string,
  BranchSortableColumnId | undefined
> = Object.assign(Object.create(null), BRANCH_SORT_KEY_COLUMN_IDS);

type BranchBandRowComparator = (
  left: BranchRow | undefined,
  right: BranchRow | undefined
) => number;
const BAND_ROW_COMPARATORS: Record<
  string,
  BranchBandRowComparator | undefined
> = Object.assign(Object.create(null), {
  priority: compareBranchPriorityBands,
} satisfies Partial<Record<BranchGroupableColumnId, BranchBandRowComparator>>);

function resolveBranchGroupDimension(
  fieldId: string | null,
  rows: readonly BranchRow[],
  fields: Readonly<
    Record<BranchGroupableColumnId, BranchGroupDimension>
  > = BRANCH_GROUP_FIELDS
): ((row: BranchRow) => BranchGroupBand) | null {
  if (fieldId === null) {
    return null;
  }
  if (!Object.hasOwn(fields, fieldId)) {
    return null;
  }
  const dimension = fields[fieldId as BranchGroupableColumnId];
  return dimension(rows);
}

function partitionBranchRows(
  rows: readonly BranchRow[],
  bandOf: (row: BranchRow) => BranchGroupBand,
  order: TableGroupOrder,
  compareRows?: BranchBandRowComparator
): GridTableV2Group<BranchRow>[] {
  return groupRowEntries(
    rows,
    bandOf,
    ({ key, label }, row): GridTableV2Group<BranchRow> => ({
      items: [row],
      key,
      label,
    }),
    {
      order,
      compare: compareRows
        ? ([, left], [, right]) =>
            compareRows(left.items[0], right.items[0]) ||
            left.key.localeCompare(right.key)
        : ([, left], [, right]) => left.label.localeCompare(right.label),
      reverseDescending: true,
    }
  ).map(([, band]) => band);
}

export function withoutBranchPriorityColumn<T extends { id: string }>(
  columns: readonly T[]
): readonly T[] {
  return columns.filter((column) => column.id !== BRANCH_PRIORITY_COLUMN_ID);
}

export function withoutBranchTagsColumn<T extends { id: string }>(
  columns: readonly T[]
): readonly T[] {
  return columns.filter((column) => column.id !== BRANCH_TAGS_COLUMN_ID);
}

export function withoutBranchProjectColumn<T extends { id: string }>(
  columns: readonly T[]
): readonly T[] {
  return columns.filter((column) => column.id !== BRANCH_PROJECT_COLUMN_ID);
}

export function branchOwnerBandForKey(
  ownerKey: string,
  ownerLabel: string | undefined
): BranchGroupBand {
  if (ownerKey === UNATTRIBUTED_BAND_KEY || ownerKey === "") {
    return { key: UNATTRIBUTED_BAND_KEY, label: UNATTRIBUTED_BAND_LABEL };
  }
  return { key: ownerKey, label: ownerLabel ?? ownerKey };
}

export function branchRepositoryBandForKey(
  repository: string | null,
  labels: ReadonlyMap<string, string>
): BranchGroupBand {
  if (!repository || repository === RENDER_MISSING) {
    return {
      key: UNAVAILABLE_REPOSITORY_BAND_KEY,
      label: UNAVAILABLE_REPOSITORY_BAND_LABEL,
    };
  }
  return { key: repository, label: labels.get(repository) ?? repository };
}

export function branchStatusBandForKey(
  rawStatus: string | null
): BranchGroupBand {
  const facet = artifactStatusFacet(ArtifactStatusVocabulary.Branch, rawStatus);
  return {
    key: facet.normalized.detail ?? facet.normalized.root,
    label: artifactStatusLabel(facet),
  };
}

export const BRANCH_COMMENTS_NOUN: CountNoun = {
  one: "comment",
  other: "comments",
};
