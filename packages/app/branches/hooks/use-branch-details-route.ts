"use client";

import {
  canonicalBranchRoute,
  compatibilityBranchRoute,
} from "@repo/app/branches/lib/branch-details-navigation";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";

export function useBranchDetailsRoute(): typeof canonicalBranchRoute {
  return useFeatureFlagEnabledOptional(
    ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY
  )
    ? canonicalBranchRoute
    : compatibilityBranchRoute;
}
