"use client";

import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type ArtifactStatus,
  type DocumentListPage,
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { isDisplayableSlug } from "@repo/api/src/types/slug";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { useUpdateDocument } from "@repo/app/documents/hooks/use-documents";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "@repo/app/documents/lib/artifact-row-adapter";
import {
  getDocumentRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import {
  DOCUMENT_TYPE_ICONS,
  DOCUMENT_TYPE_LABELS,
} from "@repo/app/projects/lib/project-constants";
import {
  ARTIFACT_BOARD_STACKING_CONTENT_CLASS,
  ARTIFACT_BOARD_STACKING_LANE_WIDTH_CLASS,
  ARTIFACT_BOARD_STACKING_SCROLL_AREA_CLASS,
  ArtifactBoardCardAssignee,
  ArtifactBoardCardDate,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import { useArtifactBoardPointerSensors } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-dnd";
import { MY_ARTIFACTS_NAV_LABEL } from "@repo/app/shared/lib/my-artifacts-nav";
import {
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  KanbanBoardLayout,
  KanbanColumn,
} from "@repo/design-system/components/ui/layout/kanban-board";
import { TablePriorityCell } from "@repo/design-system/components/ui/table-cell-semantic-primitives";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { CheckSquareIcon, TerminalIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useOrgSlug } from "@/hooks/use-org-slug";
import { useKanbanArtifactStatus } from "../hooks/use-kanban-artifact-status";
import {
  type KanbanStatusGroupPresentation,
  useKanbanBoardStatusPolicy,
} from "../hooks/use-kanban-board-status-policy";
import { DISPLAY_GROUPS } from "../utils";
import { KanbanArtifactCard } from "./kanban-artifact-card";

function columnTargetStatus(
  columnKey: string,
  artifactType: DocumentRowData["type"]
): ArtifactStatus | null {
  const isFeature = artifactType === DocumentType.Feature;
  switch (columnKey) {
    case "backlog":
      return isFeature ? IssueStatus.Backlog : DocumentStatus.Draft;
    case "todo":
      return isFeature ? IssueStatus.Todo : null;
    case "in_progress":
      return isFeature ? IssueStatus.InProgress : null;
    case "in_review":
      return isFeature ? IssueStatus.InReview : DocumentStatus.InReview;
    case "blocked":
      return isFeature ? IssueStatus.Blocked : DocumentStatus.ChangesRequested;
    case "approved":
      return isFeature ? null : DocumentStatus.Approved;
    case "executed":
      return isFeature ? null : DocumentStatus.Executed;
    case "done":
      return isFeature ? IssueStatus.Done : null;
    case "closed":
      return isFeature ? IssueStatus.Canceled : DocumentStatus.Obsolete;
    default:
      return null;
  }
}

type MyTasksKanbanProps = {
  artifacts: DocumentRowData[];
  assigneeId: string | null;
  isLoading: boolean;
  isUserLoading: boolean;
  pageQueryKey: QueryKey;
};

export function MyTasksKanban({
  artifacts,
  assigneeId,
  isLoading,
  isUserLoading,
  pageQueryKey,
}: Readonly<MyTasksKanbanProps>) {
  const queryClient = useQueryClient();
  const updateArtifactMutation = useUpdateDocument();
  const lastDraggedArtifactIdRef = useRef<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const { canMoveArtifactTo, groupKeyForArtifact, groups } =
    useKanbanBoardStatusPolicy(artifacts);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    lastDraggedArtifactIdRef.current = String(event.active.id);
    setActiveId(String(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      setTimeout(() => {
        lastDraggedArtifactIdRef.current = null;
      }, 250);

      if (!over || active.id === over.id) {
        setActiveId(null);
        return;
      }
      const artifactId = String(active.id);
      const artifact = artifacts.find(
        (i: DocumentRowData) => i.id === artifactId
      );
      if (!artifact) {
        setActiveId(null);
        return;
      }
      const overId = String(over.id);
      let columnKey: string | undefined = DISPLAY_GROUPS.find(
        (g) => g.key === overId
      )?.key;
      if (!columnKey) {
        const targetArtifact = artifacts.find(
          (i: DocumentRowData) => i.id === overId
        );
        if (targetArtifact) {
          columnKey = groupKeyForArtifact(targetArtifact);
        }
      }
      const newStatus = columnKey
        ? columnTargetStatus(columnKey, artifact.type)
        : null;
      if (
        !newStatus ||
        artifact.status === newStatus ||
        !canMoveArtifactTo(artifact, newStatus)
      ) {
        setActiveId(null);
        return;
      }
      const expectedStatus = documentRowStatusEvidence(artifact);
      if (expectedStatus === null || expectedStatus.trim().length === 0) {
        setActiveId(null);
        return;
      }
      queryClient.setQueryData(
        pageQueryKey,
        (old: DocumentListPage | undefined) => {
          if (!old) {
            return old;
          }
          return {
            ...old,
            items: old.items.map((i) =>
              i.id === artifactId
                ? {
                    ...i,
                    rawStatus: newStatus,
                    status: newStatus,
                  }
                : i
            ),
          };
        }
      );
      setActiveId(null);
      updateArtifactMutation.mutate(
        {
          expectedStatus,
          id: artifactId,
          status: newStatus,
          surface: ArtifactStatusEditSurface.Board,
        },
        {
          onError: () => {
            queryClient.invalidateQueries({ queryKey: documentKeys.lists() });
          },
        }
      );
    },
    [
      artifacts,
      canMoveArtifactTo,
      groupKeyForArtifact,
      pageQueryKey,
      queryClient,
      updateArtifactMutation,
    ]
  );

  const sensors = useArtifactBoardPointerSensors();

  if (isUserLoading || (assigneeId && isLoading)) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-muted-foreground">
        Loading...
      </div>
    );
  }

  if (!assigneeId) {
    return (
      <EmptyState
        description="Sign in to see your assigned artifacts."
        icon={CheckSquareIcon}
        title={MY_ARTIFACTS_NAV_LABEL}
      />
    );
  }

  const activeArtifact = activeId
    ? artifacts.find((i: DocumentRowData) => i.id === activeId)
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DndContext
        onDragEnd={handleDragEnd}
        onDragStart={handleDragStart}
        sensors={sensors}
      >
        <KanbanBoardLayout
          className={cn("flex-1", ARTIFACT_BOARD_STACKING_SCROLL_AREA_CLASS)}
          contentClassName={ARTIFACT_BOARD_STACKING_CONTENT_CLASS}
          stackBelow
        >
          {groups.map((group) => {
            return (
              <MyTasksKanbanColumn
                group={group}
                key={group.key}
                lastDraggedArtifactIdRef={lastDraggedArtifactIdRef}
              />
            );
          })}
        </KanbanBoardLayout>
        <DragOverlay>
          {activeArtifact ? (
            <KanbanCardPreview artifact={activeArtifact} />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

type KanbanColumnProps = {
  group: KanbanStatusGroupPresentation;
  lastDraggedArtifactIdRef: React.MutableRefObject<string | null>;
};

function MyTasksKanbanColumn({
  group,
  lastDraggedArtifactIdRef,
}: Readonly<KanbanColumnProps>) {
  const { isOver, setNodeRef } = useDroppable({ id: group.key });

  return (
    <div className="w-full sm:h-full sm:w-auto" ref={setNodeRef}>
      <KanbanColumn
        className={cn(
          "rounded-md bg-muted/30 shadow-none",
          ARTIFACT_BOARD_STACKING_LANE_WIDTH_CLASS
        )}
        count={group.items.length}
        highlighted={isOver}
        icon={group.headerIcon}
        title={group.headerTitle}
      >
        <div className="flex flex-col gap-1.5">
          {group.items.map((artifact) => (
            <MyTasksCard
              artifact={artifact}
              key={artifact.id}
              laneStatuses={group.statuses}
              lastDraggedArtifactIdRef={lastDraggedArtifactIdRef}
            />
          ))}
        </div>
      </KanbanColumn>
    </div>
  );
}

function getKanbanArtifactCardProps(
  artifact: DocumentRowData,
  statusContent: React.ReactNode
): Omit<React.ComponentProps<typeof KanbanArtifactCard>, "variant"> {
  const TypeIcon = DOCUMENT_TYPE_ICONS[artifact.type] ?? TerminalIcon;
  const assignee = artifact.assignee;
  return {
    details: [{ content: statusContent, id: "status" }],
    end: [
      {
        content: artifact.priority ? (
          <TablePriorityCell priority={artifact.priority} />
        ) : null,
        id: "priority",
      },
    ],
    start: [
      {
        content: (
          <ArtifactBoardCardAssignee
            person={
              assignee
                ? {
                    avatarUrl: assignee.avatarUrl,
                    initials: getUserInitials(
                      assignee.firstName,
                      assignee.lastName
                    ),
                    name: getUserDisplayName(assignee),
                  }
                : null
            }
          />
        ),
        id: "owner",
      },
      {
        content: <ArtifactBoardCardDate value={artifact.updatedAt} />,
        id: "updated",
      },
    ],
    slug: isDisplayableSlug(artifact.slug) ? artifact.slug : undefined,
    title: artifact.title,
    typeIcon: <TypeIcon className="size-4" />,
    typeLabel: DOCUMENT_TYPE_LABELS[artifact.type] ?? artifact.type,
  };
}

function KanbanCardPreview({
  artifact,
}: Readonly<{ artifact: DocumentRowData }>) {
  const { statusContent } = useKanbanArtifactStatus(artifact);
  return (
    <KanbanArtifactCard
      {...getKanbanArtifactCardProps(artifact, statusContent)}
      variant="drag-preview"
    />
  );
}

type MyTasksCardProps = {
  artifact: DocumentRowData;
  laneStatuses: readonly ArtifactStatus[];
  lastDraggedArtifactIdRef: React.MutableRefObject<string | null>;
};

function MyTasksCard({
  artifact,
  laneStatuses,
  lastDraggedArtifactIdRef,
}: Readonly<MyTasksCardProps>) {
  const orgSlug = useOrgSlug();
  const { draggableOptions, statusContent } = useKanbanArtifactStatus(
    artifact,
    laneStatuses
  );
  const { attributes, isDragging, listeners, setNodeRef, transform } =
    useDraggable({ id: artifact.id, ...draggableOptions });
  const draggable = draggableOptions.disabled !== true;

  const style =
    !isDragging && transform
      ? { transform: CSS.Transform.toString(transform) }
      : undefined;
  let dragClassName = "cursor-default";
  if (isDragging) {
    dragClassName = "invisible cursor-grabbing";
  } else if (draggable) {
    dragClassName = "cursor-grab";
  }

  const handleLinkClick = useCallback(
    (e: React.MouseEvent) => {
      if (lastDraggedArtifactIdRef.current === artifact.id) {
        e.preventDefault();
        lastDraggedArtifactIdRef.current = null;
      }
    },
    [artifact.id, lastDraggedArtifactIdRef]
  );

  const href = withOrgSlug(orgSlug, getDocumentRoute(artifact)) ?? "#";

  return (
    <div
      className={dragClassName}
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
    >
      <Link href={href} onClick={handleLinkClick}>
        <KanbanArtifactCard
          {...getKanbanArtifactCardProps(artifact, statusContent)}
          variant="lane"
        />
      </Link>
    </div>
  );
}
