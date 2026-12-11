"use client";

import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { orgScopedViewStateKey } from "../../shared/lib/org-scoped-view-state-key";
import { projectArtifactViewBaseKey } from "../lib/project-artifact-remembered-view";

export function useProjectArtifactViewStateKey(
  teamId: string,
  projectId: string
): string | null {
  const { userId, orgId } = useOptionalAuthSnapshot();
  if (!(teamId && projectId)) {
    return null;
  }
  return orgScopedViewStateKey(
    projectArtifactViewBaseKey(teamId, projectId),
    userId,
    orgId
  );
}
