"use client";

import type { Priority } from "@repo/api/src/types/common";
import type {
  ProjectStatus,
  ProjectWithDetails,
} from "@repo/api/src/types/project";
import type { ProjectIndexBulkSelection } from "@repo/app/projects/components/project-index-bulk-actions";
import { ProjectList } from "@repo/app/projects/components/project-list";
import type { ProjectCellEditors } from "@repo/app/projects/components/projects-table";
import {
  type ProjectGroupChange,
  projectGroupChangeFields,
} from "@repo/app/projects/lib/project-group-change";
import { toProjectSummaryRow } from "@repo/app/projects/lib/project-summary-adapter";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import { projectStatusGroupsForScope } from "@repo/app/projects/lib/project-summary-view";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import { useDeleteConfirmation } from "@repo/app/shared/hooks/use-delete-confirmation";
import {
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { Button } from "@repo/design-system/components/ui/button";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useMemo } from "react";
import type { ProjectsDateRange } from "../hooks/use-projects-date-range";
import { projectsRememberedViewHost } from "../lib/projects-remembered-view";
import {
  ProjectDueDateEditorCell,
  ProjectOwnerEditorCell,
  ProjectPriorityEditorCell,
} from "./project-cell-editors";
import {
  ProjectRowActions,
  projectRowMenuContent,
} from "./project-row-actions";
import type { ProjectsEmptyStateCopy } from "./projects-table";
import { useProjectSelectionRowMenu } from "./use-project-selection-row-menu";

type ProjectsPortableSurfaceProps = {
  archived?: boolean;
  bulkSelection?: ProjectIndexBulkSelection;
  dateRange?: ProjectsDateRange;
  emptyStateCopy?: ProjectsEmptyStateCopy;
  onCreateProject: () => void;
  orgSlug?: string;
  getProjectHref?: (projectId: string) => string;
  isLoading?: boolean;
  ownerRoster?: readonly ProjectWithDetails[] | null;
  projects: ProjectWithDetails[];
  teamId: string;
  onProjectGroupChanges?: (changes: readonly ProjectGroupChange[]) => void;
  onUpdateAssignee: (projectId: string, assigneeId: string | null) => void;
  onUpdatePriority: (projectId: string, priority: Priority | null) => void;
  onUpdateTargetDate: (
    projectId: string,
    date: Date | null
  ) => Promise<unknown> | undefined;
  onDelete: (projectId: string) => Promise<boolean>;
  onUpdateStatus: (
    projectId: string,
    status: ProjectStatus,
    previousStatus: ProjectStatus
  ) => void;
};

export function ProjectsPortableSurface({
  archived = false,
  bulkSelection,
  dateRange,
  emptyStateCopy,
  onCreateProject,
  onDelete,
  onProjectGroupChanges,
  onUpdateAssignee,
  onUpdatePriority,
  onUpdateStatus,
  onUpdateTargetDate,
  orgSlug,
  getProjectHref,
  isLoading = false,
  ownerRoster,
  projects,
  teamId,
}: ProjectsPortableSurfaceProps) {
  const navigation = useNavigation();
  const { data: organizationUsers } = useOrganizationUsers();
  const rememberedView = projectsRememberedViewHost(teamId, archived);
  const rows = useMemo(
    () => projects.map((project) => toProjectSummaryRow(project)),
    [projects]
  );
  const ownerRosterRows = useMemo(() => {
    if (ownerRoster === undefined || ownerRoster === null) {
      return ownerRoster;
    }
    return ownerRoster.map((project) => toProjectSummaryRow(project));
  }, [ownerRoster]);
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects]
  );
  const deleteConfirmation = useDeleteConfirmation({
    getId: (project: ProjectWithDetails) => project.id,
    onDelete,
  });
  const selectableUsers: User[] = useMemo(
    () =>
      (organizationUsers ?? []).map((user) => ({
        avatarUrl: user.avatarUrl ?? undefined,
        email: user.email,
        id: user.id,
        initials: getUserInitials(user.firstName, user.lastName),
        name: getUserDisplayName(user),
      })),
    [organizationUsers]
  );
  const cellEditors: ProjectCellEditors = useMemo(
    () => ({
      dueDate: (row) => (
        <ProjectDueDateEditorCell
          onUpdateTargetDate={onUpdateTargetDate}
          row={row}
        />
      ),
      owner: (row) => (
        <ProjectOwnerEditorCell
          onUpdateAssignee={onUpdateAssignee}
          row={row}
          users={selectableUsers}
        />
      ),
      priority: (row) => (
        <ProjectPriorityEditorCell
          onUpdatePriority={onUpdatePriority}
          row={row}
        />
      ),
    }),
    [onUpdateAssignee, onUpdatePriority, onUpdateTargetDate, selectableUsers]
  );

  const statusGroups = useMemo(
    () => projectStatusGroupsForScope(archived),
    [archived]
  );
  const renderRowActions = (row: ProjectSummaryRow) => {
    const project = projectsById.get(row.id);
    if (!project) {
      return null;
    }
    return (
      <ProjectRowActions
        onDelete={() => deleteConfirmation.requestDelete(project)}
        onUpdateStatus={(nextStatus, previousStatus) =>
          onUpdateStatus(project.id, nextStatus, previousStatus)
        }
        projectId={project.id}
        status={project.status}
      />
    );
  };
  const rowHref = (row: ProjectSummaryRow) =>
    getProjectHref?.(row.id) ??
    `/${orgSlug}/teams/${teamId}/projects/${row.id}`;
  const selectionMenu = useProjectSelectionRowMenu({
    href: rowHref,
    markComplete: bulkSelection?.markComplete,
    onDelete,
  });
  // ISS-14491: the list's rows open the same menu on a right-click.
  const renderRowContextMenu = (row: ProjectSummaryRow) => {
    const project = projectsById.get(row.id);
    if (!project) {
      return null;
    }
    return projectRowMenuContent({
      links: {
        href: rowHref(row),
        onOpenDetail: () => navigation.navigate(rowHref(row)),
      },
      onDelete: () => deleteConfirmation.requestDelete(project),
      onUpdateStatus: (nextStatus, previousStatus) =>
        onUpdateStatus(project.id, nextStatus, previousStatus),
      projectId: project.id,
      status: project.status,
    });
  };

  return (
    <>
      <ProjectList
        bulkSelection={bulkSelection}
        cellEditors={cellEditors}
        dateRange={dateRange}
        emptyStateAction={
          archived ? undefined : (
            <Button onClick={onCreateProject} size="sm">
              Create Project
            </Button>
          )
        }
        emptyStateCopy={emptyStateCopy}
        getRowHref={rowHref}
        isLoading={isLoading}
        onProjectGroupChange={(nextRow, previousRow) =>
          persistProjectGroupChange(nextRow, previousRow, {
            onUpdateAssignee,
            onUpdatePriority,
            onUpdateStatus,
          })
        }
        onProjectGroupChanges={onProjectGroupChanges}
        ownerRosterRows={ownerRosterRows}
        rememberedView={rememberedView}
        renderRowContextMenu={renderRowContextMenu}
        renderSelectionRowMenu={selectionMenu.content}
        rowActions={renderRowActions}
        rows={rows}
        statusGroups={statusGroups}
      />
      {selectionMenu.dialogs}
      <DeleteConfirmationDialog
        isPending={deleteConfirmation.isPending}
        itemName={deleteConfirmation.itemToDelete?.name ?? ""}
        onConfirm={deleteConfirmation.confirmDelete}
        onOpenChange={deleteConfirmation.setOpen}
        open={deleteConfirmation.isOpen}
        title="Project"
      />
    </>
  );
}

function persistProjectGroupChange(
  nextRow: ProjectSummaryRow,
  previousRow: ProjectSummaryRow,
  handlers: {
    onUpdateAssignee: (projectId: string, assigneeId: string | null) => void;
    onUpdatePriority: (projectId: string, priority: Priority | null) => void;
    onUpdateStatus: ProjectsPortableSurfaceProps["onUpdateStatus"];
  }
) {
  const fields = projectGroupChangeFields({ nextRow, previousRow });
  if (fields.priority !== undefined) {
    handlers.onUpdatePriority(nextRow.id, fields.priority);
  }
  if (fields.assigneeId !== undefined) {
    handlers.onUpdateAssignee(nextRow.id, fields.assigneeId);
  }
  if (fields.status) {
    handlers.onUpdateStatus(
      nextRow.id,
      fields.status.next,
      fields.status.previous
    );
  }
}
