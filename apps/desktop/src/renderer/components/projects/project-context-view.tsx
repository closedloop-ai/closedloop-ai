import { ProjectDetailPage } from "@repo/app/projects/components/project-detail-page";
import { ProjectIndexPage } from "@repo/app/projects/components/project-index-page";
import { projectIndexHeading } from "@repo/app/projects/lib/project-archived-copy";
import { PageHeading } from "@repo/app/shared/components/page-heading";

export function ProjectContextView({
  teamId,
  projectId,
  archived,
}: {
  teamId: string;
  projectId?: string;
  archived: boolean;
}) {
  if (projectId) {
    return (
      <ProjectDetailPage
        key={projectId}
        projectId={projectId}
        teamId={teamId}
      />
    );
  }
  return (
    <ProjectIndexPage
      archived={archived}
      key={`${teamId}:${archived}`}
      renderHeader={(action) => (
        <>
          <PageHeading>{projectIndexHeading(archived)}</PageHeading>
          {archived ? null : (
            <div className="flex min-h-14 shrink-0 items-center justify-end px-4 py-3">
              {action}
            </div>
          )}
        </>
      )}
      teamId={teamId}
    />
  );
}
