"use client";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import {
  MOVE_TO_PROJECT_BULK_ACTION_LABEL,
  MoveToProjectBulkActionIcon,
} from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import {
  TABLE_BULK_ACTION_BUTTON_CLASS_NAME,
  TableBulkActionBar,
  TableBulkActionButton,
} from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { StarIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
export function ProjectSelectionActions({
  selectedIds,
  projects,
  onClear,
  onMove,
  onFavorite,
  moveEnabled = true,
  priorityAction,
}: {
  selectedIds: ReadonlySet<string>;
  projects: ProjectWithDetails[];
  onClear: () => void;
  onMove: (id: string) => Promise<unknown>;
  onFavorite: () => void;
  moveEnabled?: boolean;
  priorityAction?: ReactNode;
}) {
  if (selectedIds.size === 0) {
    return null;
  }
  return (
    <div data-preserve-artifact-selection="">
      <TableBulkActionBar
        actionLabel={`${selectedIds.size} ${selectedIds.size === 1 ? "artifact" : "artifacts"} selected`}
        actions={
          <>
            <TableBulkActionButton label="Favorite" onClick={onFavorite}>
              <StarIcon />
            </TableBulkActionButton>
            <DropdownMenu>
              <Tooltip>
                <DropdownMenuTrigger asChild>
                  <TooltipTrigger asChild>
                    <button
                      aria-label={MOVE_TO_PROJECT_BULK_ACTION_LABEL}
                      className={TABLE_BULK_ACTION_BUTTON_CLASS_NAME}
                      disabled={!moveEnabled}
                      type="button"
                    >
                      <MoveToProjectBulkActionIcon />
                    </button>
                  </TooltipTrigger>
                </DropdownMenuTrigger>
                <TooltipContent>
                  {MOVE_TO_PROJECT_BULK_ACTION_LABEL}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent data-preserve-artifact-selection="">
                {projects.map((project) => (
                  <DropdownMenuItem
                    key={project.id}
                    onClick={() => onMove(project.id).catch(() => undefined)}
                  >
                    {project.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {priorityAction}
            <TableBulkActionButton label="Clear selection" onClick={onClear}>
              <XIcon />
            </TableBulkActionButton>
          </>
        }
      />
    </div>
  );
}
