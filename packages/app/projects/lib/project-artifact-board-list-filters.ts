"use client";

import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { BranchStatus } from "@repo/api/src/types/branch";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import {
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER,
  type ProjectArtifactBoardCustomFieldRange,
  type ProjectArtifactBoardCustomFieldValues,
  type ProjectArtifactBoardFilters,
  ProjectArtifactBoardKind,
  type ProjectArtifactBoardKindStatus,
  ProjectArtifactBoardStatusMatch,
} from "@repo/api/src/types/project-artifact-board-page";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { documentCustomFieldIdFromColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  GenericArtifactKind,
  GenericArtifactStatus,
  genericArtifactStatusFromRaw,
  genericArtifactStatusMatchesAny,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import {
  type ArtifactDateDimension,
  withinArtifactDateDimension,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  type ArtifactFilters,
  type ArtifactListColumnExtension,
  type CustomFieldFilter,
  RELATED_SESSIONS_COLUMN_ID,
  updatedPresetMinutes,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";

import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { useRef } from "react";

export function projectArtifactRangeColumnIds(
  columns: readonly ArtifactListColumnExtension[]
): ReadonlySet<string> {
  return new Set(
    columns
      .filter((column) => column.filterRange !== undefined)
      .map((column) => column.id)
  );
}

export type ProjectBoardListToolbar = {
  customFieldRangeColumnIds: ReadonlySet<string>;
  dateDimension: ArtifactDateDimension;
  extensionFilters: Readonly<Record<string, CustomFieldFilter>>;
  filters: ArtifactFilters;
};

export const PROJECT_LIST_PRIORITY_COLUMN_ID = "priority";

export const PROJECT_LIST_PARENT_COLUMN_ID = "parent";

export function projectBoardListFilters(
  toolbar: ProjectBoardListToolbar,
  now: Date
): ProjectArtifactBoardFilters | undefined {
  const { filters } = toolbar;
  const dateWindow = updatedWindow(toolbar, now);
  const priorities = selectedPriorities(toolbar.extensionFilters);
  const kinds = filters.kinds.flatMap((kind) => {
    const boardKind = BOARD_KIND_BY_GENERIC_KIND[kind];
    return boardKind ? [boardKind] : [];
  });
  let kindStatuses: ProjectArtifactBoardKindStatus[] | undefined;
  if (filters.kinds.length > 0 && kinds.length === 0) {
    kindStatuses = [];
  } else if (filters.statuses.length > 0) {
    kindStatuses = boardKindStatuses(filters.statuses);
  }
  const board: ProjectArtifactBoardFilters = {
    ...(filters.owners.length > 0
      ? {
          assigneeIds: filters.owners.map((owner) =>
            owner === UNASSIGNED_ASSIGNEE_LABEL
              ? PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER
              : owner
          ),
        }
      : {}),
    ...(dateWindow ? { dateWindow } : {}),
    ...(filters.favoritesOnly ? { favoritesOnly: true } : {}),
    ...(filters.hideCompleted ? { hideCompletedItems: true } : {}),
    ...(priorities.length > 0 ? { anyKindPriorities: priorities } : {}),
    ...(filters.tags.length > 0 ? { anyKindTagIds: filters.tags } : {}),
    ...(kinds.length > 0 ? { kinds } : {}),
    ...(kindStatuses ? { kindStatuses } : {}),
    ...(filters.mineOnly ? { mineOnly: true } : {}),
    ...columnFilters(toolbar),
  };
  return Object.keys(board).length > 0 ? board : undefined;
}

export function useProjectBoardListFilters(
  toolbar: ProjectBoardListToolbar | undefined
): ProjectArtifactBoardFilters | undefined {
  const key = toolbar
    ? JSON.stringify([
        [...toolbar.customFieldRangeColumnIds].sort(),
        toolbar.filters,
        toolbar.extensionFilters,
        toolbar.dateDimension.present ? toolbar.dateDimension.range : null,
      ])
    : "";
  const resolved = useRef<{
    key: string;
    value: ProjectArtifactBoardFilters | undefined;
  } | null>(null);
  if (resolved.current?.key !== key) {
    resolved.current = {
      key,
      value: toolbar ? projectBoardListFilters(toolbar, new Date()) : undefined,
    };
  }
  return resolved.current.value;
}

export function boardKindStatuses(
  keys: readonly string[]
): ProjectArtifactBoardKindStatus[] {
  return BOARD_STATUS_VOCABULARIES.flatMap(
    ({
      boardKind,
      genericKind,
      statuses,
    }): ProjectArtifactBoardKindStatus[] => {
      const matches = (raw: string) =>
        genericArtifactStatusMatchesAny(
          {
            kind: genericKind,
            status:
              genericArtifactStatusFromRaw(genericKind, raw) ??
              GenericArtifactStatus.Todo,
            statusRaw: raw,
          },
          keys
        );
      if (matches(OFF_VOCABULARY_STATUS)) {
        return [
          {
            kind: boardKind,
            match: ProjectArtifactBoardStatusMatch.Except,
            statuses: statuses.filter((status) => !matches(status)),
          },
        ];
      }
      const kept = statuses.filter(matches);
      return kept.length > 0
        ? [
            {
              kind: boardKind,
              match: ProjectArtifactBoardStatusMatch.Only,
              statuses: kept,
            },
          ]
        : [];
    }
  );
}

function columnFilters(
  toolbar: ProjectBoardListToolbar
): Pick<
  ProjectArtifactBoardFilters,
  "customFieldRanges" | "customFieldValues" | "parentIds" | "relatedSessionIds"
> {
  const { extensionFilters } = toolbar;
  const parentIds =
    extensionFilters[PROJECT_LIST_PARENT_COLUMN_ID]?.selectedValues ?? [];
  const relatedSessionIds =
    extensionFilters[RELATED_SESSIONS_COLUMN_ID]?.selectedValues ?? [];
  const ranges: ProjectArtifactBoardCustomFieldRange[] = [];
  const values: ProjectArtifactBoardCustomFieldValues[] = [];
  for (const [columnId, filter] of Object.entries(extensionFilters)) {
    const fieldId = documentCustomFieldIdFromColumnId(columnId);
    if (!fieldId) {
      continue;
    }
    if (toolbar.customFieldRangeColumnIds.has(columnId)) {
      const range = customFieldRange(fieldId, filter);
      if (range) {
        ranges.push(range);
      }
    } else if (filter.selectedValues?.length) {
      values.push({ fieldId, labels: filter.selectedValues });
    }
  }
  return {
    ...(ranges.length > 0 ? { customFieldRanges: ranges } : {}),
    ...(values.length > 0 ? { customFieldValues: values } : {}),
    ...(parentIds.length > 0 ? { parentIds } : {}),
    ...(relatedSessionIds.length > 0 ? { relatedSessionIds } : {}),
  };
}

function customFieldRange(
  fieldId: string,
  filter: CustomFieldFilter
): ProjectArtifactBoardCustomFieldRange | null {
  if (filter.min === undefined && filter.max === undefined) {
    return null;
  }
  return {
    fieldId,
    ...(filter.min === undefined ? {} : { min: filter.min }),
    ...(filter.max === undefined ? {} : { max: filter.max }),
  };
}

function updatedWindow(toolbar: ProjectBoardListToolbar, now: Date) {
  const windows = [
    updatedPresetMinutes(toolbar.filters.updatedPreset),
    dateDimensionMinutes(toolbar.dateDimension),
  ].filter((minutes): minutes is number => minutes !== null);
  if (windows.length === 0) {
    return null;
  }
  return {
    field: ArtifactDateField.UpdatedAt,
    from: new Date(now.getTime() - Math.min(...windows) * 60_000),
    to: now,
  };
}

function dateDimensionMinutes(dimension: ArtifactDateDimension): number | null {
  if (
    !dimension.present ||
    withinArtifactDateDimension(dimension, Number.POSITIVE_INFINITY)
  ) {
    return null;
  }
  return Number(dimension.range.slice(0, -1)) * 24 * 60;
}

function selectedPriorities(
  extensionFilters: Readonly<Record<string, CustomFieldFilter>>
): PriorityFilterValue[] {
  const values =
    extensionFilters[PROJECT_LIST_PRIORITY_COLUMN_ID]?.selectedValues ?? [];
  return [
    ...Object.values(Priority).filter((priority) => values.includes(priority)),
    ...(values.includes(ARTIFACT_GROUP_NO_VALUE) ? [PRIORITY_UNSET_VALUE] : []),
  ];
}

const OFF_VOCABULARY_STATUS = "\u0000off-vocabulary";

const BOARD_KIND_BY_GENERIC_KIND: Record<
  GenericArtifactKind,
  ProjectArtifactBoardKind | null
> = {
  [GenericArtifactKind.Agent]: null,
  [GenericArtifactKind.Branch]: ProjectArtifactBoardKind.Branch,
  [GenericArtifactKind.Deployment]: ProjectArtifactBoardKind.Deployment,
  [GenericArtifactKind.Document]: ProjectArtifactBoardKind.Document,
  [GenericArtifactKind.Issue]: ProjectArtifactBoardKind.Issue,
  [GenericArtifactKind.Prototype]: null,
  [GenericArtifactKind.Session]: ProjectArtifactBoardKind.Session,
};

const BOARD_STATUS_VOCABULARIES: readonly {
  boardKind: ProjectArtifactBoardKind;
  genericKind: GenericArtifactKind;
  statuses: readonly string[];
}[] = [
  {
    boardKind: ProjectArtifactBoardKind.Issue,
    genericKind: GenericArtifactKind.Issue,
    statuses: Object.values(IssueStatus),
  },
  {
    boardKind: ProjectArtifactBoardKind.Document,
    genericKind: GenericArtifactKind.Document,
    statuses: Object.values(DocumentStatus),
  },
  {
    boardKind: ProjectArtifactBoardKind.Branch,
    genericKind: GenericArtifactKind.Branch,
    statuses: Object.values(BranchStatus),
  },
  {
    boardKind: ProjectArtifactBoardKind.Session,
    genericKind: GenericArtifactKind.Session,
    statuses: [...Object.values(SESSION_STATUS), LEGACY_WAITING_WIRE_STATUS],
  },
  {
    boardKind: ProjectArtifactBoardKind.Deployment,
    genericKind: GenericArtifactKind.Deployment,
    statuses: [],
  },
];

/** The list controller's toolbar state as the board and the cost read take it. */
export function projectBoardListToolbar(
  controller: Pick<
    ProjectBoardListToolbar,
    "dateDimension" | "extensionFilters" | "filters"
  >,
  customFieldColumns: readonly ArtifactListColumnExtension[]
): ProjectBoardListToolbar {
  return {
    customFieldRangeColumnIds:
      projectArtifactRangeColumnIds(customFieldColumns),
    dateDimension: controller.dateDimension,
    extensionFilters: controller.extensionFilters,
    filters: controller.filters,
  };
}
