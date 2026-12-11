"use client";

import { ProjectStatus } from "@repo/api/src/types/project";
import {
  useIsFavorite,
  useToggleFavorite,
} from "@repo/app/projects/hooks/use-projects";
import { canMarkProjectComplete } from "@repo/app/projects/lib/project-status-actions";
import {
  type RowContextMenuSection,
  rowContextMenuContent,
  rowLinkMenuItems,
} from "@repo/app/shared/components/row-context-menu-items";
import { markSelectionCompleteItem } from "@repo/app/shared/components/selection-row-context-menu";
import { Button } from "@repo/design-system/components/ui/button";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import {
  ArchiveIcon,
  MoreHorizontalIcon,
  StarIcon,
  TrashIcon,
} from "lucide-react";
import type { ReactNode } from "react";

type ProjectRowMenuProps = {
  projectId: string;
  status: ProjectStatus;
  onDelete: () => void;
  onUpdateStatus: (
    nextStatus: ProjectStatus,
    previousStatus: ProjectStatus
  ) => void;
  links: Parameters<typeof rowLinkMenuItems>[0];
};

/**
 * A Projects list row's context menu (ISS-14491): the "..." menu's Favorites,
 * Archive and Delete project, plus Mark complete on a project not yet done,
 * Open detail, Open in new tab and Copy link.
 */
export function projectRowMenuContent({
  links,
  projectId,
  status,
  onDelete,
  onUpdateStatus,
}: ProjectRowMenuProps): ReactNode {
  const archive = projectArchiveAction(status);
  const sections: RowContextMenuSection[] = [
    {
      key: "create",
      items: [
        canMarkProjectComplete(status)
          ? markSelectionCompleteItem(() =>
              onUpdateStatus(ProjectStatus.Completed, status)
            )
          : null,
      ],
    },
    { key: "links", items: rowLinkMenuItems(links) },
    {
      key: "project",
      items: [
        archive.isArchived ? null : (
          <FavoriteMenuItem
            item={ContextMenuItem}
            key="favorite"
            projectId={projectId}
          />
        ),
        <ContextMenuItem
          key="archive"
          onSelect={() => onUpdateStatus(archive.nextStatus, status)}
        >
          <ArchiveIcon />
          {archive.label}
        </ContextMenuItem>,
      ],
    },
    {
      key: "delete",
      items: [
        <ContextMenuItem key="delete" onSelect={onDelete} variant="destructive">
          <TrashIcon />
          Delete project
        </ContextMenuItem>,
      ],
    },
  ];
  return rowContextMenuContent(sections);
}

function FavoriteMenuItem({
  item: Item,
  projectId,
}: Readonly<{
  item: typeof ContextMenuItem | typeof DropdownMenuItem;
  projectId: string;
}>) {
  const isFavorite = useIsFavorite(projectId);
  const toggleFavorite = useToggleFavorite();
  return (
    <Item
      disabled={toggleFavorite.isPending}
      onSelect={() => toggleFavorite.mutate({ projectId, isFavorite })}
    >
      <StarIcon
        className={
          isFavorite ? "size-4 fill-yellow-400 text-yellow-400" : "size-4"
        }
      />
      {isFavorite ? "Remove from Favorites" : "Add to Favorites"}
    </Item>
  );
}

type ProjectRowActionsProps = {
  projectId: string;
  status: ProjectStatus;
  onDelete: () => void;
  onUpdateStatus: (
    nextStatus: ProjectStatus,
    previousStatus: ProjectStatus
  ) => void;
};

/** The board card's "..." menu; boards keep it (ISS-14491 Q-006 held). */
export function ProjectRowActions({
  projectId,
  status,
  onDelete,
  onUpdateStatus,
}: ProjectRowActionsProps) {
  const archive = projectArchiveAction(status);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="h-8 w-8" size="icon" variant="ghost">
          <MoreHorizontalIcon className="h-4 w-4" />
          <span className="sr-only">{PROJECT_ROW_ACTIONS_LABEL}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {archive.isArchived ? null : (
          <FavoriteMenuItem item={DropdownMenuItem} projectId={projectId} />
        )}
        <DropdownMenuItem
          onSelect={() => onUpdateStatus(archive.nextStatus, status)}
        >
          <ArchiveIcon className="h-4 w-4" />
          {archive.label}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDelete} variant="destructive">
          <TrashIcon className="h-4 w-4 text-destructive" />
          Delete project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const PROJECT_ROW_ACTIONS_LABEL = "Open menu";

function projectArchiveAction(status: ProjectStatus) {
  const isArchived = status === ProjectStatus.Archived;
  return {
    isArchived,
    label: isArchived ? "Unarchive project" : "Archive project",
    nextStatus: isArchived ? ProjectStatus.NotStarted : ProjectStatus.Archived,
  };
}
