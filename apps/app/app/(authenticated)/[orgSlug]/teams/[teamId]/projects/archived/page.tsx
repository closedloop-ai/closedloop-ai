"use client";

import { ProjectIndexPage } from "@repo/app/projects/components/project-index-page";
import { ARCHIVED_PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import { useTeam } from "@repo/app/teams/hooks/use-teams";
import { getStringRouteParam } from "@repo/navigation/route-param";
import { useRouteParams } from "@repo/navigation/use-route-params";
import { Header } from "@/app/(authenticated)/components/header";
import { useOrgSlug } from "@/hooks/use-org-slug";

export default function TeamArchivedProjectsPage() {
  const params = useRouteParams();
  const orgSlug = useOrgSlug();
  const teamId = getStringRouteParam(params, "teamId");
  const { data: team } = useTeam(teamId);
  return (
    <ProjectIndexPage
      archived
      renderHeader={() => (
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
            { label: ARCHIVED_PROJECTS_HEADING },
          ]}
        />
      )}
      teamId={teamId}
    />
  );
}
