export type IssueScopeProject = {
  id: string;
  teams: readonly { id: string }[];
};

export type IssueScope = {
  teamId: string | null;
  projectId: string | null;
};

export function selectIssueTeam(
  scope: IssueScope,
  teamId: string | null,
  projects: readonly IssueScopeProject[]
): IssueScope {
  if (teamId === null) {
    return { projectId: null, teamId: null };
  }
  const project = projects.find((item) => item.id === scope.projectId);
  const compatible = project?.teams.some((team) => team.id === teamId);
  return { projectId: compatible ? scope.projectId : null, teamId };
}

export function selectIssueProject(
  scope: IssueScope,
  projectId: string | null,
  projects: readonly IssueScopeProject[]
): IssueScope {
  if (projectId === null) {
    return { projectId: null, teamId: scope.teamId };
  }
  const project = projects.find((item) => item.id === projectId);
  if (!project) {
    return scope;
  }
  const ownsCurrentTeam = project.teams.some(
    (team) => team.id === scope.teamId
  );
  return {
    projectId,
    teamId: ownsCurrentTeam ? scope.teamId : (project.teams[0]?.id ?? null),
  };
}

export function launchIssueScope({
  draft,
  lastUsedProjectId,
  projects,
}: {
  draft: { teamId?: string | null; projectId?: string | null } | undefined;
  lastUsedProjectId: string | null;
  projects: readonly IssueScopeProject[];
}): IssueScope {
  const launched = {
    projectId: draft?.projectId ?? null,
    teamId: draft?.teamId ?? null,
  };
  if (launched.projectId !== null || launched.teamId !== null) {
    return launched;
  }
  const start =
    projects.find((project) => project.id === lastUsedProjectId) ?? projects[0];
  return start ? selectIssueProject(launched, start.id, projects) : launched;
}

export function issueScopeProjectChoices<T extends IssueScopeProject>(
  projects: readonly T[],
  teamId: string | null
): T[] {
  if (teamId === null) {
    return [...projects];
  }
  return projects.filter((project) =>
    project.teams.some((team) => team.id === teamId)
  );
}
