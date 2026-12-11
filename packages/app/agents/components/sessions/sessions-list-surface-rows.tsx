"use client";

import { priorityOrdinal } from "@repo/api/src/types/search-query";
import { foldToDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { sessionStatusLabelRank } from "@repo/api/src/types/session-status-root-order";
import type {
  SessionsSeamCellRenderer,
  SessionTableRow,
} from "@repo/app/agents/lib/session-list-row";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { groupRowEntries } from "@repo/app/shared/lib/table-grouping";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { TableTextCell } from "@repo/design-system/components/ui/table-cell-primitives";
import type {
  TableFieldOption,
  TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { cn } from "@repo/design-system/lib/utils";
import { compareNullableNumber } from "@repo/lib/sort-comparators";
import { Link } from "@repo/navigation/link";
import { HistoryIcon } from "lucide-react";
import type { ReactNode } from "react";
import { isModifiedClick } from "../../../shared/lib/modified-click";
import { resolveHarnessLabel } from "../../lib/harness-labels";
import {
  compareSessionPriorityBands,
  SESSION_GROUP_UNSPECIFIED,
} from "../../lib/session-grouping";
import { sessionRowOwner } from "../../lib/session-owner";
import {
  resolveRenderedSessionColumnIds,
  selectOfferableSessionColumns,
} from "../../lib/sessions-column-visibility";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_BRANCHES_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_COMMENTS_COLUMN_ID,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
  type SessionsColumnId,
} from "../../lib/sessions-table-columns";
import { renderSessionCell as renderSharedSessionCell } from "./session-cell-renderers";
import {
  ownerId,
  ownerName,
  SESSIONS_GROUP_FIELDS,
  sessionsGroupCanonicalValue,
} from "./sessions-list-group-values";
import {
  SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX,
  SESSIONS_LEAD_SORT_FIELD,
  type SessionsListSortField,
} from "./sessions-list-view-state";
import { rememberOpenedSessionRow } from "./use-sessions-focus-restoration";

export function offerableColumnSpecs(
  seamRenderers: ReadonlyMap<string, SessionsSeamCellRenderer>
): readonly (typeof SESSIONS_COLUMN_SPECS)[number][] {
  return selectOfferableSessionColumns(SESSIONS_COLUMN_SPECS, {
    hostSuppliedColumnIds: [...seamRenderers.keys()],
  });
}

export function isSortableSpec(
  spec: (typeof SESSIONS_COLUMN_SPECS)[number]
): boolean {
  return "sortable" in spec && spec.sortable === true;
}

export const SORT_OPTIONS: readonly TableFieldOption[] = [
  { id: "name", label: LIST_LEAD_COLUMN_LABEL },
  ...SESSIONS_COLUMN_SPECS.filter(isSortableSpec).map((spec) => ({
    id: spec.id,
    label: spec.label,
  })),
];

export const GROUPABLE_COLUMN_IDS: ReadonlySet<string> = new Set(
  Object.keys(SESSIONS_GROUP_FIELDS)
);

export const FILTERABLE_COLUMN_IDS: ReadonlySet<string> = new Set([
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
]);

export const GROUP_OPTIONS: readonly TableFieldOption[] =
  SESSIONS_COLUMN_SPECS.filter((spec) => GROUPABLE_COLUMN_IDS.has(spec.id)).map(
    (spec) => ({ id: spec.id, label: spec.label })
  );

export const SESSIONS_EMPTY_BAND_LABEL = "—";

const SESSIONS_LEAD_NAME_CLASS = "truncate font-medium text-sm";

export function renderSessionCell(
  columnId: string,
  row: SessionTableRow,
  seamRenderers: ReadonlyMap<string, SessionsSeamCellRenderer>
) {
  const seam = seamRenderers.get(columnId);
  if (seam) {
    return seam(row, { uncapped: false });
  }

  const shared = renderSharedSessionCell(columnId, row);
  if (shared !== null) {
    return shared;
  }

  const value = sessionCellValue(columnId, row);
  if (value === "") {
    return <GridEmptyValue />;
  }
  return <TableTextCell value={value} />;
}

function isNumericColumn(columnId: string): boolean {
  return columnId === SESSIONS_COST_COLUMN_ID;
}

export function SessionsListLeadCell({
  className,
  getSessionHref,
  row,
  showStatusIcon = false,
}: {
  className?: string;
  getSessionHref?: (row: SessionTableRow) => string | null;
  row: SessionTableRow;
  showStatusIcon?: boolean;
}) {
  const nameClass = cn(SESSIONS_LEAD_NAME_CLASS, className);
  const href = getSessionHref?.(row) ?? null;

  const statusIcon = showStatusIcon ? (
    <ArtifactStatus
      variant={ArtifactStatusVariant.Icon}
      view={sessionStatusView(row.id, row.status)}
    />
  ) : null;

  const typeIcon = showStatusIcon ? null : (
    <HistoryIcon
      aria-hidden
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
  if (href === null) {
    return (
      <span className={nameClass}>
        <span className="flex min-w-0 items-center gap-2">
          {statusIcon}
          {typeIcon}
          <TableTextCell value={row.name} />
        </span>
      </span>
    );
  }
  const content = (
    <span className="flex min-w-0 items-center gap-2">
      {typeIcon}
      <TableTextCell value={row.name} />
    </span>
  );
  return (
    <span className="flex min-w-0 items-center gap-2">
      {statusIcon}
      <Link
        className={cn(nameClass, "group-hover:underline")}
        href={href}
        onClick={(event) => {
          if (!isModifiedClick(event)) {
            rememberOpenedSessionRow(row.id);
          }
        }}
      >
        {content}
      </Link>
    </span>
  );
}

function sessionCellValue(columnId: string, row: SessionTableRow): string {
  const value = SESSION_CELL_READERS[columnId]?.(row);
  return value ?? "";
}

const SESSION_CELL_READERS: Readonly<
  Record<string, (row: SessionTableRow) => string | null | undefined>
> = {
  [SESSIONS_AUTONOMY_COLUMN_ID]: (row) =>
    row.autonomy == null ? null : String(row.autonomy),
  branch: (row) => row.branch,
  branches: (row) => row.branch,
  cost: (row) => row.costLabel,
  duration: (row) => row.durationLabel,

  [SESSIONS_HARNESS_COLUMN_ID]: (row) => resolveHarnessLabel(row.harness),
  lastActivity: (row) => row.lastActivityLabel,
  merge: (row) => row.mergeStatusLabel,
  model: (row) => row.model,

  owner: (row) => ownerName(row),
  pr: (row) => row.pullRequestSummaryLabel,

  [SESSIONS_PRIORITY_COLUMN_ID]: (row) =>
    row.priority === undefined
      ? SESSION_GROUP_UNSPECIFIED
      : priorityLabel(row.priority),
  repo: (row) => row.repo,
  started: (row) => row.startedLabel,

  [SESSIONS_STATUS_COLUMN_ID]: (row) =>
    SESSION_STATUS_LABELS[foldToDisplayedSessionStatus(row.status)],

  updated: (row) => row.updatedLabel ?? null,
};

const SESSION_NUMERIC_SORT_READERS: Readonly<
  Record<string, (row: SessionTableRow) => number | null>
> = {
  [SESSIONS_AUTONOMY_COLUMN_ID]: (row) => row.autonomy ?? null,
  [SESSIONS_COST_COLUMN_ID]: (row) => row.costValue ?? null,
  duration: (row) => row.durationMs ?? null,
  lastActivity: (row) => row.lastActivityAtMs ?? null,

  [SESSIONS_STATUS_COLUMN_ID]: (row) => sessionStatusLabelRank(row.status),

  [SESSIONS_PRIORITY_COLUMN_ID]: (row) => {
    const ordinal =
      row.priority == null ? undefined : priorityOrdinal(row.priority);
    return ordinal === undefined ? null : -ordinal;
  },
  started: (row) => row.startedAtMs ?? null,
  [SESSIONS_UPDATED_COLUMN_ID]: (row) => row.updatedAtMs ?? null,
};

const SessionSortRule = {
  Numeric: "numeric",

  Text: "text",

  Unsortable: "unsortable",
} as const;
type SessionSortRule = (typeof SessionSortRule)[keyof typeof SessionSortRule];

const SESSION_SORT_RULE_BY_COLUMN_ID: Readonly<
  Record<SessionsColumnId, SessionSortRule>
> = {
  [SESSIONS_COMMENTS_COLUMN_ID]: SessionSortRule.Unsortable,
  [SESSIONS_STATUS_COLUMN_ID]: SessionSortRule.Numeric,
  [SESSIONS_PRIORITY_COLUMN_ID]: SessionSortRule.Numeric,

  [SESSIONS_TAGS_COLUMN_ID]: SessionSortRule.Unsortable,
  owner: SessionSortRule.Text,
  [SESSIONS_AUTONOMY_COLUMN_ID]: SessionSortRule.Numeric,
  [SESSIONS_PROJECTS_COLUMN_ID]: SessionSortRule.Unsortable,
  repo: SessionSortRule.Text,
  [SESSIONS_BRANCHES_COLUMN_ID]: SessionSortRule.Unsortable,
  [SESSIONS_ISSUES_COLUMN_ID]: SessionSortRule.Unsortable,
  [SESSIONS_HARNESS_COLUMN_ID]: SessionSortRule.Text,
  model: SessionSortRule.Text,
  duration: SessionSortRule.Numeric,
  [SESSIONS_COST_COLUMN_ID]: SessionSortRule.Numeric,
  started: SessionSortRule.Numeric,
  [SESSIONS_UPDATED_COLUMN_ID]: SessionSortRule.Numeric,
  lastActivity: SessionSortRule.Numeric,
  pr: SessionSortRule.Unsortable,
  merge: SessionSortRule.Unsortable,
};

export const SESSIONS_SORTABLE_IDS_WITHOUT_SORT_RULE: readonly string[] =
  SESSIONS_COLUMN_SPECS.filter(isSortableSpec)
    .map((spec) => spec.id)
    .filter((id) => !sortRuleIsBacked(id));

export function collectStatuses(rows: readonly SessionTableRow[]) {
  const labelById = new Map<string, string>();
  for (const row of rows) {
    if (!labelById.has(row.status)) {
      labelById.set(
        row.status,
        sessionCellValue(SESSIONS_STATUS_COLUMN_ID, row)
      );
    }
  }
  return [...labelById.entries()]
    .sort(([, left], [, right]) => left.localeCompare(right))
    .map(([id, label]) => ({ id, label }));
}

export function collectOwners(rows: readonly SessionTableRow[]) {
  const labelById = new Map<string, string>();
  for (const row of rows) {
    const id = ownerId(row);
    if (!labelById.has(id)) {
      labelById.set(id, ownerName(row));
    }
  }
  return [...labelById.entries()]
    .sort(([, left], [, right]) => left.localeCompare(right))
    .map(([id, label]) => ({ id, label }));
}

export function sortRows(
  rows: readonly SessionTableRow[],
  sortBy: SessionsListSortField | null,
  direction: SortDirection
): SessionTableRow[] {
  if (sortBy === null) {
    return [...rows];
  }
  const sign = direction === "asc" ? 1 : -1;
  const numericReader = SESSION_NUMERIC_SORT_READERS[sortBy];
  if (numericReader) {
    return [...rows].sort((a, b) =>
      compareNullableNumber(numericReader(a), numericReader(b), direction)
    );
  }
  return [...rows].sort((a, b) => {
    const left =
      sortBy === SESSIONS_LEAD_SORT_FIELD
        ? a.name
        : sessionCellValue(sortBy, a);
    const right =
      sortBy === SESSIONS_LEAD_SORT_FIELD
        ? b.name
        : sessionCellValue(sortBy, b);
    return left.localeCompare(right) * sign;
  });
}

const SESSIONS_LIST_SORT_FIELDS: readonly SessionsListSortField[] = [
  SESSIONS_LEAD_SORT_FIELD,
  ...SESSIONS_COLUMN_SPECS.map((spec) => spec.id),
];

const SESSIONS_LIST_SORT_FIELD_BY_ID: Readonly<
  Record<string, SessionsListSortField>
> = Object.fromEntries(
  SESSIONS_LIST_SORT_FIELDS.map((id): [string, SessionsListSortField] => [
    id,
    id,
  ])
);

export function toSessionsListSortField(
  fieldId: string
): SessionsListSortField | null {
  if (fieldId.startsWith(SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX)) {
    return fieldId as SessionsListSortField;
  }
  return SESSIONS_LIST_SORT_FIELD_BY_ID[fieldId] ?? null;
}

export type SessionsGroupContribution = { key: string; value?: string };

export type SessionsGroupValueResolver = (
  field: string,
  row: SessionTableRow
) => SessionsGroupContribution | undefined;

export function buildGroups(
  rows: readonly SessionTableRow[],
  grouping: TableGroupingState,
  resolveGroupValue?: SessionsGroupValueResolver
): GridTableV2Group<SessionTableRow>[] {
  const primaryField = grouping.primary.fieldId;
  if (primaryField === null) {
    return [];
  }
  const secondaryField = grouping.secondary.fieldId;
  return partition(
    rows,
    primaryField,
    grouping.primary.order,
    resolveGroupValue
  ).map((band) => ({
    ...band,
    subgroups:
      secondaryField === null
        ? undefined
        : partition(
            band.items,
            secondaryField,
            grouping.secondary.order,
            resolveGroupValue
          ),
  }));
}

type SessionBand = {
  key: string;

  label: string;
  items: SessionTableRow[];
  value?: string;
  droppable: boolean;
};

type BandAccumulator = {
  label: string;
  items: SessionTableRow[];
  value?: string;

  poisoned: boolean;
};

function partition(
  rows: readonly SessionTableRow[],
  field: string,
  order: TableGroupOrder,
  resolveGroupValue?: SessionsGroupValueResolver
): SessionBand[] {
  const contributionOf = (row: SessionTableRow) => {
    const contribution = resolveGroupValue?.(field, row);
    const band = contribution
      ? { key: contribution.key, label: contribution.key }
      : groupBand(field, row);
    return {
      ...band,
      value: contribution
        ? contribution.value
        : sessionsGroupCanonicalValue(field, row),
    };
  };
  const ordered = groupRowEntries(
    rows,
    contributionOf,
    ({ label, value }, row): BandAccumulator => {
      return { items: [row], label, poisoned: value === undefined, value };
    },
    {
      order,
      appendContribution: (bucket, { value }) => {
        if (value === undefined || value !== bucket.value) {
          bucket.poisoned = true;
        }
      },

      compare:
        field === SESSIONS_PRIORITY_COLUMN_ID
          ? ([, left], [, right]) =>
              compareSessionPriorityBands(left.items[0], right.items[0])
          : ([leftKey, left], [rightKey, right]) =>
              left.label.localeCompare(right.label) ||
              leftKey.localeCompare(rightKey),
    }
  );
  return ordered.map(([key, bucket]) => ({
    droppable: !bucket.poisoned,
    items: bucket.items,
    key,
    label: bucket.label,
    value: bucket.poisoned ? undefined : bucket.value,
  }));
}

function groupBand(
  field: string,
  row: SessionTableRow
): { key: string; label: string } {
  if (field === SESSIONS_OWNER_COLUMN_ID) {
    const label = ownerName(row);
    return { key: sessionRowOwner(row)?.id ?? label, label };
  }
  const label = sessionCellValue(field, row) || SESSIONS_EMPTY_BAND_LABEL;
  return { key: label, label };
}

export function defaultVisibleColumnIds(
  seamRenderers: ReadonlyMap<string, SessionsSeamCellRenderer>
): Set<string> {
  return new Set(
    resolveRenderedSessionColumnIds({
      hostSuppliedColumnIds: [...seamRenderers.keys()],
    })
  );
}

export function renderSessionGridCell(
  columnId: string,
  row: SessionTableRow,
  seamRenderers: ReadonlyMap<string, SessionsSeamCellRenderer>
): ReactNode {
  const cell = renderSessionCell(columnId, row, seamRenderers);
  if (!isNumericColumn(columnId)) {
    return cell;
  }
  return <span className="flex w-full justify-end">{cell}</span>;
}

function sortRuleIsBacked(id: SessionsColumnId): boolean {
  const rule = SESSION_SORT_RULE_BY_COLUMN_ID[id];
  if (rule === SessionSortRule.Numeric) {
    return SESSION_NUMERIC_SORT_READERS[id] !== undefined;
  }
  if (rule === SessionSortRule.Text) {
    return SESSION_CELL_READERS[id] !== undefined;
  }
  return false;
}
