import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import {
  DocumentStatus,
  DocumentType,
  type FindDocumentsOptions,
  IssueStatus,
  normalizeDocumentType,
  type ArtifactStatus as RawArtifactStatus,
} from "@repo/api/src/types/document";
import { documentCostScopeSchema } from "@repo/api/src/types/document-costs";
import {
  type DocumentSummaryParams,
  documentMetricScopeIdsSchema,
} from "@repo/api/src/types/document-metric-scope";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { genericArtifactIsCompleted } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-completion";
import {
  genericArtifactStatusFromRaw,
  genericArtifactStatusMatchesAny,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { updatedPresetMinutes } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import {
  ArtifactKind,
  ArtifactStatus,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { artifactExtensionFilterScope } from "./artifact-summary-extension-scope";

export const MineIdentity = {
  Creator: "creator",
  Owner: "owner",
} as const;
export type MineIdentity = (typeof MineIdentity)[keyof typeof MineIdentity];

export function artifactSummaryScope(
  controller: Pick<
    ArtifactListShellController,
    | "filters"
    | "dateDimension"
    | "customFieldFilters"
    | "extensionFilters"
    | "extensionColumns"
  >,
  currentUserId: string,
  searchParams: FindDocumentsOptions,
  artifactKind:
    | typeof ArtifactKind.Document
    | typeof ArtifactKind.Issue = ArtifactKind.Document,
  customFields: readonly CustomFieldWithOptions[] = [],
  mineIdentity: MineIdentity = artifactKind === ArtifactKind.Issue
    ? MineIdentity.Owner
    : MineIdentity.Creator
): ArtifactSummaryScope {
  const params: DocumentSummaryParams = { ...searchParams };
  const filters = controller.filters;
  const days = artifactRecencyDays(controller);
  if (days !== undefined) {
    params.recencyDays = days;
  }
  if (filters.mineOnly && currentUserId) {
    if (mineIdentity === MineIdentity.Owner) {
      params.assigneeId = currentUserId;
    } else {
      params.createdById = currentUserId;
    }
  }
  Object.assign(params, ownerScope(filters.owners));
  if (filters.tags.length > 0) {
    params.tagIds = [...new Set(filters.tags)].sort();
  }
  if (filters.favoritesOnly) {
    params.favoritesOnly = true;
  }
  if (filters.statuses.length > 0 || filters.hideCompleted) {
    params.status = statusScope(
      filters.statuses,
      artifactKind,
      populationHasIssues(searchParams.types),
      filters.hideCompleted === true
    );
  }
  const extension = artifactExtensionFilterScope(
    controller.extensionFilters,
    controller.extensionColumns,
    customFields
  );
  if (extension.customFieldFilters.length > 0) {
    params.customFieldFilters = extension.customFieldFilters;
  }
  if (extension.listQueryFilters.length > 0) {
    params.listQuery = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: extension.listQueryFilters,
    };
  }
  const canSummarize =
    (filters.kinds.length === 0 || filters.kinds.includes(artifactKind)) &&
    !(filters.mineOnly && !currentUserId) &&
    (params.status === undefined || params.status.length > 0) &&
    (params.types === undefined || params.types.length > 0) &&
    isScopeIdSet(params.assigneeIds) &&
    isScopeIdSet(params.tagIds) &&
    extension.expressible &&
    Object.values(controller.customFieldFilters).every(
      (filter) =>
        !filter.selectedValues?.length &&
        filter.min === undefined &&
        filter.max === undefined
    );
  return { params, canSummarize };
}

export function artifactRecencyDays(
  controller: Pick<ArtifactListShellController, "filters" | "dateDimension">
): number | undefined {
  const range = controller.dateDimension.present
    ? controller.dateDimension.range
    : "all";
  const rangeDays = range === "all" ? undefined : Number(range.slice(0, -1));
  const minutes = updatedPresetMinutes(controller.filters.updatedPreset);
  const presetDays = minutes === null ? undefined : minutes / (24 * 60);
  if (rangeDays !== undefined && presetDays !== undefined) {
    return Math.min(rangeDays, presetDays);
  }
  return rangeDays ?? presetDays;
}

export function artifactCostScope(scope: ArtifactSummaryScope) {
  if (!scope.canSummarize || scope.params.artifactIds !== undefined) {
    return undefined;
  }
  return documentCostScopeSchema.parse({
    projectId: scope.params.projectId,
    types: scope.params.types,
    search: scope.params.search,
    assigneeId: scope.params.assigneeId,
    createdById: scope.params.createdById,
    status: scope.params.status,
    recencyDays: scope.params.recencyDays,
    assigneeIds: scope.params.assigneeIds,
    includeUnassigned: scope.params.includeUnassigned,
    tagIds: scope.params.tagIds,
    favoritesOnly: scope.params.favoritesOnly,
    customFieldFilters: scope.params.customFieldFilters,
    listQuery: scope.params.listQuery,
  });
}

function ownerScope(
  owners: readonly string[]
): Pick<
  DocumentSummaryParams,
  "assigneeId" | "assigneeIds" | "includeUnassigned"
> {
  const ids = [
    ...new Set(
      owners.filter(
        (owner) =>
          owner !== UNASSIGNED_ASSIGNEE_LABEL &&
          owner !== ARTIFACT_GROUP_NO_VALUE
      )
    ),
  ].sort();
  const includeUnassigned =
    owners.includes(UNASSIGNED_ASSIGNEE_LABEL) ||
    owners.includes(ARTIFACT_GROUP_NO_VALUE);
  if (!includeUnassigned && ids.length === 1) {
    return { assigneeId: ids[0] };
  }
  return {
    ...(ids.length > 0 ? { assigneeIds: ids } : {}),
    ...(includeUnassigned ? { includeUnassigned: true } : {}),
  };
}

function isScopeIdSet(ids: readonly string[] | undefined): boolean {
  return (
    ids === undefined || documentMetricScopeIdsSchema.safeParse(ids).success
  );
}

export type ArtifactSummaryScope = {
  params: DocumentSummaryParams;
  canSummarize: boolean;
};

function statusScope(
  selected: readonly string[],
  artifactKind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  withIssues: boolean,
  hideCompleted: boolean
): RawArtifactStatus[] {
  const documentMatches =
    artifactKind === ArtifactKind.Issue
      ? []
      : statusesMatching(
          ArtifactKind.Document,
          Object.values(DocumentStatus),
          selected,
          hideCompleted
        );
  const issueMatches =
    artifactKind === ArtifactKind.Issue || withIssues
      ? statusesMatching(
          ArtifactKind.Issue,
          Object.values(IssueStatus),
          selected,
          hideCompleted
        )
      : [];
  return [...new Set<RawArtifactStatus>([...documentMatches, ...issueMatches])];
}

function statusesMatching<T extends RawArtifactStatus>(
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  statuses: readonly T[],
  selected: readonly string[],
  hideCompleted: boolean
): T[] {
  return statuses.filter((status) => {
    const source = {
      kind,
      status:
        genericArtifactStatusFromRaw(kind, status) ?? ArtifactStatus.Draft,
      statusRaw: status,
    };
    return (
      genericArtifactStatusMatchesAny(source, selected) &&
      !(hideCompleted && genericArtifactIsCompleted(source))
    );
  });
}

function populationHasIssues(types: FindDocumentsOptions["types"]): boolean {
  return (
    types?.some(
      (type) => normalizeDocumentType(type) === DocumentType.Feature
    ) ?? false
  );
}
