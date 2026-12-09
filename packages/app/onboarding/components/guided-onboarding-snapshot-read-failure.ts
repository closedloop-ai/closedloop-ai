import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { ONBOARDING_SYNC_IMPROVEMENTS_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import type { useGuidedOnboardingSnapshot } from "../hooks/use-guided-onboarding";
import {
  type GuidedOnboardingRun,
  type GuidedOnboardingSnapshotReadFailure,
  snapshotQueryReadFailure,
} from "../lib/guided-onboarding-run";

/**
 * The failed-sync state's inputs, or `undefined` when there is no failure to
 * show, which includes `onboarding-sync-improvements` being off. A supplied run
 * replaces the host's read, so only the failure it carries counts. The host's
 * own read counts only for a signed-in reader with an active organization, and
 * never once a snapshot is cached.
 */
export function useSnapshotReadFailure(
  run: GuidedOnboardingRun | undefined,
  query: Pick<
    ReturnType<typeof useGuidedOnboardingSnapshot>,
    "data" | "errorUpdatedAt" | "isError" | "isFetching" | "refetch"
  >,
  auth: { orgId: string | null; userId: string | null }
): GuidedOnboardingSnapshotReadFailure | undefined {
  // Optional: this host also mounts in Storybook with no flag provider.
  if (
    !useFeatureFlagEnabledOptional(
      ONBOARDING_SYNC_IMPROVEMENTS_FEATURE_FLAG_KEY
    )
  ) {
    return undefined;
  }
  if (run !== undefined) {
    return run.readFailure;
  }
  if (auth.userId === null || auth.orgId === null) {
    return undefined;
  }
  return snapshotQueryReadFailure(query);
}
