import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  type OnboardingMachineState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import type { GuidedOnboardingRun } from "../lib/guided-onboarding-run";
import { awaitsSyncedSession } from "../lib/onboarding-transitions";

export function holdsDownloadForSyncedSession(
  snapshot: GuidedOnboardingSnapshot | null,
  state: OnboardingMachineState | null
): boolean {
  return (
    snapshot !== null &&
    state !== null &&
    awaitsSyncedSession(state, snapshot.context)
  );
}

/**
 * Whether the dialog shows its restoring body: the run is still being read, or
 * the invitation lookup has not reported on a step whose forward move may skip
 * Choose organization, so a late invitation is not skipped past (whitlockk, PR
 * #10324).
 */
export function resolveDialogRestoring({
  invitationsLoading,
  phase,
  run,
  serverReadLoading,
}: {
  invitationsLoading: boolean | undefined;
  phase: OnboardingPhase | undefined;
  run: GuidedOnboardingRun | undefined;
  serverReadLoading: boolean;
}): boolean {
  const reading = run ? run.isLoading : serverReadLoading;
  const holdsForInvitations =
    invitationsLoading === true &&
    (phase === OnboardingPhase.Welcome || phase === OnboardingPhase.Account);
  return reading || holdsForInvitations;
}

/**
 * Whether the read that would produce this mount's run is still outstanding.
 *
 * One expression over two sources. A SUPPLIED run answers for itself — the
 * guest handoff reports `isLoading` with `snapshot: null` while its command is
 * in flight, which is a run being read, not an absent one. Once the dialog
 * shows the failure that run carries, its read is no longer outstanding.
 *
 * For the server read, being DISABLED is not one answer. Until the identity
 * resolves the query is gated off and will still fire, so the run is unread;
 * once it resolves signed-out the query is gated off for good, so no server run
 * is coming and the reader is owed the bar. `isLoading` separates them
 * (`isPending && isFetching`) where `isPending` alone reports both as unread.
 */
export function resolveRunReadPending({
  authLoaded,
  readFailureShown,
  run,
  serverReadLoading,
}: {
  authLoaded: boolean;
  readFailureShown: boolean;
  run: GuidedOnboardingRun | undefined;
  serverReadLoading: boolean;
}): boolean {
  if (run) {
    return run.isLoading && !readFailureShown;
  }
  return !authLoaded || serverReadLoading;
}
