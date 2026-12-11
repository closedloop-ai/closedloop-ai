import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type {
  GuidedOnboardingSnapshot,
  GuidedOnboardingTransitionRequest,
} from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { Result, Status } from "@repo/api/src/types/result";
import { log } from "@repo/observability/log";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { OnboardingWrite } from "../onboarding-receipt";
import {
  FIRST_RUN_REVISION,
  guidedOnboardingAttemptStore,
  type OnboardingAttemptMarkers,
  type OnboardingAttemptRecord,
} from "./attempt-store";
import { refusedAtDownloadStep } from "./download-gate";
import { guidedOnboardingSnapshotService } from "./snapshot-service";

export const GuidedTransitionOutcome = {
  Accepted: "accepted",
  Replayed: "replayed",
} as const;
export type GuidedTransitionOutcome =
  (typeof GuidedTransitionOutcome)[keyof typeof GuidedTransitionOutcome];

export type GuidedTransitionRejectionStatus =
  | typeof Status.BadRequest
  | typeof Status.Conflict;

export type GuidedTransitionAcceptance = {
  outcome: GuidedTransitionOutcome;
  snapshot: GuidedOnboardingSnapshot | null;
};

export type GuidedTransitionRejection = {
  status: GuidedTransitionRejectionStatus;
  snapshot: GuidedOnboardingSnapshot | null;
};

export type GuidedTransitionResult = Result<
  GuidedTransitionAcceptance,
  GuidedTransitionRejection
>;

export type GuidedTransitionInput = {
  organizationId: string;
  userId: string;
  clerkUserId: string;
  command: GuidedOnboardingTransitionRequest;
  /**
   * The caller authenticated with a browser (Clerk) session. `command.host` is
   * the request body's word, so behind `onboarding-sync-improvements` a
   * browser's command is gated as Web whatever it claims (tamsinb, PR #10324).
   */
  browserSession?: boolean;
};

export const guidedOnboardingTransitionService = {
  async apply(
    request: GuidedTransitionInput,
    recordWrite?: RecordWriteInTransaction<OnboardingWrite>
  ): Promise<GuidedTransitionResult> {
    const { organizationId, userId, command } = request;

    if (!isCommandStateAcceptable(command)) {
      return Result.err({ status: Status.BadRequest, snapshot: null });
    }

    const existing = await guidedOnboardingAttemptStore.find(
      organizationId,
      userId
    );
    if (await refusedAtDownloadStep(request, existing)) {
      return Result.err({ status: Status.BadRequest, snapshot: null });
    }
    const markers = markersFor(command, existing);
    const write = {
      organizationId,
      userId,
      state: stateForWrite(command),
      commandId: command.commandId,
      markers,
    };

    if (existing === null) {
      if (command.revision !== FIRST_RUN_REVISION) {
        return await arbitrate(request);
      }
      const created = await guidedOnboardingAttemptStore.create(
        {
          ...write,
          experienceVariant: command.experienceVariant,
          host: command.host,
        },
        recordWrite
      );
      if (created !== null) {
        return await settle(GuidedTransitionOutcome.Accepted, request);
      }
      return await arbitrate(request);
    }

    const moved = await guidedOnboardingAttemptStore.compareAndSwap(
      { ...write, revision: command.revision },
      recordWrite
    );
    if (moved === 1) {
      return await settle(GuidedTransitionOutcome.Accepted, request);
    }
    return await arbitrate(request);
  },
};

function stateForWrite(
  command: GuidedOnboardingTransitionRequest
): GuidedOnboardingTransitionRequest["state"] {
  if (command.event.type !== OnboardingEvent.AccountEstablished) {
    return command.state;
  }
  return {
    ...command.state,
    accountProvider: command.event.provider,
  };
}

function isCommandStateAcceptable(
  command: GuidedOnboardingTransitionRequest
): boolean {
  return (
    restoreOnboardingState(command.state, command.host).outcome ===
    OnboardingRestoreOutcome.Restored
  );
}

async function arbitrate(
  request: GuidedTransitionInput
): Promise<GuidedTransitionResult> {
  const current = await guidedOnboardingAttemptStore.find(
    request.organizationId,
    request.userId
  );
  if (current?.lastCommandId === request.command.commandId) {
    return await settle(GuidedTransitionOutcome.Replayed, request);
  }
  return Result.err({
    status: Status.Conflict,
    snapshot: await composeSnapshot(request),
  });
}

async function settle(
  outcome: GuidedTransitionOutcome,
  request: GuidedTransitionInput
): Promise<GuidedTransitionResult> {
  return Result.ok({ outcome, snapshot: await composeSnapshot(request) });
}

async function composeSnapshot(
  request: GuidedTransitionInput
): Promise<GuidedOnboardingSnapshot | null> {
  try {
    return await guidedOnboardingSnapshotService.getSnapshot({
      organizationId: request.organizationId,
      userId: request.userId,
      clerkUserId: request.clerkUserId,
      host: request.command.host,
    });
  } catch (error) {
    log.error("Failed to compose the guided onboarding snapshot", {
      error,
      organizationId: request.organizationId,
      userId: request.userId,
      commandId: request.command.commandId,
      host: request.command.host,
    });
    return null;
  }
}

function markersFor(
  command: GuidedOnboardingTransitionRequest,
  existing: OnboardingAttemptRecord | null
): OnboardingAttemptMarkers {
  const now = new Date();
  const markers: OnboardingAttemptMarkers = {};
  if (
    command.event.type === OnboardingEvent.SkipAccount &&
    existing?.accountSkippedAt == null
  ) {
    markers.accountSkippedAt = now;
  }
  if (
    command.event.type === OnboardingEvent.DownloadDesktopApp &&
    existing?.desktopDownloadedAt == null
  ) {
    markers.desktopDownloadedAt = now;
  }
  if (
    command.event.type === OnboardingEvent.FinishTour &&
    existing?.tourCompletedAt == null
  ) {
    markers.tourCompletedAt = now;
  }
  if (
    command.state.phase === OnboardingPhase.Ready &&
    command.event.type !== OnboardingEvent.DeferTour &&
    existing?.completedAt == null
  ) {
    markers.completedAt = now;
  }
  return markers;
}
