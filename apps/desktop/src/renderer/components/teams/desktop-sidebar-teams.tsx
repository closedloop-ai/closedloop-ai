import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { SidebarTeams } from "@repo/app/teams/components/sidebar-teams";

export function DesktopSidebarTeams() {
  const { isLoaded, orgId, userId } = useOptionalAuthSnapshot();
  if (!(isLoaded && orgId && userId)) {
    return null;
  }
  return (
    <SidebarTeams
      buildProjectsHref={(teamId) => `/teams/${teamId}/projects`}
      className="px-0 py-1"
      key={orgId}
      organizationId={orgId}
    />
  );
}
