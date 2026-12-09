import type { OnboardingAccountModes } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import { restoreOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  type KnownFlag,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition,
} from "@repo/app/onboarding/hooks/use-guided-onboarding";
import { isGuidedOnboardingTransportFailure } from "@repo/app/onboarding/lib/guided-onboarding-event-support";
import { createAccountEstablishedEventForProvider } from "@repo/app/onboarding/lib/guided-onboarding-events";
import {
  type GuidedOnboardingRun,
  snapshotQueryReadFailure,
} from "@repo/app/onboarding/lib/guided-onboarding-run";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearGuestGuidedOnboardingRecord,
  type GuestGuidedOnboardingRecord,
  readGuestGuidedOnboardingRecord,
} from "./guest-guided-onboarding-record";

export function useGuestGuidedOnboardingHandoff({
  accountMode,
  active,
  analysisStarted,
  onDashboardAvailable,
  organizationId,
  syncConsentRecorded,
  userId,
}: {
  accountMode: OnboardingAccountModes;

  active: boolean;

  analysisStarted: boolean;

  onDashboardAvailable: () => void;

  organizationId: string | null;

  syncConsentRecorded: KnownFlag;

  userId: string | null;
}): GuidedOnboardingRun | undefined {
  const [capture, setCapture] = useState<RecordCapture | null>(() =>
    active ? { record: readGuestGuidedOnboardingRecord() } : null
  );
  if (active && capture === null) {
    setCapture({
      record: readGuestGuidedOnboardingRecord(),
    });
  }
  const record = capture?.record ?? null;
  const [settled, setSettled] = useState(false);

  const [held, setHeld] = useState<HeldHandoff | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (!active) {
      setCapture(null);
      setSettled(false);
      startedRef.current = false;
    }
  }, [active]);
  const pending = active && record !== null && !settled;
  const identityKey = identityKeyFor(userId, organizationId);

  const serverRead = useGuidedOnboardingSnapshot(OnboardingHost.Desktop, {
    enabled: pending,
  });
  const server = serverRead.data;
  const { mutate } = useGuidedOnboardingTransition({
    analysisStarted,
    experienceVariant: WorkspaceExperience.V2,
    host: OnboardingHost.Desktop,
    syncConsentRecorded,
  });

  const postHeldTransition = useCallback<GuidedOnboardingRun["postTransition"]>(
    (snapshot, event, callbacks) => {
      mutate(
        { analytics: callbacks?.analytics, event, snapshot },
        {
          onSettled: callbacks?.onSettled,
          onSuccess: (next) => {
            clearGuestGuidedOnboardingRecord();
            setHeld(null);
            if (
              next !== null &&
              restoreOnboardingState(next.state, OnboardingHost.Desktop).state
                .phase === OnboardingPhase.DashboardAvailable
            ) {
              onDashboardAvailable();
            }
          },
          onError: (error) => {
            if (!isGuidedOnboardingTransportFailure(error)) {
              clearGuestGuidedOnboardingRecord();
              setHeld(null);
            }
          },
        }
      );
    },
    [mutate, onDashboardAvailable]
  );

  useEffect(() => {
    if (record === null || !pending || server === undefined) {
      return;
    }
    if (startedRef.current) {
      return;
    }
    startedRef.current = true;
    if (server.attemptId !== null) {
      clearGuestGuidedOnboardingRecord();
      setSettled(true);
      return;
    }
    const bootstrapOrganizationCreated =
      organizationId !== null &&
      record.state.phase === OnboardingPhase.CreateOrganization;
    const command = handoffCommand(
      server,
      record,
      bootstrapOrganizationCreated
    );
    mutate(
      {
        ...command,
        alreadyCaptured:
          bootstrapOrganizationCreated && localRunAdvancedPast(record),
        analytics: { accountMode },
      },
      {
        onSuccess: () => {
          clearGuestGuidedOnboardingRecord();
          setSettled(true);
        },
        onError: (error) => {
          if (isGuidedOnboardingTransportFailure(error)) {
            setHeld({ identityKey, snapshot: command.snapshot });
          }
          setSettled(true);
        },
      }
    );
  }, [
    accountMode,
    identityKey,
    mutate,
    organizationId,
    pending,
    record,
    server,
  ]);

  useEffect(() => {
    setHeld((current) =>
      current === null || current.identityKey === identityKey ? current : null
    );
  }, [identityKey]);

  if (held !== null && held.identityKey === identityKey) {
    return {
      isLoading: false,
      postTransition: postHeldTransition,
      snapshot: held.snapshot,
    };
  }
  if (!pending) {
    return;
  }
  return {
    isLoading: true,
    postTransition: noTransitionWhileHandingOff,
    // The host's own read is disabled while this run is supplied, so a failed
    // read reaches the reader only if the run carries it (ISS-14790). The host
    // decides whether to show it.
    readFailure: snapshotQueryReadFailure(serverRead),
    snapshot: null,
  };
}

function handoffCommand(
  server: GuidedOnboardingSnapshot,
  record: GuestGuidedOnboardingRecord,
  bootstrapOrganizationCreated: boolean
) {
  return {
    event: bootstrapOrganizationCreated
      ? { type: OnboardingEvent.OrganizationReady }
      : createAccountEstablishedEventForProvider(
          server.context.accountProvider
        ),
    snapshot: { ...server, state: record.state },
  };
}

function noTransitionWhileHandingOff(): void {
  return;
}

type RecordCapture = {
  record: GuestGuidedOnboardingRecord | null;
};

type HeldHandoff = {
  identityKey: string;
  snapshot: GuidedOnboardingSnapshot;
};

function identityKeyFor(
  userId: string | null,
  organizationId: string | null
): string {
  return `${userId ?? ""}\u0000${organizationId ?? ""}`;
}

function localRunAdvancedPast(captured: GuestGuidedOnboardingRecord): boolean {
  const current = readGuestGuidedOnboardingRecord();
  return current !== null && current.revision > captured.revision;
}
