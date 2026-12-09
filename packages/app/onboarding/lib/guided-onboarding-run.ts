import type { OnboardingEventInput } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import type { OnboardingTransitionAnalyticsOutcome } from "./onboarding-funnel-analytics";

export type GuidedOnboardingSnapshotReadFailure = {
  onRetry: () => void;
  retrying: boolean;
};

/**
 * The failure a snapshot query reports while it holds no data, or `undefined`.
 * `errorUpdatedAt` keeps it reported through a Retry: a refetch of a query with
 * no data clears `isError` while it is pending, which would otherwise close the
 * blocking dialog before the read succeeded (whitlockk, PR #10324).
 */
export function snapshotQueryReadFailure(query: {
  data: unknown;
  errorUpdatedAt: number;
  isError: boolean;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
}): GuidedOnboardingSnapshotReadFailure | undefined {
  if (
    query.data !== undefined ||
    !(query.isError || query.errorUpdatedAt > 0)
  ) {
    return undefined;
  }
  return {
    onRetry: () => {
      query.refetch().catch(() => undefined);
    },
    retrying: query.isFetching,
  };
}

export type GuidedOnboardingRun = {
  awaitingOrganization?: boolean;

  snapshot: GuidedOnboardingSnapshot | null;

  isLoading: boolean;
  /**
   * The source's own read failed and it has no run to offer. A supplied run
   * replaces the host's read, so a failure it does not carry is never shown.
   * The host shows it only behind `onboarding-sync-improvements`; with that off
   * the run is read through `isLoading` alone.
   */
  readFailure?: GuidedOnboardingSnapshotReadFailure;

  postTransition: (
    snapshot: GuidedOnboardingSnapshot,
    event: OnboardingEventInput,
    callbacks?: {
      onSettled?: () => void;

      analytics?: OnboardingTransitionAnalyticsOutcome;
    }
  ) => void;
};
