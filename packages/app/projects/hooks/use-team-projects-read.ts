"use client";

import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { ProjectStatus } from "@repo/api/src/types/project";
import { useState } from "react";
import { useProjectsByTeam } from "./use-projects";
import {
  type ProjectsDateRange,
  projectsRecencyDays,
  useProjectsDateRange,
} from "./use-projects-date-range";

export function useTeamProjectsRead(
  teamId: string,
  archived: boolean
): {
  dateRange: ProjectsDateRange | undefined;
  isInitialLoading: boolean;
  isRereading: boolean;
  ownerRoster: readonly ProjectWithDetails[] | null;
  projects: ReturnType<typeof useProjectsByTeam>;
} {
  const { dateRange, isReady } = useProjectsDateRange(teamId, archived);
  const recencyDays = archived
    ? undefined
    : projectsRecencyDays(dateRange.range);
  const windowed = recencyDays !== undefined;
  const enabled = Boolean(teamId) && isReady;
  const roster = useProjectsByTeam(
    teamId,
    { enabled: enabled && windowed },
    { excludeStatus: [ProjectStatus.Archived] }
  );
  const projects = useProjectsByTeam(
    teamId,
    { enabled },
    archived
      ? { status: [ProjectStatus.Archived] }
      : {
          excludeStatus: [ProjectStatus.Archived],
          ...(windowed ? { recencyDays } : {}),
        }
  );
  const listKey = `${teamId}:${archived}`;
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  if (projects.data !== undefined && loadedListKey !== listKey) {
    setLoadedListKey(listKey);
  }
  const hasLoaded = loadedListKey === listKey;
  const rosterProjects = windowed ? roster.data : projects.data;
  return {
    dateRange: archived ? undefined : dateRange,
    isInitialLoading: !isReady || (projects.isLoading && !hasLoaded),
    isRereading: projects.isLoading && hasLoaded,
    ownerRoster: rosterProjects ?? null,
    projects,
  };
}
