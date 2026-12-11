"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { TagEntityType } from "@repo/api/src/types/tag";
import type { BasicUser } from "@repo/api/src/types/user";
import { ArtifactOwnerEditor } from "@repo/app/artifacts/components/artifact-owner-editor";
import { ArtifactProjectValue } from "@repo/app/projects/components/artifact-project-value";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import {
  type DetailsField,
  DetailsFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { selfSavingField } from "@repo/app/shared/lib/details-field-constructors";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import { EntityTagsCell } from "@repo/app/tags/components/entity-tags-cell";
import {
  DocumentDueDateValue,
  DocumentPriorityValue,
  type DocumentShellDetailsMetadata,
  DocumentStatusValue,
} from "./document-shell-details-values";

export function documentStatusRow(
  document: DocumentDetail,
  metadata: DocumentShellDetailsMetadata
): DetailsField<DetailsFieldId> {
  return selfSavingField(DetailsFieldId.Status, "Status", {
    kind: "self-saving",
    empty: false,
    render: (editable) => (
      <DocumentStatusValue
        document={document}
        editable={editable}
        metadata={metadata}
      />
    ),
  });
}

export function documentOwnerRow(
  document: DocumentDetail,
  metadata: DocumentShellDetailsMetadata
): DetailsField<DetailsFieldId> {
  const owner = displayedOwner(document, metadata);
  return selfSavingField(DetailsFieldId.Owner, "Owner", {
    kind: "self-saving",
    empty: false,
    render: (editable) =>
      editable ? (
        <ArtifactOwnerEditor
          onSelect={metadata.handleAssigneeChange}
          owner={owner}
          users={metadata.teamMembers}
        />
      ) : (
        <ArtifactOwnerEditor owner={owner} />
      ),
  });
}

export function documentPriorityRow(
  metadata: DocumentShellDetailsMetadata
): DetailsField<DetailsFieldId> {
  return selfSavingField(DetailsFieldId.Priority, PRIORITY_COLUMN_LABEL, {
    kind: "self-saving",
    empty: false,
    render: (editable) => (
      <DocumentPriorityValue editable={editable} metadata={metadata} />
    ),
  });
}

export function documentDueDateRow(
  document: DocumentDetail
): DetailsField<DetailsFieldId> {
  return selfSavingField(DetailsFieldId.DueDate, "Due date", {
    kind: "self-saving",
    empty: false,
    render: (editable) => (
      <DocumentDueDateValue document={document} editable={editable} />
    ),
  });
}

export function documentProjectRow(
  document: DocumentDetail
): DetailsField<DetailsFieldId> {
  return selfSavingField(DetailsFieldId.Project, ARTIFACT_PROJECT_FIELD_LABEL, {
    kind: "self-saving",
    empty: false,
    render: (editable) => (
      <ArtifactProjectValue
        artifactId={document.id}
        clearable
        projectId={document.projectId}
        projectName={document.project?.name ?? null}
        readOnly={!editable}
      />
    ),
  });
}

export function documentTagsRow(
  document: DocumentDetail
): DetailsField<DetailsFieldId> {
  const tags = document.tags ?? [];
  return selfSavingField(DetailsFieldId.Tags, "Tags", {
    kind: "self-saving",
    empty: tags.length === 0,
    fill: true,
    render: (editable) => (
      <EntityTagsCell
        canApply={editable}
        canRemove={editable}
        editLabel={`Edit tags for ${document.title}`}
        entityId={document.id}
        entityType={TagEntityType.Artifact}
        maxVisible={tags.length}
        surface={ArtifactStatusEditSurface.Detail}
        tags={tags}
      />
    ),
  });
}

function displayedOwner(
  document: DocumentDetail,
  metadata: DocumentShellDetailsMetadata
): BasicUser | null {
  const { assignee } = metadata;
  if (!assignee) {
    return null;
  }
  if (assignee.id === document.assignee?.id) {
    return document.assignee;
  }
  return {
    id: assignee.id,
    email: assignee.email ?? "",
    firstName: assignee.name,
    lastName: null,
    avatarUrl: assignee.avatarUrl ?? null,
  };
}
