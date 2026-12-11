import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import type { BranchStatus } from "@repo/api/src/types/branch";
import type {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import {
  type DetailedArtifact,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
} from "@repo/api/src/types/project-tree";
import type { useRelatedSessionsSearch } from "../../documents/hooks/use-related-sessions";
import type { ArtifactHierarchySpec } from "../../shared/components/generic-artifact-surface/preview/components/artifact-hierarchy-view";
import { artifactOwnerFilterOptions } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import {
  type ProjectNavOrigin,
  withProjectNavOrigin,
} from "../../shared/lib/nav-project-origin";
import type { useProjectArtifactListMetadata } from "../hooks/use-project-artifact-list-metadata";
import { PROJECT_DUE_DATE_COLUMN_ID } from "./project-artifact-due-date-column";
import type { ProjectArtifactReadModel } from "./project-artifact-read-model";

export const PROJECT_COMMON_COLUMNS = [
  "owner",
  "status",
  "comments",
  PROJECT_DUE_DATE_COLUMN_ID,
  "updated",
  "tags",
] as const;

export const PROJECT_HIDDEN_COLUMN_IDS = ["currentVersion"] as const;

export const PROJECT_INTRODUCED_COLUMN_IDS = [
  PROJECT_DUE_DATE_COLUMN_ID,
] as const;

export const PROJECT_HIERARCHY = {
  layouts: ["list"],
  maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
} as const satisfies ArtifactHierarchySpec;

export type ProjectArtifactMove = {
  artifactIds: string[];
  targetProjectId?: string;
  placement: ProjectArtifactPlacementPosition | "start" | "end";
  targetArtifactId?: string;
  source: Exclude<
    ProjectArtifactPlacementSource,
    typeof ProjectArtifactPlacementSource.Undo
  >;
};

export function projectArtifactParents(
  model: ProjectArtifactReadModel,
  id: string
) {
  const parentId = model.parentByArtifactId.get(id);
  const internal = parentId ? model.artifactsById.get(parentId) : undefined;
  const values = new Map(
    (model.parentContextByArtifactId.get(id) ?? []).map((link) => [
      link.parent.id,
      link.parent,
    ])
  );
  if (internal) {
    values.set(internal.id, internal);
  }
  return [...values.values()];
}
export function projectPeopleLoading(
  metadata: ReturnType<typeof useProjectArtifactListMetadata>,
  type: ArtifactType,
  artifactId: string
) {
  let read: ReturnType<
    typeof useProjectArtifactListMetadata
  >["peopleReads"]["documents"];
  switch (type) {
    case ArtifactType.Document:
      read = metadata.peopleReads.documents;
      break;
    case ArtifactType.Branch:
      read = metadata.peopleReads.branches;
      break;
    case ArtifactType.Session:
      read = metadata.peopleReads.sessions;
      break;
    case ArtifactType.Deployment:
      read = metadata.peopleReads.deployments;
      break;
    case ArtifactType.StorybookStory:
      return false;
    default: {
      const exhaustive: never = type;
      throw new Error(`Unsupported artifact type: ${exhaustive}`);
    }
  }
  return (
    Boolean(read.isFetching ?? read.isLoading) && !read.data?.has(artifactId)
  );
}

export function projectRelatedLoading(
  metadata: ReturnType<typeof useProjectArtifactListMetadata>,
  artifactId: string
): boolean {
  const read = metadata.relatedSessions;
  return (
    Boolean(read.isFetching ?? read.isLoading) &&
    !read.data?.results[artifactId]
  );
}

export function projectArtifactHref(
  type: ArtifactType | undefined,
  route: string | null | undefined,
  orgPath: (path: string) => string,
  origin?: ProjectNavOrigin | null
): string | undefined {
  if (!route) {
    return undefined;
  }
  if (type === ArtifactType.Deployment) {
    return route;
  }
  return origin ? withProjectNavOrigin(orgPath(route), origin) : orgPath(route);
}

export function projectArtifactFilterState(input: {
  loading: boolean;
  failed: boolean;
  evidenceUnavailable: boolean;
  sessionFilterPending: boolean;
  sessionFilterFailed: boolean;
}) {
  return {
    unavailable:
      input.evidenceUnavailable ||
      input.sessionFilterPending ||
      input.sessionFilterFailed,
    summaryLoading: input.loading || input.sessionFilterPending,
    summaryFailed:
      input.failed || input.evidenceUnavailable || input.sessionFilterFailed,
  };
}

export function projectRelatedSessionFilterStatus(input: {
  selectedIds: readonly string[];
  appliedIds: readonly string[];
  isFetching: boolean;
  isError: boolean;
}) {
  const active = input.selectedIds.length > 0;
  return {
    pending:
      active &&
      (input.isFetching ||
        JSON.stringify(input.selectedIds) !== JSON.stringify(input.appliedIds)),
    failed: active && input.isError,
  };
}

export function projectArtifactSessionOptions(
  relatedResults: NonNullable<
    ReturnType<typeof useProjectArtifactListMetadata>["relatedSessions"]["data"]
  >["results"],
  candidates: NonNullable<
    ReturnType<typeof useRelatedSessionsSearch>["data"]
  >["items"]
) {
  const values = new Map<string, string>();
  for (const result of Object.values(relatedResults)) {
    for (const session of result.items) {
      values.set(
        session.sessionArtifactId,
        session.name ?? session.slug ?? session.sessionArtifactId
      );
    }
  }
  for (const session of candidates) {
    values.set(
      session.sessionArtifactId,
      session.name ?? session.slug ?? session.sessionArtifactId
    );
  }
  return [...values].map(([id, label]) => ({ id, label }));
}

export function projectArtifactMatchesCategory(
  model: ProjectArtifactReadModel,
  id: string,
  category: "all" | "documents" | "issues" | "plans" | "branches"
) {
  const source = model.artifactsById.get(id);
  if (!source) {
    return false;
  }
  if (category === "all") {
    return true;
  }
  if (category === "branches") {
    return source.type === ArtifactType.Branch;
  }
  const subtype = {
    documents: ArtifactSubtype.Prd,
    issues: ArtifactSubtype.Feature,
    plans: ArtifactSubtype.ImplementationPlan,
  }[category];
  return source.type === ArtifactType.Document && source.subtype === subtype;
}

export function groupHasParentRow(
  groups: readonly { items: readonly GenericArtifact[] }[] | undefined,
  rowId: string,
  hasChildren: (item: GenericArtifact) => boolean
): boolean {
  return (
    groups
      ?.find((group) => group.items.some((item) => item.id === rowId))
      ?.items.some(hasChildren) === true
  );
}

export function projectArtifactCommentCount(
  artifact: DetailedArtifact,
  people: { commentCount?: number } | undefined
): number | undefined {
  return people?.commentCount ?? artifact.commentCount;
}

export function projectArtifactBranchStatus(
  artifact: DetailedArtifact
): BranchStatus | undefined {
  return artifact.type === ArtifactType.Branch
    ? artifact.branchStatus
    : undefined;
}

export function projectArtifactOwnerLabels(
  rows: readonly GenericArtifact[],
  organizationUsers: readonly { id: string; name: string }[]
) {
  const labels = new Map(
    artifactOwnerFilterOptions(rows).map((option) => [option.id, option])
  );
  for (const user of organizationUsers) {
    if (!labels.has(user.id)) {
      labels.set(user.id, { id: user.id, label: user.name });
    }
  }
  return [...labels.values()];
}
