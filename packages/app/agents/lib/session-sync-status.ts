import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  AgentSessionCloudSyncState,
  type DeadLetteredCloudSyncState,
} from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { TRANSCRIPT_DISPOSITION_LABELS } from "@repo/app/agents/lib/transcript-disposition-labels";
import {
  ensureDate,
  formatRelativeTime,
} from "@repo/app/shared/lib/date-utils";
import type { Tone } from "@repo/design-system/components/ui/types";

export type SessionSyncStatus = {
  dispositionLabel: string | null;
  freshnessLabel: string | null;
  valueLabel: string | null;
  tone: SessionSyncTone | null;
  attention: boolean;
};

export type SessionSyncTone = Tone;

const TRANSCRIPT_DISPOSITION_TONES: Record<
  TranscriptDisposition,
  SessionSyncTone
> = {
  [TranscriptDisposition.Synced]: "success",
  [TranscriptDisposition.Stale]: "warning",
  [TranscriptDisposition.Syncing]: "info",
  [TranscriptDisposition.FailedTransient]: "danger",
  [TranscriptDisposition.FailedPermanent]: "danger",
  [TranscriptDisposition.NeverExpected]: "muted",
};

export function getTranscriptDispositionTone(
  disposition: TranscriptDisposition
): SessionSyncTone | null {
  return TRANSCRIPT_DISPOSITION_TONES[disposition] ?? null;
}

const TRANSCRIPT_DISPOSITION_ATTENTION: Record<TranscriptDisposition, boolean> =
  {
    [TranscriptDisposition.Synced]: false,
    [TranscriptDisposition.Stale]: true,
    [TranscriptDisposition.Syncing]: true,
    [TranscriptDisposition.FailedTransient]: true,
    [TranscriptDisposition.FailedPermanent]: true,
    [TranscriptDisposition.NeverExpected]: false,
  };

export function isAttentionDisposition(
  disposition: TranscriptDisposition
): boolean {
  return TRANSCRIPT_DISPOSITION_ATTENTION[disposition] ?? false;
}

export function getTranscriptDispositionLabel(
  disposition: TranscriptDisposition
): string | null {
  return TRANSCRIPT_DISPOSITION_LABELS[disposition] ?? null;
}

export function getSessionSyncStatus(
  session: Pick<
    AgentSessionDetail,
    "transcriptDisposition" | "transcriptDispositionReason" | "lastSyncedAt"
  > &
    Partial<Pick<AgentSessionDetail, "cloudSyncState">>,
  options: { now?: Date | number } = {}
): SessionSyncStatus {
  const { dispositionLabel, tone, attention } =
    resolveDeadLetterPresentation(session.cloudSyncState) ??
    resolveDispositionPresentation(
      session.transcriptDisposition,
      session.transcriptDispositionReason
    );

  const syncedAt = ensureDate(session.lastSyncedAt);
  const freshnessLabel =
    syncedAt && Number.isFinite(syncedAt.getTime())
      ? `Last synced ${formatRelativeTime(syncedAt, { now: options.now })}`
      : null;

  const parts = [dispositionLabel, freshnessLabel].filter(
    (part): part is string => part !== null
  );
  const valueLabel = parts.length > 0 ? parts.join(" · ") : null;

  return { dispositionLabel, freshnessLabel, valueLabel, tone, attention };
}

export function isTranscriptUploadPaused(
  disposition: TranscriptDisposition | undefined,
  reason: TranscriptSkipReason | undefined
): boolean {
  return (
    disposition === TranscriptDisposition.FailedTransient &&
    reason === TranscriptSkipReason.EnvironmentUnavailable
  );
}

const TRANSCRIPT_UPLOAD_PAUSED_PRESENTATION: DispositionPresentation = {
  dispositionLabel: "Upload paused",
  tone: "warning",
  attention: true,
};

type DispositionPresentation = Pick<
  SessionSyncStatus,
  "dispositionLabel" | "tone" | "attention"
>;

function resolveDispositionPresentation(
  disposition: TranscriptDisposition | undefined,
  reason: TranscriptSkipReason | undefined
): DispositionPresentation {
  if (disposition === undefined) {
    return { dispositionLabel: null, tone: null, attention: false };
  }
  if (isTranscriptUploadPaused(disposition, reason)) {
    return TRANSCRIPT_UPLOAD_PAUSED_PRESENTATION;
  }
  return {
    dispositionLabel: getTranscriptDispositionLabel(disposition),
    tone: getTranscriptDispositionTone(disposition),
    attention: isAttentionDisposition(disposition),
  };
}

const DEAD_LETTERED_PRESENTATION: Record<
  DeadLetteredCloudSyncState,
  DispositionPresentation
> = {
  [AgentSessionCloudSyncState.DeadLetter]: {
    dispositionLabel: "Dead letter",
    tone: "warning",
    attention: true,
  },
  [AgentSessionCloudSyncState.Abandoned]: {
    dispositionLabel: "Abandoned",
    tone: "danger",
    attention: true,
  },
};

function resolveDeadLetterPresentation(
  cloudSyncState: AgentSessionCloudSyncState | undefined
): DispositionPresentation | null {
  if (
    cloudSyncState === AgentSessionCloudSyncState.DeadLetter ||
    cloudSyncState === AgentSessionCloudSyncState.Abandoned
  ) {
    return DEAD_LETTERED_PRESENTATION[cloudSyncState];
  }
  return null;
}
