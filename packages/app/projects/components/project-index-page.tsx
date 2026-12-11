"use client";

import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { type ReactNode, useState } from "react";
import { useTeam } from "../../teams/hooks/use-teams";
import { useProjectGroupDropWrites } from "../hooks/use-project-group-drop-writes";
import {
  useCreateProject,
  useDeleteProject,
  useProjectStatusHandler,
  useUpdateProjectAssignee,
  useUpdateProjectPriority,
  useUpdateProjectTargetDate,
} from "../hooks/use-projects";
import { useTeamProjectsRead } from "../hooks/use-team-projects-read";
import { ARCHIVED_PROJECTS_EMPTY_COPY } from "../lib/project-archived-copy";
import { CreateProjectModal } from "./create-project-modal";
import { useProjectIndexBulkActions } from "./project-index-bulk-actions";
import { ProjectsPortableSurface } from "./projects-portable-surface";

export function ProjectIndexPage({
  teamId,
  archived = false,
  renderHeader,
}: {
  teamId: string;
  archived?: boolean;
  renderHeader: (action: ReactNode) => ReactNode;
}) {
  const orgPath = useOrgPath();
  const navigation = useNavigation();
  const team = useTeam(teamId);
  const read = useTeamProjectsRead(teamId, archived);
  const projects = read.projects;
  const create = useCreateProject();
  const remove = useDeleteProject();
  const owner = useUpdateProjectAssignee();
  const priority = useUpdateProjectPriority();
  const dueDate = useUpdateProjectTargetDate();
  const status = useProjectStatusHandler({ showUndoOnUnarchive: archived });
  const persistGroupDrop = useProjectGroupDropWrites();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const bulkActions = useProjectIndexBulkActions({
    projects: projects.data ?? [],
    selectedIds: selectedProjectIds,
  });
  const bulkSelection = {
    ...bulkActions,
    onChange: setSelectedProjectIds,
    selectedIds: selectedProjectIds,
  };
  const header = renderHeader(
    archived ||
      !team.data ||
      team.error ||
      read.isInitialLoading ||
      projects.error ? null : (
      <CreateProjectModal
        onCreateProject={async (input) => {
          const project = await create.mutateAsync(input);
          navigation.navigate(
            orgPath(`/teams/${teamId}/projects/${project.id}`)
          );
        }}
        onOpenChange={setCreateOpen}
        open={createOpen}
        teamId={teamId}
        teamName={team.data.name}
      />
    )
  );
  let body: ReactNode;
  const initialLoading = team.isLoading || read.isInitialLoading;
  if (!initialLoading && (team.error || projects.error || !team.data)) {
    body = (
      <div className="p-4" role="alert">
        {team.error?.message ?? projects.error?.message ?? "Team not found"}
      </div>
    );
  } else {
    body = (
      <ProjectsPortableSurface
        archived={archived}
        bulkSelection={bulkSelection}
        dateRange={read.dateRange}
        emptyStateCopy={archived ? ARCHIVED_PROJECTS_EMPTY_COPY : undefined}
        getProjectHref={(id) => orgPath(`/teams/${teamId}/projects/${id}`)}
        isLoading={initialLoading || read.isRereading}
        onCreateProject={() => setCreateOpen(true)}
        onDelete={async (id) => Boolean((await remove.mutateAsync(id)).deleted)}
        onProjectGroupChanges={persistGroupDrop}
        onUpdateAssignee={(projectId, assigneeId) =>
          owner.mutate({ projectId, assigneeId })
        }
        onUpdatePriority={(projectId, value) =>
          priority.mutate({ projectId, priority: value })
        }
        onUpdateStatus={(projectId, next, previous) =>
          status.handleUpdateStatus(projectId, next, previous)
        }
        onUpdateTargetDate={(projectId, targetDate) =>
          dueDate.mutateAsync({ projectId, targetDate })
        }
        ownerRoster={read.ownerRoster}
        projects={projects.data ?? []}
        teamId={teamId}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {header}
      {body}
    </div>
  );
}
