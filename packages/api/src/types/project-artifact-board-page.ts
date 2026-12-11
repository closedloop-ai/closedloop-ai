import { z } from "zod";
import { ArtifactSubtype, ArtifactType } from "./artifact.ts";
import type { ArtifactDateWindow } from "./artifact-date-filter.ts";
import { Priority } from "./common.ts";
import { postgresStorableTextSchema } from "./postgres-text.ts";
import type { PriorityFilterValue } from "./priority-filter.ts";
import {
  type ProjectArtifactLanePolicy,
  projectArtifactLanePolicySchema,
} from "./project-artifact-lane-policy.ts";
import type { DetailedArtifact } from "./project-tree.ts";

export const ProjectArtifactBoardGroup = {
  Assignee: "assignee",
  None: "none",
  Priority: "priority",
  Status: "status",
} as const;
export type ProjectArtifactBoardGroup =
  (typeof ProjectArtifactBoardGroup)[keyof typeof ProjectArtifactBoardGroup];

export const ProjectArtifactBoardSort = {
  Assignee: "assignee",
  Priority: "priority",
  Slug: "slug",
  StackRank: "stackRank",
  Status: "status",
  Title: "title",
  Type: "type",
  Updated: "updated",
} as const;
export type ProjectArtifactBoardSort =
  (typeof ProjectArtifactBoardSort)[keyof typeof ProjectArtifactBoardSort];

export const ProjectArtifactBoardSortDirection = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type ProjectArtifactBoardSortDirection =
  (typeof ProjectArtifactBoardSortDirection)[keyof typeof ProjectArtifactBoardSortDirection];

export const PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE = 40;
export const PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE = 100;

export const PROJECT_ARTIFACT_BOARD_INVALID_CURSOR_MESSAGE =
  "Invalid project artifact board query";

export const ProjectArtifactBoardPageError = {
  InvalidCursor: "invalid_cursor",
  InvalidQuery: "invalid_query",
  StaleRevision: "stale_revision",
} as const;
export type ProjectArtifactBoardPageError =
  (typeof ProjectArtifactBoardPageError)[keyof typeof ProjectArtifactBoardPageError];

export type ProjectArtifactBoardCardProjection = {
  artifact: DetailedArtifact;
  descendantCount: number;
  representedDescendantCount?: number;
};

export type ProjectArtifactBoardLanePage = {
  cards: ProjectArtifactBoardCardProjection[];
  complete: boolean;
  count: number;
  id: string;
  label: string;
  representedCount?: number;
};

export type ProjectArtifactBoardPageResponse = {
  appliedGroupFieldId?: string | null;
  lanePolicy?: ProjectArtifactLanePolicy;
  lanes: ProjectArtifactBoardLanePage[];
  nextCursor?: string;
  populationRevision: string;
  projectVersion?: string;
  rootIds: string[];
};

export const projectArtifactBoardPageQueryValidator = z
  .object({
    cursor: postgresStorableTextSchema(
      z.string().min(1).max(16_384)
    ).optional(),
    groupBy: z.enum(ProjectArtifactBoardGroup),
    groupFieldId: z.uuid().optional(),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE)
      .default(PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE),
    sortBy: z.enum(ProjectArtifactBoardSort).optional(),
    sortDir: z.enum(ProjectArtifactBoardSortDirection).optional(),
  })
  .strict();

export type ProjectArtifactBoardPageQuery = z.infer<
  typeof projectArtifactBoardPageQueryValidator
> & {
  filters?: ProjectArtifactBoardFilters;
};

export const ProjectArtifactBoardFilterParam = {
  AssigneeId: "assigneeId",
  DateField: "dateField",
  DateFrom: "dateFrom",
  DateTo: "dateTo",
  FavoritesOnly: "favoritesOnly",
  HideCompletedItems: "hideCompletedItems",
  Priority: "priority",
  Search: "search",
  Status: "status",
  TagId: "tagId",
  AnyKindPriority: "anyKindPriority",
  AnyKindTagId: "anyKindTagId",
  CustomFieldRange: "customFieldRange",
  CustomFieldValue: "customFieldValue",
  ParentId: "parentId",
  RelatedSessionId: "relatedSessionId",
  Kind: "kind",
  KindStatus: "kindStatus",
  MineOnly: "mineOnly",
  SlugOrTitle: "slugOrTitle",
} as const;

export const ProjectArtifactBoardKind = {
  Branch: "Branch",
  Deployment: "Deployment",
  Document: "Document",
  Issue: "Issue",
  Session: "Session",
} as const;
export type ProjectArtifactBoardKind =
  (typeof ProjectArtifactBoardKind)[keyof typeof ProjectArtifactBoardKind];

export const ProjectArtifactBoardStatusMatch = {
  Except: "except",
  Only: "only",
} as const;
export type ProjectArtifactBoardStatusMatch =
  (typeof ProjectArtifactBoardStatusMatch)[keyof typeof ProjectArtifactBoardStatusMatch];

export type ProjectArtifactBoardCustomFieldValues = {
  fieldId: string;
  labels: readonly string[];
};

export type ProjectArtifactBoardCustomFieldRange = {
  fieldId: string;
  max?: number;
  min?: number;
};

export type ProjectArtifactBoardKindStatus = {
  kind: ProjectArtifactBoardKind;
  match: ProjectArtifactBoardStatusMatch;
  statuses: readonly string[];
};

export const PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER = "__unassigned__";

export type ProjectArtifactBoardFilters = {
  assigneeIds?: readonly string[];
  dateWindow?: ArtifactDateWindow;
  favoritesOnly?: boolean;
  hideCompletedItems?: boolean;
  priorities?: readonly PriorityFilterValue[];
  search?: string;
  statuses?: readonly string[];
  tagIds?: readonly string[];
  anyKindPriorities?: readonly PriorityFilterValue[];
  anyKindTagIds?: readonly string[];
  kinds?: readonly ProjectArtifactBoardKind[];
  kindStatuses?: readonly ProjectArtifactBoardKindStatus[];
  mineOnly?: boolean;
  customFieldValues?: readonly ProjectArtifactBoardCustomFieldValues[];
  customFieldRanges?: readonly ProjectArtifactBoardCustomFieldRange[];
  parentIds?: readonly string[];
  relatedSessionIds?: readonly string[];
  slugOrTitle?: string;
};

export function projectArtifactBoardPagePath(
  projectId: string,
  query: ProjectArtifactBoardPageQuery
) {
  const params = new URLSearchParams({
    groupBy: query.groupBy,
    pageSize: String(query.pageSize),
  });
  if (query.groupFieldId) {
    params.set("groupFieldId", query.groupFieldId);
  }
  if (query.cursor) {
    params.set("cursor", query.cursor);
  }
  if (query.sortBy && query.sortBy !== ProjectArtifactBoardSort.StackRank) {
    params.set("sortBy", query.sortBy);
    params.set(
      "sortDir",
      query.sortDir ?? ProjectArtifactBoardSortDirection.Asc
    );
  }
  appendBoardFilterParams(params, query.filters);
  return `/projects/${projectId}/artifacts/board?${params.toString()}`;
}

function appendBoardFilterParams(
  params: URLSearchParams,
  filters: ProjectArtifactBoardFilters | undefined
) {
  if (!filters) {
    return;
  }
  const repeated: [string, readonly string[] | undefined][] = [
    [ProjectArtifactBoardFilterParam.AssigneeId, filters.assigneeIds],
    [ProjectArtifactBoardFilterParam.Priority, filters.priorities],
    [ProjectArtifactBoardFilterParam.Status, filters.statuses],
    [ProjectArtifactBoardFilterParam.TagId, filters.tagIds],
  ];
  for (const [key, values] of repeated) {
    for (const value of values ?? []) {
      params.append(key, value);
    }
  }
  const search = filters.search?.trim();
  if (search) {
    params.set(ProjectArtifactBoardFilterParam.Search, search);
  }
  appendListToolbarParams(params, filters);
  appendListRelationParams(params, filters);
  if (filters.favoritesOnly) {
    params.set(ProjectArtifactBoardFilterParam.FavoritesOnly, "true");
  }
  if (filters.hideCompletedItems) {
    params.set(ProjectArtifactBoardFilterParam.HideCompletedItems, "true");
  }
  if (filters.dateWindow) {
    params.set(
      ProjectArtifactBoardFilterParam.DateField,
      filters.dateWindow.field
    );
    params.set(
      ProjectArtifactBoardFilterParam.DateFrom,
      filters.dateWindow.from.toISOString()
    );
    params.set(
      ProjectArtifactBoardFilterParam.DateTo,
      filters.dateWindow.to.toISOString()
    );
  }
}

function appendListToolbarParams(
  params: URLSearchParams,
  filters: ProjectArtifactBoardFilters
) {
  for (const priority of filters.anyKindPriorities ?? []) {
    params.append(ProjectArtifactBoardFilterParam.AnyKindPriority, priority);
  }
  for (const tagId of filters.anyKindTagIds ?? []) {
    params.append(ProjectArtifactBoardFilterParam.AnyKindTagId, tagId);
  }
  for (const kind of filters.kinds ?? []) {
    params.append(ProjectArtifactBoardFilterParam.Kind, kind);
  }
  if (filters.kindStatuses) {
    params.append(ProjectArtifactBoardFilterParam.KindStatus, "");
    for (const entry of filters.kindStatuses) {
      params.append(
        ProjectArtifactBoardFilterParam.KindStatus,
        projectArtifactBoardKindStatusParam(entry.kind, entry.match, null)
      );
      for (const status of entry.statuses) {
        params.append(
          ProjectArtifactBoardFilterParam.KindStatus,
          projectArtifactBoardKindStatusParam(entry.kind, entry.match, status)
        );
      }
    }
  }
  if (filters.mineOnly) {
    params.set(ProjectArtifactBoardFilterParam.MineOnly, "true");
  }
  const slugOrTitle = filters.slugOrTitle?.trim();
  if (slugOrTitle) {
    params.set(ProjectArtifactBoardFilterParam.SlugOrTitle, slugOrTitle);
  }
}

function appendListRelationParams(
  params: URLSearchParams,
  filters: ProjectArtifactBoardFilters
) {
  for (const parentId of filters.parentIds ?? []) {
    params.append(ProjectArtifactBoardFilterParam.ParentId, parentId);
  }
  for (const sessionId of filters.relatedSessionIds ?? []) {
    params.append(ProjectArtifactBoardFilterParam.RelatedSessionId, sessionId);
  }
  for (const field of filters.customFieldValues ?? []) {
    for (const label of field.labels) {
      params.append(
        ProjectArtifactBoardFilterParam.CustomFieldValue,
        `${field.fieldId}:${label}`
      );
    }
  }
  for (const range of filters.customFieldRanges ?? []) {
    params.append(
      ProjectArtifactBoardFilterParam.CustomFieldRange,
      `${range.fieldId}:${range.min ?? ""}:${range.max ?? ""}`
    );
  }
}

export function projectArtifactBoardKindStatusParam(
  kind: ProjectArtifactBoardKind,
  match: ProjectArtifactBoardStatusMatch,
  status: string | null
): string {
  return status === null ? `${kind}:${match}` : `${kind}:${match}:${status}`;
}

const basicUserSchema = z
  .object({
    avatarUrl: z.string().nullable(),
    email: z.email(),
    firstName: z.string().nullable(),
    id: z.uuid(),
    lastName: z.string().nullable(),
  })
  .strict();

const boardArtifactSchema = z
  .object({
    assignee: basicUserSchema.nullable(),
    assigneeId: z.uuid().nullable(),
    createdAt: z.coerce.date(),
    createdById: z.uuid().nullable(),
    currentVersion: z.number().int().min(1).optional(),
    dueDate: z.coerce.date().nullable(),
    externalUrl: z.string().nullable(),
    id: z.uuid(),
    name: z.string(),
    organizationId: z.uuid(),
    priority: z.enum(Priority).nullable(),
    projectId: z.uuid().nullable(),
    slug: z.string().nullable(),
    sortOrder: z.number().int().nullable(),
    status: z.string(),
    subtype: z.enum(ArtifactSubtype).nullable(),
    type: z.enum(ArtifactType),
    updatedAt: z.coerce.date(),
  })
  .loose();

export const projectArtifactBoardPageResponseValidator: z.ZodType<ProjectArtifactBoardPageResponse> =
  z
    .object({
      lanes: z.array(
        z
          .object({
            cards: z.array(
              z
                .object({
                  artifact: boardArtifactSchema,
                  descendantCount: z.number().int().min(0),
                  representedDescendantCount: z
                    .number()
                    .int()
                    .min(0)
                    .optional(),
                })
                .loose()
            ),
            complete: z.boolean(),
            count: z.number().int().min(0),
            id: z.string().min(1),
            label: z.string(),
            representedCount: z.number().int().min(0).optional(),
          })
          .loose()
      ),
      appliedGroupFieldId: z.uuid().nullable().optional(),
      lanePolicy: projectArtifactLanePolicySchema.optional(),
      nextCursor: z.string().min(1).optional(),
      populationRevision: z.string().length(64),
      projectVersion: z.string().min(1).optional(),
      rootIds: z.array(z.uuid()),
    })
    .loose();

/**
 * ISS-14615: the project list's filters in the board route's query encoding,
 * for a cost read that prices the population the board and the list show.
 */
export function projectArtifactBoardFilterSearch(
  filters: ProjectArtifactBoardFilters
): string {
  const params = new URLSearchParams();
  appendBoardFilterParams(params, filters);
  return params.toString();
}
