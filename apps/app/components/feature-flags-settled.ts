"use client";

import {
  postHogFeatureFlagsEnabled,
  useFeatureFlagsLoaded,
  usePostHogDistinctId,
} from "@repo/analytics/client";
import { useUser } from "@repo/auth/client";

export function isIdentifiedInPostHog(
  userId: string | undefined,
  distinctId: string | undefined
): boolean {
  if (distinctId === undefined) {
    return false;
  }
  if (userId === undefined) {
    return true;
  }
  return distinctId === userId;
}

export function useFeatureFlagsSettledForUser(): boolean {
  const { user, isLoaded: userLoaded } = useUser();
  const flagsLoaded = useFeatureFlagsLoaded();
  const distinctId = usePostHogDistinctId();

  if (!postHogFeatureFlagsEnabled) {
    return true;
  }

  return (
    userLoaded && flagsLoaded && isIdentifiedInPostHog(user?.id, distinctId)
  );
}
