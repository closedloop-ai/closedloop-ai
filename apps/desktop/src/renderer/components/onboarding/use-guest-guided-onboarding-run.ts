import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import type { AuthMethod } from "@repo/app/onboarding/components/auth-methods";
import { useOnboardingFunnelAnalytics } from "@repo/app/onboarding/hooks/use-onboarding-analytics";
import { createAccountEstablishedEvent } from "@repo/app/onboarding/lib/guided-onboarding-events";
import type { GuidedOnboardingRun } from "@repo/app/onboarding/lib/guided-onboarding-run";
import { transitionOnboarding } from "@repo/app/onboarding/lib/onboarding-transitions";
import { useCallback, useMemo, useState } from "react";
import {
  dashboardOnboardedStorageKey,
  readRawFlag,
} from "../dashboard/dashboard-storage-keys";
import {
  DashboardTourRecord,
  readDashboardTourRecord,
} from "../dashboard/tour/guest-tour-record";
import {
  type GuestGuidedOnboardingRecord,
  readGuestGuidedOnboardingRecord,
  writeGuestGuidedOnboardingRecord,
} from "./guest-guided-onboarding-record";
import {
  GUEST_ONBOARDING_CONTEXT,
  guestServerOnboardingContext,
} from "./guest-onboarding-context";
import { settleGuestRunToReady } from "./settle-guest-run-to-ready";

export function useGuestGuidedOnboardingRun({
  accountMethod,
  active,
  analysisStarted,
  onDashboardAvailable,
  syncConsentRecorded,
  organizationAwaiting,
  pendingUserId,
}: {
  accountMethod?: AuthMethod | null;
  active: boolean;
  analysisStarted: boolean;
  onDashboardAvailable: () => void;
  syncConsentRecorded: KnownFlag;
  organizationAwaiting?: boolean;
  pendingUserId?: string;
}): GuidedOnboardingRun | undefined {
  const [stored, setStored] = useState<GuestGuidedOnboardingRecord | null>(
    readGuestGuidedOnboardingRecord
  );
  const [latch] = useState(() => readRawFlag(dashboardOnboardedStorageKey));
  const firstRun = latch === null;
  const tourCompleted = readGuestTourCompleted();
  const record =
    stored ?? (firstRun ? FIRST_RUN_RECORD : RETURNING_GUEST_RECORD);

  const snapshot = useMemo<GuidedOnboardingSnapshot>(
    () => ({
      attemptId: null,
      context: serverContextForGuestRun(
        tourCompleted,
        accountMethod,
        organizationAwaiting === true,
        pendingUserId
      ),
      experienceVariant: WorkspaceExperience.V2,
      restoreOutcome: stored
        ? OnboardingRestoreOutcome.Restored
        : OnboardingRestoreOutcome.Absent,
      revision: record.revision,
      state: record.state,
    }),
    [
      accountMethod,
      organizationAwaiting,
      pendingUserId,
      record,
      stored,
      tourCompleted,
    ]
  );

  const { captureTransition } = useOnboardingFunnelAnalytics(
    OnboardingHost.Desktop
  );

  const postTransition = useCallback<GuidedOnboardingRun["postTransition"]>(
    (current, event, callbacks) => {
      const context = {
        ...current.context,
        analysisStarted,
        host: OnboardingHost.Desktop,
        organizationActive:
          organizationAwaiting === true
            ? KnownFlag.No
            : GUEST_ONBOARDING_CONTEXT.organizationActive,
        syncConsentRecorded,
        tourCompleted: readGuestTourCompleted(),
      };
      const applied = applyGuestEvent(
        restoreOnboardingState(current.state, OnboardingHost.Desktop).state,
        event,
        context
      );
      if (applied === null) {
        callbacks?.onSettled?.();
        return;
      }
      if (!isAmbientDashboardEntry(current, event)) {
        captureTransition({
          context,
          event,
          nextState: applied.state,
          outcome: callbacks?.analytics,
          priorState: applied.priorState,
        });
      }
      const next: GuestGuidedOnboardingRecord = {
        revision: current.revision + 1,
        state: serializeOnboardingState(applied.state),
      };
      writeGuestGuidedOnboardingRecord(next);
      setStored(next);
      callbacks?.onSettled?.();
      if (applied.state.phase === OnboardingPhase.DashboardAvailable) {
        onDashboardAvailable();
      }
    },
    [
      analysisStarted,
      captureTransition,
      onDashboardAvailable,
      organizationAwaiting,
      syncConsentRecorded,
    ]
  );

  if (!active || latch === undefined) {
    return;
  }
  return {
    isLoading: false,
    postTransition,
    snapshot,
    ...(organizationAwaiting && pendingUserId
      ? { awaitingOrganization: true }
      : {}),
  };
}

function serverContextForGuestRun(
  tourCompleted: boolean,
  accountMethod: AuthMethod | null | undefined,
  organizationAwaiting: boolean,
  pendingUserId: string | undefined
) {
  const guestContext = guestServerOnboardingContext(tourCompleted);
  if (!(organizationAwaiting && pendingUserId)) {
    return guestContext;
  }
  return {
    ...guestContext,
    accountProvider: accountMethod
      ? createAccountEstablishedEvent(accountMethod).provider
      : null,
    accountStatus: AccountStatus.Established,
  };
}

const FIRST_RUN_RECORD: GuestGuidedOnboardingRecord = {
  revision: 0,
  state: serializeOnboardingState(createInitialOnboardingState()),
};

const RETURNING_GUEST_RECORD: GuestGuidedOnboardingRecord = {
  revision: 0,
  state: serializeOnboardingState({
    ...createInitialOnboardingState(),
    phase: OnboardingPhase.DashboardAvailable,
  }),
};

function applyGuestEvent(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): {
  priorState: OnboardingMachineState;
  state: OnboardingMachineState;
} | null {
  const settled =
    event.type === OnboardingEvent.ResumePendingStep
      ? settleGuestRunToReady(state, context)
      : { state, status: "moved" as const };
  if (settled.status !== "moved") {
    return null;
  }
  const result = transitionOnboarding(settled.state, event, context);
  return result.status === "moved"
    ? { priorState: settled.state, state: result.state }
    : null;
}

function readGuestTourCompleted(): boolean {
  return readDashboardTourRecord() === DashboardTourRecord.Dismissed;
}

function isAmbientDashboardEntry(
  snapshot: GuidedOnboardingSnapshot,
  event: OnboardingEventInput
): boolean {
  return (
    event.type === OnboardingEvent.DashboardEntered &&
    snapshot.restoreOutcome === OnboardingRestoreOutcome.Absent
  );
}
