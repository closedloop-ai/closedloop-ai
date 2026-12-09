"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { ArtifactCollaboratorEntry } from "@repo/api/src/types/artifact-collaborators";
import {
  ArtifactStatusEditSurface,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import type { RelatedSessionsResult } from "@repo/api/src/types/related-session";
import { TagEntityType } from "@repo/api/src/types/tag";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { MessageSquareIcon } from "lucide-react";
import {
  ArtifactCollaboratorsCell,
  ArtifactListCell,
  ArtifactListRelatedSessions,
} from "../../artifacts/components/artifact-list-cells";
import { BranchPriorityValue } from "../../branches/components/branch-priority-cell";
import type { useDocumentsPrototypeCustomFields } from "../../documents/components/documents-prototype-custom-fields";
import type { RowEditHandlers } from "../../documents/components/table/row-edit-context";
import { documentRowFromArtifact } from "../../documents/lib/artifact-row-adapter";
import { ArtifactPriority } from "../../shared/components/artifact-priority/artifact-priority";
import { AssigneeAvatar } from "../../shared/components/assignee-avatar";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { ArtifactPriorityVariant } from "../../shared/lib/artifact-priority-ownership";
import {
  artifactStatusView,
  branchPullRequestStatusView,
} from "../../shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "../../shared/lib/artifact-status-view-contract";
import { formatRelativeTimeOrFallback } from "../../shared/lib/date-utils";
import {
  getUserDisplayName,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "../../shared/lib/user-utils";
import { TagPicker } from "../../tags/components/tag-picker";
import type { useProjectArtifactListMetadata } from "../hooks/use-project-artifact-list-metadata";
import { PROJECT_DUE_DATE_COLUMN_ID } from "../lib/project-artifact-due-date-column";
import {
  projectArtifactBranchStatus,
  projectArtifactCommentCount,
  projectArtifactParents,
  projectPeopleLoading,
  projectRelatedLoading,
} from "../lib/project-artifact-list-helpers";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";
import { ProjectArtifactDueDateCell } from "./project-artifact-due-date-column";
import { ProjectArtifactStatus } from "./project-artifact-status";
import { ProjectArtifactParents } from "./project-artifact-title";

export function ProjectArtifactListCell({
  columnId,
  row,
  model,
  customFields,
  metadata,
  editHandlers,
}: {
  columnId: string;
  row: GenericArtifact;
  model: ProjectArtifactReadModel;
  customFields: ReturnType<typeof useDocumentsPrototypeCustomFields>;
  metadata: ReturnType<typeof useProjectArtifactListMetadata>;
  editHandlers: RowEditHandlers;
}) {
  const artifact = model.artifactsById.get(row.id);
  if (!artifact) {
    return <GridEmptyValue title="Unavailable" />;
  }
  if (columnId === "parent") {
    return (
      <ProjectArtifactParents parents={projectArtifactParents(model, row.id)} />
    );
  }
  if (columnId === PROJECT_DUE_DATE_COLUMN_ID) {
    return (
      <ProjectArtifactDueDateCell
        artifact={artifact}
        editHandlers={editHandlers}
      />
    );
  }
  const customCell = customFields.renderCell(
    {
      id: artifact.id,
      title: artifact.name,
      customFields: artifact.customFieldValues,
    },
    columnId
  );
  if (customCell !== undefined) {
    return customCell;
  }
  return (
    <ProjectArtifactCell
      artifact={artifact}
      columnId={columnId}
      editHandlers={editHandlers}
      people={metadata.peopleByArtifactId.get(row.id)}
      peopleLoading={projectPeopleLoading(metadata, artifact.type, row.id)}
      related={metadata.relatedSessions.data?.results[row.id]}
      relatedLoading={projectRelatedLoading(metadata, row.id)}
    />
  );
}

export function ProjectArtifactCell({
  artifact,
  columnId,
  editHandlers,
  people,
  peopleLoading,
  related,
  relatedLoading,
  statusVariant,
}: {
  artifact: DetailedArtifact;
  columnId: string;
  editHandlers: RowEditHandlers;
  people?: ArtifactCollaboratorEntry;
  peopleLoading: boolean;
  related?: RelatedSessionsResult;
  relatedLoading: boolean;
  statusVariant?: typeof ArtifactStatusVariant.Icon;
}) {
  const document = documentRowFromArtifact(artifact, null);
  if (columnId === "tags" && artifact.tags === undefined) {
    return <GridEmptyValue title="Unavailable" />;
  }
  if (columnId === "updated") {
    return (
      <span className="-me-2 truncate text-muted-foreground text-xs">
        {formatRelativeTimeOrFallback(artifact.updatedAt)}
      </span>
    );
  }
  if (document) {
    return (
      <ArtifactListCell
        collaborators={people?.collaborators}
        collaboratorsLoading={peopleLoading}
        columnId={columnId}
        commentCount={projectArtifactCommentCount(artifact, people)}
        commentsLoading={peopleLoading && artifact.commentCount === undefined}
        document={{ ...document, latestVersion: artifact.currentVersion }}
        editHandlers={editHandlers}
        relatedLoading={relatedLoading}
        relatedSessions={related}
        statusTriggerVariant={statusVariant}
      />
    );
  }
  if (columnId === "owner") {
    return (
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <AssigneeAvatar
          assignee={artifact.assignee}
          className="size-5"
          decorative
          disableLink
          disableTooltip={!artifact.assignee}
        />
        <span className="truncate">
          {artifact.assignee
            ? getUserDisplayName(artifact.assignee)
            : UNASSIGNED_ASSIGNEE_LABEL}
        </span>
      </span>
    );
  }
  if (columnId === "collaborators") {
    return (
      <ArtifactCollaboratorsCell
        collaborators={people?.collaborators}
        loading={peopleLoading}
        ownerId={artifact.assigneeId}
      />
    );
  }
  if (columnId === "comments") {
    return (
      <ProjectCommentCountCell
        artifact={artifact}
        people={people}
        peopleLoading={peopleLoading}
      />
    );
  }
  if (columnId === "relatedSessions") {
    return (
      <ArtifactListRelatedSessions data={related} isLoading={relatedLoading} />
    );
  }
  if (columnId === "tags") {
    return (
      <TagPicker
        appliedTags={artifact.tags ?? []}
        entityId={artifact.id}
        entityType={TagEntityType.Artifact}
      />
    );
  }
  if (columnId === "priority" && artifact.type === ArtifactType.Branch) {
    return (
      <BranchPriorityValue
        artifactId={artifact.id}
        priority={artifact.priority}
        surface={ArtifactStatusEditSurface.InlineCell}
        variant={ArtifactPriorityVariant.Label}
      />
    );
  }
  if (columnId === "priority") {
    return (
      <ArtifactPriority
        priority={artifact.priority}
        variant={ArtifactPriorityVariant.Label}
      />
    );
  }
  if (columnId === "status") {
    const status = (
      <ProjectArtifactStatus
        variant={statusVariant ?? ArtifactStatusVariant.CompactCell}
        view={projectArtifactStatusView(artifact)}
      />
    );
    return statusVariant === ArtifactStatusVariant.Icon ? (
      status
    ) : (
      <span className="inline-flex items-center px-1.5 py-0.5">{status}</span>
    );
  }
  return <GridEmptyValue title="Unavailable" />;
}

function projectArtifactStatusView(artifact: DetailedArtifact) {
  if (artifact.type === ArtifactType.Branch) {
    const canonical = projectArtifactBranchStatus(artifact);
    return canonical
      ? artifactStatusView(
          artifact.id,
          ArtifactStatusVocabulary.Branch,
          canonical
        )
      : branchPullRequestStatusView(artifact.id, artifact.status);
  }
  return artifactStatusView(
    artifact.id,
    artifact.type === ArtifactType.Session
      ? ArtifactStatusVocabulary.Session
      : ArtifactStatusVocabulary.Branch,
    artifact.status
  );
}

function ProjectCommentCountCell({
  artifact,
  people,
  peopleLoading,
}: {
  artifact: DetailedArtifact;
  people?: ArtifactCollaboratorEntry;
  peopleLoading: boolean;
}) {
  return (
    <CountCell
      count={projectArtifactCommentCount(artifact, people)}
      icon={<MessageSquareIcon aria-hidden className="size-3.5" />}
      loading={peopleLoading && artifact.commentCount === undefined}
      noun={{ one: "comment", other: "comments" }}
    />
  );
}
