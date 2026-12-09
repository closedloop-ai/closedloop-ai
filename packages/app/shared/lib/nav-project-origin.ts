export const NAV_ORIGIN_TEAM_PARAM = "fromTeam";
export const NAV_ORIGIN_PROJECT_PARAM = "fromProject";

export type ProjectNavOrigin = { teamId: string; projectId: string };

export function projectNavOriginFromSearch(
  search: Pick<URLSearchParams, "get"> | null | undefined
): ProjectNavOrigin | null {
  const teamId = search?.get(NAV_ORIGIN_TEAM_PARAM);
  const projectId = search?.get(NAV_ORIGIN_PROJECT_PARAM);
  if (
    teamId &&
    projectId &&
    NAV_ORIGIN_ID.test(teamId) &&
    NAV_ORIGIN_ID.test(projectId)
  ) {
    return { teamId, projectId };
  }
  return null;
}

export function withProjectNavOrigin(
  href: string,
  origin: ProjectNavOrigin
): string {
  const params = new URLSearchParams({
    [NAV_ORIGIN_TEAM_PARAM]: origin.teamId,
    [NAV_ORIGIN_PROJECT_PARAM]: origin.projectId,
  });
  const separator = href.includes("?") ? "&" : "?";
  return `${href}${separator}${params.toString()}`;
}

export function sidebarSelectionPath(
  path: string,
  search: Pick<URLSearchParams, "get"> | null | undefined,
  projectsHref: (teamId: string) => string | null
): string {
  const origin = projectNavOriginFromSearch(search);
  const teamProjects = origin ? projectsHref(origin.teamId) : null;
  return origin && teamProjects ? `${teamProjects}/${origin.projectId}` : path;
}

const NAV_ORIGIN_ID = /^[\w-]+$/;
