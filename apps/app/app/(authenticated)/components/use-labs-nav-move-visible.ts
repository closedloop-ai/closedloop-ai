"use client";

import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useIsMounted } from "@repo/app/shared/hooks/use-is-mounted";
import { ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";

export function useLabsNavMoveVisible(): boolean {
  const mounted = useIsMounted();

  return mounted;
}

export function useLabsMenuVisible(): boolean {
  const labsShapeVisible = useLabsNavMoveVisible();
  const labsMenuEnabled = useFeatureFlagEnabled(
    ENABLE_LABS_NAV_SECTION_FEATURE_FLAG_KEY
  );

  return labsShapeVisible && labsMenuEnabled;
}
