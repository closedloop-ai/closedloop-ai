"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { useMemo } from "react";
import { useProjects } from "../../projects/hooks/use-projects";
import type { SessionProjectNameResolver } from "../lib/session-active-filter-chips";

export function useSessionProjectNameResolver({
  usage,
  selectedProjectIds,
  enabled = true,
}: {
  usage: AgentSessionUsageSummary | undefined;
  selectedProjectIds: readonly string[];
  enabled?: boolean;
}): SessionProjectNameResolver | undefined {
  const hasUnresolvedProject = useMemo(() => {
    const namedInWindow = new Set(
      (usage?.byProject ?? []).map((entry) => entry.projectId)
    );
    return selectedProjectIds.some(
      (projectId) => !namedInWindow.has(projectId)
    );
  }, [usage, selectedProjectIds]);

  const { data: projects } = useProjects(undefined, {
    enabled: enabled && hasUnresolvedProject,
  });

  return useMemo(() => {
    if (!projects) {
      return;
    }
    const nameById = new Map<string, string>();
    for (const project of projects) {
      const name = project.name.trim();
      if (name) {
        nameById.set(project.id, name);
      }
    }
    return (projectId: string) => nameById.get(projectId);
  }, [projects]);
}
