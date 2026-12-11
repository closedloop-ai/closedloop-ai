"use client";

import type { Priority } from "@repo/api/src/types/common";
import type { CreateProjectInput } from "@repo/api/src/types/project";
import { ProjectStatus } from "@repo/api/src/types/project";
import { useProjectIndexBulkActions } from "@repo/app/projects/components/project-index-bulk-actions";
import { useProjectGroupDropWrites } from "@repo/app/projects/hooks/use-project-group-drop-writes";
import {
  useCreateProject,
  useDeleteProject,
  useUpdateProjectAssignee,
  useUpdateProjectPriority,
  useUpdateProjectStatus,
  useUpdateProjectTargetDate,
} from "@repo/app/projects/hooks/use-projects";
import { useTeamProjectsRead } from "@repo/app/projects/hooks/use-team-projects-read";
import { PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import { STATUS_UPDATED_TOAST } from "@repo/app/shared/lib/status-updated-toast";
import { useTeam } from "@repo/app/teams/hooks/use-teams";
import { toast } from "@repo/design-system/components/ui/sonner";
import { getStringRouteParam } from "@repo/navigation/route-param";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useRouteParams } from "@repo/navigation/use-route-params";
import { type ReactNode, useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { useOrgSlug } from "@/hooks/use-org-slug";
import { CreateProjectModal } from "./components/create-project-modal";
import { ProjectsPortableSurface } from "./components/projects-portable-surface";

export default function TeamProjectsPage() {
  const params = useRouteParams();
  const navigation = useNavigation();
  const orgSlug = useOrgSlug();
  const teamId = getStringRouteParam(params, "teamId");
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<
    ReadonlySet<string>
  >(() => new Set());

  const {
    data: team,
    isLoading: loadingTeam,
    error: teamError,
  } = useTeam(teamId);
  const {
    dateRange,
    isInitialLoading,
    isRereading,
    ownerRoster,
    projects: projectsRead,
  } = useTeamProjectsRead(teamId, false);
  const { data: projects = [], error: projectsError } = projectsRead;

  const loading = loadingTeam || isInitialLoading;
  const error = teamError?.message || projectsError?.message || null;

  const updateAssigneeMutation = useUpdateProjectAssignee();
  const updateTargetDateMutation = useUpdateProjectTargetDate();
  const updatePriorityMutation = useUpdateProjectPriority();
  const createProjectMutation = useCreateProject();
  const deleteProjectMutation = useDeleteProject();
  const updateStatusMutation = useUpdateProjectStatus();
  const persistGroupDrop = useProjectGroupDropWrites();
  const projectBulkActions = useProjectIndexBulkActions({
    projects,
    selectedIds: selectedProjectIds,
  });
  const bulkSelection = {
    ...projectBulkActions,
    onChange: setSelectedProjectIds,
    selectedIds: selectedProjectIds,
  };

  const handleUpdateAssignee = (
    projectId: string,
    assigneeId: string | null
  ) => {
    updateAssigneeMutation.mutate({ projectId, assigneeId });
  };

  const handleUpdateTargetDate = (
    projectId: string,
    date: Date | null,
    recoverableErrorOwner?: () => boolean
  ) => {
    return updateTargetDateMutation.mutateAsync({
      projectId,
      targetDate: date,
      ...(recoverableErrorOwner ? { recoverableErrorOwner } : {}),
    });
  };

  const handleUpdatePriority = (
    projectId: string,
    priority: Priority | null
  ) => {
    updatePriorityMutation.mutate({ projectId, priority });
  };

  const handleCreateProject = async (projectData: CreateProjectInput) => {
    const newProject = await createProjectMutation.mutateAsync(projectData);
    navigation.navigate(
      `/${orgSlug}/teams/${teamId}/projects/${newProject.id}`
    );
  };

  const handleDeleteProject = async (projectId: string) => {
    const result = await deleteProjectMutation.mutateAsync(projectId);
    return result.deleted ?? false;
  };

  const handleUpdateStatus = (
    projectId: string,
    status: ProjectStatus,
    previousStatus: ProjectStatus
  ) => {
    updateStatusMutation.mutate(
      { projectId, status },
      {
        onSuccess: () => {
          if (status === ProjectStatus.Archived) {
            toast.success("Project archived", {
              action: {
                label: "Undo",
                onClick: () => {
                  updateStatusMutation.mutate({
                    projectId,
                    status: previousStatus,
                  });
                },
              },
            });
            return;
          }
          if (previousStatus === ProjectStatus.Archived) {
            toast.success("Project unarchived");
            return;
          }
          toast.success(STATUS_UPDATED_TOAST);
        },
      }
    );
  };

  let body: ReactNode;
  if (!loading && (error || !team)) {
    body = (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">{error || "Team not found"}</p>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-1 flex-col overflow-hidden">
        <ProjectsPortableSurface
          bulkSelection={bulkSelection}
          dateRange={dateRange}
          isLoading={loading || isRereading}
          onCreateProject={() => setCreateProjectOpen(true)}
          onDelete={handleDeleteProject}
          onProjectGroupChanges={persistGroupDrop}
          onUpdateAssignee={handleUpdateAssignee}
          onUpdatePriority={handleUpdatePriority}
          onUpdateStatus={handleUpdateStatus}
          onUpdateTargetDate={handleUpdateTargetDate}
          orgSlug={orgSlug}
          ownerRoster={ownerRoster}
          projects={projects}
          teamId={teamId}
        />
      </div>
    );
  }

  return (
    <>
      <Header
        breadcrumbs={[
          { label: "Home", href: `/${orgSlug}` },
          ...(team
            ? [
                {
                  label: team.name,
                  href: `/${orgSlug}/teams/${teamId}/projects`,
                },
              ]
            : []),
          { label: PROJECTS_HEADING },
        ]}
      >
        {team && !loading && !error ? (
          <CreateProjectModal
            onCreateProject={handleCreateProject}
            onOpenChange={setCreateProjectOpen}
            open={createProjectOpen}
            teamId={teamId}
            teamName={team.name}
          />
        ) : null}
      </Header>
      {body}
    </>
  );
}
