"use client";

import { DocumentType } from "@repo/api/src/types/document";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { FavoriteButton } from "@repo/design-system/components/ui/favorite-button";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { Link } from "@repo/navigation/link";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { MoreHorizontalIcon } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { IssueCreationDialog } from "../../issues/components/issue-creation/issue-creation-dialog";
import { DeleteConfirmationDialog } from "../../shared/components/delete-confirmation-dialog";
import {
  HEADER_ICON_ACTION_PROPS,
  HeaderPrimaryAction,
} from "../../shared/components/header-primary-action";
import { useRememberedTab } from "../../shared/hooks/use-remembered-tab";
import { useTeam } from "../../teams/hooks/use-teams";
import { useProjectDetailArtifactRead } from "../hooks/use-project-detail-artifact-read";
import { ProjectNavOriginProvider } from "../hooks/use-project-nav-origin";
import {
  projectTeamIdsOf,
  useProjectPermalinkCanonicalization,
} from "../hooks/use-project-permalink-canonicalization";
import {
  useDeleteProject,
  useIsFavorite,
  useProject,
  useProjectStatusHandler,
  useToggleFavorite,
  useUpdateProjectAssignee,
  useUpdateProjectPriority,
  useUpdateProjectTargetDate,
} from "../hooks/use-projects";
import {
  PROJECT_TABS,
  projectDetailTabPersistKey,
  projectDetailTabRememberedView,
} from "../lib/project-detail-tab-remembered-view";
import { CreateDocumentModal } from "./detail/create-document-modal";
import { OverviewProperties } from "./detail/overview-properties";
import { ProjectRenameDialog } from "./detail/project-rename-dialog";
import { EditableProjectDescription } from "./editable-project-description";
import { EditableProjectTitle } from "./editable-project-title";
import { ProjectArtifactList } from "./project-artifact-list";
import "../../shared/components/paged-list-loading.css";
import { PROJECT_ADD_ISSUE_LABEL } from "../lib/project-artifact-list-copy";
import { ProjectDetailArtifactsLoading } from "./project-detail-artifacts-loading";
import {
  ProjectLoadingAnnouncer,
  useAnnounceProjectLoading,
} from "./project-loading-announcement";
import { ProjectTabsToggle, projectTabLabel } from "./project-tabs-toggle";

export type ProjectDetailHeaderInput = {
  project: ProjectWithDetails;
  teamName: string;
  projectsHref: string;
  actions: ReactNode;
};

export function ProjectDetailPage(props: ProjectDetailPageProps) {
  return (
    <ProjectLoadingAnnouncer>
      <ProjectDetailPageBody {...props} />
    </ProjectLoadingAnnouncer>
  );
}

function ProjectDetailPageBody({
  teamId,
  projectId,
  renderHeader,
  loadingHeader = DEFAULT_LOADING_HEADER,
}: ProjectDetailPageProps) {
  const projectRead = useProject(projectId);
  const teamRead = useTeam(teamId);
  const project = projectRead.data;
  const orgPath = useOrgPath();
  const navigation = useNavigation();
  const projectsHref = orgPath(`/teams/${teamId}/projects`);
  const search = useSearchParamsValue().toString();
  const permalinkRedirect = useProjectPermalinkCanonicalization({
    orgSlug: null,
    requestedTeamId: teamId,
    projectId,
    projectTeamIds: projectTeamIdsOf(project),
    search,
    projectHref: (nextTeamId, id) =>
      orgPath(`/teams/${nextTeamId}/projects/${id}`),
  });
  const tabView = useMemo(
    () => projectDetailTabRememberedView(teamId, projectId),
    [teamId, projectId]
  );
  const {
    activeTab,
    setActiveTab,
    isReady: tabReady,
  } = useRememberedTab(tabView, projectDetailTabPersistKey(teamId, projectId));
  const artifactRead = useProjectDetailArtifactRead(
    projectId,
    activeTab,
    tabReady
  );
  const [createIssueOpen, setCreateIssueOpen] = useState(false);
  const [documentType, setDocumentType] = useState<DocumentType>(
    DocumentType.Prd
  );
  const [createDocumentOpen, setCreateDocumentOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const favorite = useIsFavorite(projectId);
  const toggleFavorite = useToggleFavorite();
  const status = useProjectStatusHandler({
    onArchived: () => navigation.navigate(projectsHref),
  });
  const remove = useDeleteProject();
  const owner = useUpdateProjectAssignee();
  const priority = useUpdateProjectPriority();
  const dueDate = useUpdateProjectTargetDate();
  const tabsFocusMemory = useRef(false);
  const tabs = (
    <ProjectTabsToggle
      activeTab={activeTab}
      focusMemory={tabsFocusMemory}
      onTabChange={setActiveTab}
    />
  );
  if (permalinkRedirect || projectRead.isLoading || teamRead.isLoading) {
    return (
      <ProjectDetailLayout
        header={loadingHeader}
        tabs={activeTab === "overview" ? tabs : null}
      >
        <ProjectDetailLoading overview={activeTab === "overview"} tabs={tabs} />
      </ProjectDetailLayout>
    );
  }
  if (projectRead.error || !project || !teamRead.data) {
    return (
      <div className="p-4" role="alert">
        {projectRead.error?.message ??
          teamRead.error?.message ??
          "Project not found"}
      </div>
    );
  }
  const actions = (
    <>
      <FavoriteButton
        disabled={project.status === ProjectStatus.Archived}
        isFavorite={favorite}
        isPending={toggleFavorite.isPending}
        onToggle={() =>
          toggleFavorite.mutate({ projectId, isFavorite: favorite })
        }
      />
      <HeaderPrimaryAction
        label={PROJECT_ADD_ISSUE_LABEL}
        onClick={() => setCreateIssueOpen(true)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button aria-label="Actions" {...HEADER_ICON_ACTION_PROPS}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            onValueChange={setActiveTab}
            value={activeTab}
          >
            {PROJECT_TABS.map((tab) => (
              <DropdownMenuRadioItem key={tab} value={tab}>
                {projectTabLabel(tab)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setRenameOpen(true)}>
            Rename Project
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              setDocumentType(DocumentType.Prd);
              setCreateDocumentOpen(true);
            }}
          >
            Create PRD
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              setDocumentType(DocumentType.ImplementationPlan);
              setCreateDocumentOpen(true);
            }}
          >
            Create Implementation Plan
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={status.isPending}
            onClick={() =>
              status.handleUpdateStatus(
                projectId,
                project.status === ProjectStatus.Archived
                  ? ProjectStatus.NotStarted
                  : ProjectStatus.Archived,
                project.status
              )
            }
          >
            {project.status === ProjectStatus.Archived
              ? "Unarchive Project"
              : "Archive Project"}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={orgPath(`/teams/${teamId}/projects/archived`)}>
              Archived Projects
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => setDeleteOpen(true)}
            variant="destructive"
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  return (
    <ProjectDetailLayout
      header={
        renderHeader ? (
          renderHeader({
            project,
            teamName: teamRead.data.name,
            projectsHref,
            actions,
          })
        ) : (
          <header className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
            <Link className="min-w-0 truncate" href={projectsHref}>
              {teamRead.data.name}
            </Link>
            <span className="text-muted-foreground">/</span>
            <h1 className="truncate font-medium text-sm">{project.name}</h1>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {actions}
            </div>
          </header>
        )
      }
      tabs={activeTab === "overview" ? tabs : null}
    >
      {activeTab === "overview" ? (
        <div className="flex-1 overflow-auto">
          <div className="mx-auto flex max-w-5xl flex-col gap-10 p-6">
            <div className="flex flex-col gap-2">
              <EditableProjectTitle
                initialTitle={project.name}
                projectId={projectId}
              />
              <EditableProjectDescription
                initialDescription={project.description ?? ""}
                projectId={projectId}
              />
            </div>
            <OverviewProperties
              onUpdateAssignee={(assigneeId) =>
                owner.mutate({ projectId, assigneeId })
              }
              onUpdatePriority={(value) =>
                priority.mutate({ projectId, priority: value })
              }
              onUpdateTargetDate={(targetDate) =>
                dueDate.mutate({ projectId, targetDate })
              }
              project={project}
            />
          </div>
        </div>
      ) : (
        <ProjectNavOriginProvider projectId={projectId} teamId={teamId}>
          <ProjectArtifactList
            category={activeTab}
            {...artifactRead}
            onRequestCreate={() => setCreateIssueOpen(true)}
            project={project}
            tabs={tabs}
            teamId={teamId}
          />
        </ProjectNavOriginProvider>
      )}
      <IssueCreationDialog
        fixedProject
        initialDraft={{
          projectId,
          projectName: project.name,
          teamId,
          teamName: teamRead.data?.name,
        }}
        onOpenChange={setCreateIssueOpen}
        open={createIssueOpen}
      />
      <CreateDocumentModal
        documentType={documentType}
        onOpenChange={setCreateDocumentOpen}
        open={createDocumentOpen}
        projectId={projectId}
        teamId={teamId}
      />
      <ProjectRenameDialog
        currentName={project.name}
        onOpenChange={setRenameOpen}
        open={renameOpen}
        projectId={projectId}
      />
      <DeleteConfirmationDialog
        isPending={remove.isPending}
        itemName={project.name}
        onConfirm={async () => {
          await remove.mutateAsync(projectId);
          navigation.navigate(projectsHref);
          return true;
        }}
        onOpenChange={setDeleteOpen}
        open={deleteOpen}
        title="Project"
      />
    </ProjectDetailLayout>
  );
}

function ProjectDetailLayout({
  header,
  tabs,
  children,
}: {
  header: ReactNode;

  tabs: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {header}
      {tabs === null ? null : (
        <div className="shrink-0 border-b px-4 py-3">{tabs}</div>
      )}
      {children}
    </div>
  );
}

function ProjectDetailLoading({
  overview,
  tabs,
}: {
  overview: boolean;
  tabs: ReactNode;
}) {
  useAnnounceProjectLoading(true);
  if (!overview) {
    return <ProjectDetailArtifactsLoading tabs={tabs} />;
  }
  return (
    <div
      aria-busy="true"
      className="min-h-0 flex-1 overflow-auto [&_[data-slot=skeleton]]:bg-muted"
      data-testid="project-page-loading"
    >
      {}
      <div aria-hidden className="list-loading-shimmer" inert>
        <div className="mx-auto flex max-w-5xl flex-col gap-10 p-6">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-6 w-1/2" />
          </div>
          <div className="flex flex-col gap-4">
            <Skeleton className="h-7 w-24" />
            <div className="flex flex-wrap gap-6">
              {["priority", "assignee", "targetDate", "repositories"].map(
                (key) => (
                  <div className="flex w-44 flex-col gap-2" key={key}>
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-8 w-40" />
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const DEFAULT_LOADING_HEADER = (
  <header
    aria-hidden
    className="flex shrink-0 items-center gap-2 border-b px-4 py-3"
  >
    <Skeleton className="h-4 w-20 bg-muted" />
    <Skeleton className="h-4 w-24 bg-muted" />
    <Skeleton className="ml-auto h-8 w-24 bg-muted" />
  </header>
);

type ProjectDetailPageProps = {
  teamId: string;
  projectId: string;
  renderHeader?: (input: ProjectDetailHeaderInput) => ReactNode;
  loadingHeader?: ReactNode;
};
