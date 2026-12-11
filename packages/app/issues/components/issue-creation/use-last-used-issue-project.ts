"use client";

import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { useOptionalPersistedState } from "@repo/app/shared/hooks/use-optional-persisted-state";
import { orgScopedViewStateKey } from "@repo/app/shared/lib/org-scoped-view-state-key";
import { z } from "zod";

export function useLastUsedIssueProject(): {
  projectId: string | null;
  remember: (projectId: string) => void;
} {
  const { orgId, userId } = useOptionalAuthSnapshot();
  const [projectId, setProjectId] = useOptionalPersistedState<string | null>(
    orgScopedViewStateKey(LAST_USED_ISSUE_PROJECT_STORAGE_KEY, userId, orgId),
    null,
    storedProjectIdOrFallback
  );
  return { projectId, remember: setProjectId };
}

export const LAST_USED_ISSUE_PROJECT_STORAGE_KEY = "issues:last-used-project";

const storedProjectIdSchema = z.string().min(1);

function storedProjectIdOrFallback(
  value: unknown,
  fallback: string | null
): string | null {
  const stored = storedProjectIdSchema.safeParse(value);
  return stored.success ? stored.data : fallback;
}
