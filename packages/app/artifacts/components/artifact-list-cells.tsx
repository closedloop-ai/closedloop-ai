"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  BranchIdentityAvailability,
  type SourceCollaborators,
} from "@repo/api/src/types/branch-identity";
import type {
  ArtifactStatus,
  DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { PROVENANCE_RELATIONSHIP_KIND_LABELS } from "@repo/api/src/types/provenance-relationship";
import type { RelatedSessionsResult } from "@repo/api/src/types/related-session";
import {
  isRecognizedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { UNKNOWN_OWNER_LABEL } from "@repo/app/agents/lib/session-timeline-stacks";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { relatedSessionNoun } from "@repo/app/documents/components/related-sessions-cell";
import {
  DocumentCellFrame,
  DocumentCellFrameContext,
} from "@repo/app/documents/components/table/cells/cell-frame";
import { TagsCell } from "@repo/app/documents/components/table/cells/tags-cell";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import {
  ArtifactProjectPresentation,
  ArtifactProjectValue,
} from "@repo/app/projects/components/artifact-project-value";
import { ArtifactStatus as StatusControl } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusReadOnlyReasonCopy } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import {
  Collaborators,
  closedLoopUserPersonKey,
  collaboratorPeopleFromSource,
} from "@repo/app/shared/components/collaborators";
import { RelatedSessionsTableCell } from "@repo/app/shared/components/generic-artifact-surface/related-sessions-table-cell";
import { getSessionRoute } from "@repo/app/shared/lib/artifact-detail-routes";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  documentStatusFacet,
  documentStatusView,
} from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { Chip } from "@repo/design-system/components/ui/chip";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import { DropdownMenuItem } from "@repo/design-system/components/ui/dropdown-menu";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { MonoIdCell } from "@repo/design-system/components/ui/mono-id-cell";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { MessageSquareIcon, UsersIcon } from "lucide-react";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "../lib/artifact-dependency-counts";
import { ArtifactOwnerEditor } from "./artifact-owner-editor";

export function ArtifactListCell({
  columnId,
  document,
  editHandlers,
  commentCount,
  collaborators,
  collaboratorsLoading,
  commentsLoading,
  relatedSessions,
  relatedLoading,
  dependencyCount,
  statusTriggerVariant,
}: {
  columnId: string;
  document: DocumentRowData &
    Partial<Pick<DocumentWithProject, "latestVersion">>;
  editHandlers: RowEditHandlers;
  commentCount?: number;
  collaborators?: SourceCollaborators<string>;
  collaboratorsLoading?: boolean;
  commentsLoading?: boolean;
  relatedSessions?: RelatedSessionsResult;
  relatedLoading?: boolean;
  dependencyCount?: number;
  statusTriggerVariant?: typeof ArtifactStatusVariant.Icon;
}) {
  const singleWriteDenied =
    document.statusMutation?.permissions?.[
      DocumentStatusMutationOperation.Single
    ] === false;
  if (columnId === "collaborators") {
    return (
      <ArtifactCollaboratorsCell
        collaborators={collaborators}
        loading={collaboratorsLoading}
        ownerId={document.assigneeId}
      />
    );
  }
  if (columnId === "project") {
    return (
      <ArtifactProjectValue
        artifactId={document.id}
        clearable
        presentation={ArtifactProjectPresentation.Cell}
        projectId={document.projectId}
        projectName={document.project?.name ?? null}
        readOnly={singleWriteDenied}
      />
    );
  }
  if (columnId === "priority") {
    return (
      <ArtifactPriorityEditor
        className="flex min-w-0 items-center"
        onSelect={(priority) =>
          editHandlers.onUpdatePriority?.(
            document.id,
            priority,
            ArtifactStatusEditSurface.InlineCell
          )
        }
        priority={document.priority}
        readOnly={singleWriteDenied}
        support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact]}
        variant={ArtifactPriorityVariant.Label}
      />
    );
  }
  if (columnId === "owner") {
    return (
      <ArtifactListOwner document={document} editHandlers={editHandlers} />
    );
  }
  if (columnId === "status") {
    const rawStatus = documentRowStatusEvidence(document);
    return (
      <StatusControl
        capability={documentArtifactStatusCapability({
          documentType: document.type,
          operation: DocumentStatusMutationOperation.Single,
          rawStatus,
          statusMutation: document.statusMutation,
        })}
        onCommit={(commit) =>
          editHandlers.onUpdateStatus?.(
            document.id,
            commit.to as ArtifactStatus,
            ArtifactStatusEditSurface.InlineCell
          )
        }
        surface={ArtifactStatusEditSurface.InlineCell}
        triggerVariant={statusTriggerVariant}
        variant={ArtifactStatusVariant.Editor}
        view={documentStatusView(document.id, document.type, rawStatus)}
      />
    );
  }
  if (columnId === "tags") {
    return (
      <DocumentCellFrameContext.Provider value={DocumentCellFrame.Host}>
        <TagsCell item={{ kind: "document", data: document }} />
      </DocumentCellFrameContext.Provider>
    );
  }
  if (columnId === "currentVersion") {
    return document.latestVersion === undefined ? (
      <GridEmptyValue title="Unavailable" />
    ) : (
      <MonoIdCell label="Version" value={String(document.latestVersion)} />
    );
  }
  if (columnId === "comments") {
    return (
      <CountCell
        count={commentCount}
        icon={<MessageSquareIcon aria-hidden className="size-3.5" />}
        loading={commentsLoading ?? collaboratorsLoading}
        noun={{ one: "comment", other: "comments" }}
      />
    );
  }
  if (columnId === "relatedSessions") {
    return (
      <ArtifactListRelatedSessions
        data={relatedSessions}
        isLoading={Boolean(relatedLoading)}
      />
    );
  }
  if (columnId === ISSUE_DEPENDENCIES_COLUMN_ID) {
    return <ArtifactListDependencyCount count={dependencyCount} />;
  }
  return <GridEmptyValue title="Unavailable" />;
}

function ArtifactListOwner({
  document,
  editHandlers,
}: {
  document: DocumentRowData &
    Partial<Pick<DocumentWithProject, "latestVersion">>;
  editHandlers: RowEditHandlers;
}) {
  return (
    <ArtifactOwnerEditor
      onSelect={
        editHandlers.onUpdateAssignee &&
        ((user) =>
          editHandlers.onUpdateAssignee?.(document.id, user?.id ?? null))
      }
      owner={document.assignee}
      users={editHandlers.teamMembers}
    />
  );
}

export function ArtifactListRelatedSessions({
  data,
  isLoading,
}: {
  data?: RelatedSessionsResult;
  isLoading: boolean;
}) {
  const orgPath = useOrgPath();
  if (isLoading) {
    return <DeferredCellLoading label="Loading related sessions…" />;
  }
  if (!data) {
    return <GridEmptyValue title="Unavailable" />;
  }
  if (data.items.length === 0 && data.total > 0) {
    return (
      <Chip className="gap-1" size="sm" variant="muted">
        <UsersIcon aria-hidden className="size-3 shrink-0" />
        <span aria-hidden>{data.total}</span>
        <span className="sr-only">{`${data.total} ${relatedSessionNoun(data.total)}`}</span>
      </Chip>
    );
  }
  const items = data.items.map((session) => ({
    href: orgPath(getSessionRoute(session.sessionArtifactId)),
    id: session.sessionArtifactId,
    sessionSlug: session.slug ?? session.name ?? session.sessionArtifactId,
    occurredAt: session.contributedAt,
    ownerName: session.owner
      ? getUserDisplayName(session.owner)
      : UNKNOWN_OWNER_LABEL,
    ...(session.owner?.avatarUrl
      ? { ownerAvatarUrl: session.owner.avatarUrl }
      : {}),
    status: isRecognizedSessionStatus(session.status)
      ? session.status
      : SESSION_STATUS.ACTIVE,
    rawStatus: session.status,
    relationshipLabel: PROVENANCE_RELATIONSHIP_KIND_LABELS[session.kind],
  }));
  return <RelatedSessionsTableCell items={items} total={data.total} />;
}

export function ArtifactListStatusMenu({
  document,
  editHandlers,
  surface,
}: {
  document: Pick<
    DocumentWithProject,
    "id" | "type" | "status" | "statusMutation"
  > &
    Pick<DocumentRowData, "rawStatus">;
  editHandlers: RowEditHandlers;
  surface: ArtifactStatusEditSurface;
}) {
  const rawStatus = documentRowStatusEvidence(document);
  const capability = documentArtifactStatusCapability({
    documentType: document.type,
    operation: DocumentStatusMutationOperation.Single,
    rawStatus,
    statusMutation: document.statusMutation,
  });
  if (!capability.editable) {
    return (
      <DropdownMenuItem disabled>
        {artifactStatusReadOnlyReasonCopy(capability.reason)}
      </DropdownMenuItem>
    );
  }
  return capability.allowedTargets.map((raw) => (
    <DropdownMenuItem
      disabled={rawStatus === raw || !editHandlers.onUpdateStatus}
      key={raw}
      onSelect={() =>
        editHandlers.onUpdateStatus?.(
          document.id,
          raw as ArtifactStatus,
          surface
        )
      }
    >
      <StatusControl
        facet={documentStatusFacet(document.type, raw)}
        variant={ArtifactStatusVariant.BulkOption}
      />
    </DropdownMenuItem>
  ));
}

function ArtifactListDependencyCount({ count }: Readonly<{ count?: number }>) {
  if (count === undefined) {
    return <GridEmptyValue title="Unavailable" />;
  }
  return <span className="text-sm tabular-nums">{count}</span>;
}

function DeferredCellLoading({ label }: { label: string }) {
  return (
    <span className="flex w-full items-center">
      <Skeleton aria-hidden className="h-5 w-full" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function ArtifactCollaboratorsCell({
  collaborators,
  loading,
  ownerId,
}: {
  collaborators?: SourceCollaborators<string>;
  loading?: boolean;
  ownerId?: string | null;
}) {
  if (loading) {
    return <DeferredCellLoading label="Loading collaborators…" />;
  }
  if (
    !collaborators ||
    collaborators.availability === BranchIdentityAvailability.Unavailable
  ) {
    return <GridEmptyValue title="Unavailable" />;
  }
  return (
    <Collaborators
      ownerKey={closedLoopUserPersonKey(ownerId)}
      people={collaboratorPeopleFromSource(collaborators)}
    />
  );
}
