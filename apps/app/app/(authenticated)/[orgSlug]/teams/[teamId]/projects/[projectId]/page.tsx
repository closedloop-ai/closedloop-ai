"use client";
import { ProjectDetailPage } from "@repo/app/projects/components/project-detail-page";
import { PROJECT_ADD_ISSUE_LABEL } from "@repo/app/projects/lib/project-artifact-list-copy";
import { HeaderPrimaryAction } from "@repo/app/shared/components/header-primary-action";
import { LoadingPlaceholderSlot } from "@repo/app/shared/components/loading-placeholder-slot";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { getStringRouteParam } from "@repo/navigation/route-param";
import { useRouteParams } from "@repo/navigation/use-route-params";
import { Header } from "@/app/(authenticated)/components/header";

export default function TeamProjectDetailPage() {
  const params = useRouteParams();
  const projectId = getStringRouteParam(params, "projectId");
  const teamId = getStringRouteParam(params, "teamId");
  return (
    <ProjectDetailPage
      key={projectId}
      loadingHeader={
        <Header
          afterBreadcrumbs={
            <div aria-hidden className="flex items-center gap-2">
              <Skeleton className="hidden h-4 w-20 bg-muted sm:block" />
              <Skeleton className="h-4 w-12 bg-muted sm:w-24" />
            </div>
          }
          breadcrumbs={[]}
          suppressPageHeading
        >
          <div aria-hidden className="flex items-center gap-2">
            <Skeleton className="size-8 bg-muted" />
            <LoadingPlaceholderSlot className="bg-muted">
              <HeaderPrimaryAction
                label={PROJECT_ADD_ISSUE_LABEL}
                onClick={ignoreClick}
              />
            </LoadingPlaceholderSlot>
            <Skeleton className="size-8 bg-muted" />
          </div>
        </Header>
      }
      projectId={projectId}
      renderHeader={({ project, teamName, projectsHref, actions }) => (
        <Header
          breadcrumbs={[
            { label: teamName, href: projectsHref },
            { label: project.name },
          ]}
          suppressPageHeading
        >
          {actions}
        </Header>
      )}
      teamId={teamId}
    />
  );
}

function ignoreClick() {
  return undefined;
}
