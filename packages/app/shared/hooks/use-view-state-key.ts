"use client";

import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import { useFeatureFlagGateOptional } from "../feature-flags/use-feature-flag-enabled";
import { ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY } from "../lib/feature-flags";
import { orgScopedViewStateKey } from "../lib/org-scoped-view-state-key";

export function useViewStateKey(baseKey: string): string | null {
  return useViewStateKeyResolution(baseKey).key;
}

export function useViewStateKeyResolution(baseKey: string): {
  key: string | null;
  isReady: boolean;
} {
  const { enabled, isReady } = useFeatureFlagGateOptional(
    ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY
  );
  const { isLoaded, userId, orgId } = useOptionalAuthSnapshot();
  if (!isReady || (enabled && !isLoaded)) {
    return { key: null, isReady: false };
  }
  if (!enabled) {
    return { key: baseKey, isReady: true };
  }
  return {
    key: orgScopedViewStateKey(baseKey, userId, orgId),
    isReady: true,
  };
}
