"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  ArtifactTagAvailability,
  TagEntityType,
} from "@repo/api/src/types/tag";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import {
  type DetailsField,
  DetailsFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { selfSavingField } from "@repo/app/shared/lib/details-field-constructors";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import { EntityTagsCell } from "@repo/app/tags/components/entity-tags-cell";
import type { QueryClient } from "@tanstack/react-query";
import { BranchPriorityValue } from "./branch-priority-cell";
import { BranchProjectValue } from "./branch-project-value";

function branchArtifactId(detail: BranchPageDetail): string {
  return detail.artifactId ?? detail.id;
}

export function branchPriorityRow(
  detail: BranchPageDetail
): readonly DetailsField<DetailsFieldId>[] {
  const priority = detail.priority;
  if (priority === undefined) {
    return [];
  }
  return [
    selfSavingField(DetailsFieldId.Priority, PRIORITY_COLUMN_LABEL, {
      kind: "self-saving",
      empty: false,
      render: (editable) => (
        <BranchPriorityValue
          artifactId={branchArtifactId(detail)}
          priority={priority}
          readOnly={!editable}
          surface={ArtifactStatusEditSurface.Detail}
          variant={ArtifactPriorityVariant.DetailField}
        />
      ),
    }),
  ];
}

export function branchProjectRow(
  detail: BranchPageDetail
): readonly DetailsField<DetailsFieldId>[] {
  const projectId = detail.projectId;
  if (projectId === undefined) {
    return [];
  }
  return [
    selfSavingField(DetailsFieldId.Project, ARTIFACT_PROJECT_FIELD_LABEL, {
      kind: "self-saving",
      empty: false,
      render: (editable) => (
        <BranchProjectValue
          artifactId={detail.artifactId ?? null}
          projectId={projectId}
          projectName={detail.projectName ?? null}
          readOnly={!editable}
        />
      ),
    }),
  ];
}

export function branchTagsRow(
  detail: BranchPageDetail,
  queryClient?: QueryClient
): readonly DetailsField<DetailsFieldId>[] {
  const tags = detail.tags;
  if (
    tags === undefined ||
    detail.tagAvailability !== ArtifactTagAvailability.Available
  ) {
    return [];
  }
  return [
    selfSavingField(DetailsFieldId.Tags, "Tags", {
      kind: "self-saving",
      empty: tags.length === 0,
      fill: true,
      render: (editable) => (
        <EntityTagsCell
          canApply={editable && (detail.tagPermissions?.canApply ?? false)}
          canRemove={editable && (detail.tagPermissions?.canRemove ?? false)}
          editLabel={`Edit tags for ${detail.branchName}`}
          entityId={detail.artifactId ?? null}
          entityType={TagEntityType.Artifact}
          maxVisible={tags.length}
          queryClient={queryClient}
          surface={ArtifactStatusEditSurface.Detail}
          tags={tags}
        />
      ),
    }),
  ];
}
