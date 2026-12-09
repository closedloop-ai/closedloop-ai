"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { UNKNOWN_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { UNKNOWN_ARTIFACT_STATUS_DISPLAY } from "@repo/api/src/types/artifact-status-display";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import type { BasicUser } from "@repo/api/src/types/user";
import {
  ArtifactStatusMenu,
  ArtifactStatusTooltip,
} from "@repo/app/documents/components/artifact-field-menus";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
  documentTypeFromSubtype,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import {
  GroupByMode,
  type GroupByMode as GroupByModeValue,
} from "@repo/app/documents/lib/group-by";
import type { useProjectArtifactMetadata } from "@repo/app/projects/hooks/use-project-artifact-list-metadata";
import { projectGroupAuthority } from "@repo/app/projects/lib/project-artifact-group-updates";
import {
  projectPeopleLoading,
  projectRelatedLoading,
} from "@repo/app/projects/lib/project-artifact-list-helpers";
import { projectArtifactRoute } from "@repo/app/projects/lib/project-artifact-navigation";
import {
  ARTIFACT_STATUS_LABELS,
  DOCUMENT_TYPE_ICONS,
} from "@repo/app/projects/lib/project-constants";
import {
  ArtifactBoardCardAssignee,
  ArtifactBoardCardDate,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import type {
  ArtifactBoardFieldDefinition,
  ArtifactBoardItem,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { GenericArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ArtifactTypeIcons } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { isUnknownStatusRoot } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import { TableChoiceCell } from "@repo/design-system/components/ui/table-cell-primitives";
import { UserSelectPopover } from "@repo/design-system/components/ui/user-select-popover";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { GitBranchIcon, TerminalIcon } from "lucide-react";
import { ProjectArtifactBoardField } from "./project-artifact-board";
import {
  projectBoardGroupField,
  projectBoardSharedStatusRoot,
} from "./project-artifact-board-model";
import { ProjectArtifactCell } from "./project-artifact-cells";

export type ProjectBoardFieldContext = {
  documentById: ReadonlyMap<string, DocumentRowData>;
  editHandlers: RowEditHandlers;
  metadata: ReturnType<typeof useProjectArtifactMetadata>;
  treeData: ProjectTreeDetailsResponse;
};

export const PROJECT_BOARD_METADATA_FIELDS: ReadonlySet<string> = new Set([
  ProjectArtifactBoardField.Collaborators,
  ProjectArtifactBoardField.CurrentVersion,
  ProjectArtifactBoardField.RelatedSessions,
]);

export function renderProjectBoardField(
  item: ArtifactBoardItem,
  field: ArtifactBoardFieldDefinition,
  context: ProjectBoardFieldContext
) {
  if (PROJECT_BOARD_METADATA_FIELDS.has(field.id)) {
    const artifact = findProjectBoardArtifact(item.id, context.treeData);
    if (
      field.id === ProjectArtifactBoardField.CurrentVersion &&
      artifact?.type !== ArtifactType.Document
    ) {
      return null;
    }
    return artifact ? (
      <ProjectArtifactCell
        artifact={artifact}
        columnId={field.id}
        editHandlers={context.editHandlers}
        people={context.metadata.peopleByArtifactId.get(artifact.id)}
        peopleLoading={projectPeopleLoading(
          context.metadata,
          artifact.type,
          artifact.id
        )}
        related={context.metadata.relatedSessions.data?.results[artifact.id]}
        relatedLoading={projectRelatedLoading(context.metadata, artifact.id)}
      />
    ) : null;
  }
  const document = context.documentById.get(item.id);
  if (document) {
    return renderDocumentBoardField(document, field, context.editHandlers);
  }
  const value = item.fieldValues[field.id];
  switch (field.id) {
    case ProjectArtifactBoardField.Status: {
      const artifact = findProjectBoardArtifact(item.id, context.treeData);
      if (
        artifact &&
        isUnknownStatusRoot(projectBoardSharedStatusRoot(artifact))
      ) {
        return (
          <ArtifactStatusTooltip
            label={UNKNOWN_ARTIFACT_STATUS_DISPLAY.tooltip}
          >
            <TableChoiceCell label={UNKNOWN_ARTIFACT_STATUS_DISPLAY.label} />
          </ArtifactStatusTooltip>
        );
      }
      return <TableChoiceCell label={String(value)} />;
    }
    case ProjectArtifactBoardField.Priority:
      return value ? (
        <TableChoiceCell label={priorityLabel(String(value))} />
      ) : null;
    case ProjectArtifactBoardField.Owner: {
      const artifact = findProjectBoardArtifact(item.id, context.treeData);
      let person = value ? { name: String(value) } : null;
      if (artifact) {
        person = boardAssignee(artifact.assignee);
      }
      return <ArtifactBoardCardAssignee person={person} />;
    }
    case ProjectArtifactBoardField.Updated:
      return (
        <ArtifactBoardCardDate
          value={
            findProjectBoardArtifact(item.id, context.treeData)?.updatedAt ??
            String(value ?? "")
          }
        />
      );
    default:
      return null;
  }
}

function renderDocumentBoardField(
  document: DocumentRowData,
  field: ArtifactBoardFieldDefinition,
  editHandlers: RowEditHandlers
) {
  switch (field.id) {
    case ProjectArtifactBoardField.Status: {
      const rawStatus = documentRowStatusEvidence(document);
      const unrecognized =
        documentStatusFacet(document.type, rawStatus).normalized ===
        UNKNOWN_ARTIFACT_STATUS;
      const label = unrecognized
        ? UNKNOWN_ARTIFACT_STATUS_DISPLAY.label
        : ARTIFACT_STATUS_LABELS[document.status];
      const status = <TableChoiceCell label={label} />;
      const capability = documentArtifactStatusCapability({
        documentType: document.type,
        operation: DocumentStatusMutationOperation.Single,
        rawStatus,
        statusMutation: document.statusMutation,
      });
      if (!(editHandlers.onUpdateStatus && capability.editable)) {
        return (
          <ArtifactStatusTooltip
            label={
              unrecognized ? UNKNOWN_ARTIFACT_STATUS_DISPLAY.tooltip : label
            }
          >
            {status}
          </ArtifactStatusTooltip>
        );
      }
      return (
        <ArtifactStatusMenu
          isFeature={document.type === DocumentType.Feature}
          onSelect={(nextStatus) =>
            editHandlers.onUpdateStatus?.(
              document.id,
              nextStatus,
              ArtifactStatusEditSurface.Board
            )
          }
          tooltipLabel={label}
          trigger={
            <button onClick={(event) => event.stopPropagation()} type="button">
              {status}
            </button>
          }
        />
      );
    }
    case ProjectArtifactBoardField.Priority:
      return renderDocumentBoardPriority(document, editHandlers);
    case ProjectArtifactBoardField.Owner: {
      const selectedUser = document.assignee
        ? {
            avatarUrl: document.assignee.avatarUrl ?? undefined,
            id: document.assignee.id,
            name: getUserDisplayName(document.assignee),
          }
        : null;
      const person = (
        <ArtifactBoardCardAssignee person={boardAssignee(document.assignee)} />
      );
      if (!(editHandlers.onUpdateAssignee && editHandlers.teamMembers)) {
        return person;
      }
      return (
        <UserSelectPopover
          onSelect={(user) =>
            editHandlers.onUpdateAssignee?.(document.id, user?.id ?? null)
          }
          trigger={
            <button onClick={(event) => event.stopPropagation()} type="button">
              {person}
            </button>
          }
          users={editHandlers.teamMembers}
          value={selectedUser}
        />
      );
    }
    case ProjectArtifactBoardField.Updated:
      return <ArtifactBoardCardDate value={document.updatedAt} />;
    default:
      return null;
  }
}

export function projectBoardCanMove(
  artifactId: string,
  groupBy: GroupByModeValue,
  treeData: ProjectTreeDetailsResponse
) {
  const artifact = findProjectBoardArtifact(artifactId, treeData);
  if (groupBy !== GroupByMode.Status) {
    const field = projectBoardGroupField(groupBy);
    return field === null || projectGroupAuthority(artifact?.type, field);
  }
  if (!(artifact?.type === ArtifactType.Document && artifact.subtype)) {
    return false;
  }
  return documentArtifactStatusCapability({
    documentType: documentTypeFromSubtype(artifact.subtype),
    operation: DocumentStatusMutationOperation.Single,
    rawStatus: artifact.status,
    statusMutation: artifact.statusMutation,
  }).editable;
}

export function projectBoardCanMoveToLane(
  artifactId: string,
  laneId: string,
  groupBy: GroupByModeValue,
  treeData: ProjectTreeDetailsResponse
) {
  if (groupBy !== GroupByMode.Status) {
    return projectBoardCanMove(artifactId, groupBy, treeData);
  }
  const artifact = findProjectBoardArtifact(artifactId, treeData);
  if (!(artifact?.type === ArtifactType.Document && artifact.subtype)) {
    return false;
  }
  const capability = documentArtifactStatusCapability({
    documentType: documentTypeFromSubtype(artifact.subtype),
    operation: DocumentStatusMutationOperation.Single,
    rawStatus: artifact.status,
    statusMutation: artifact.statusMutation,
  });
  return Boolean(
    capability.editable &&
      capability.allowedTargets.some((status) => status === laneId)
  );
}

export function projectBoardTypeIcon(
  item: ArtifactBoardItem,
  treeData: ProjectTreeDetailsResponse
) {
  const artifact = findProjectBoardArtifact(item.id, treeData);
  if (artifact?.type === ArtifactType.Document && artifact.subtype) {
    const Icon = DOCUMENT_TYPE_ICONS[documentTypeFromSubtype(artifact.subtype)];
    return <Icon className="size-4" />;
  }
  let Icon = GitBranchIcon;
  if (artifact?.type === ArtifactType.Session) {
    Icon = TerminalIcon;
  } else if (artifact?.type === ArtifactType.Deployment) {
    Icon = ArtifactTypeIcons[GenericArtifactKind.Deployment];
  }
  return <Icon className="size-4" />;
}

export function findProjectBoardArtifact(
  id: string,
  treeData: ProjectTreeDetailsResponse
): DetailedArtifact | null {
  for (const node of treeData.nodes) {
    if (node.root.id === id) {
      return node.root;
    }
    const child = node.children.find((candidate) => candidate.id === id);
    if (child) {
      return child;
    }
  }
  return null;
}

export function projectBoardRoute(artifact: DetailedArtifact): string | null {
  if (artifact.type === ArtifactType.Branch) {
    return `/build/${artifact.id}`;
  }
  return projectArtifactRoute(artifact);
}

function boardAssignee(user: BasicUser | null | undefined) {
  return user
    ? {
        avatarUrl: user.avatarUrl,
        initials: getUserInitials(user.firstName, user.lastName),
        name: getUserDisplayName(user),
      }
    : null;
}

function renderDocumentBoardPriority(
  document: DocumentRowData,
  editHandlers: RowEditHandlers
) {
  const { onUpdatePriority } = editHandlers;
  if (document.priority === null && !onUpdatePriority) {
    return null;
  }
  return (
    <ArtifactPriorityEditor
      className={
        document.priority === null ? UNSET_PRIORITY_REVEAL_CLASS : undefined
      }
      onSelect={
        onUpdatePriority
          ? (nextPriority) => onUpdatePriority(document.id, nextPriority)
          : undefined
      }
      priority={document.priority}
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact]}
      variant={ArtifactPriorityVariant.Label}
    />
  );
}

const UNSET_PRIORITY_REVEAL_CLASS =
  "opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/artifact-card:opacity-100 group-hover/artifact-card:opacity-100";
