import { reconcileCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-reconcile";
import {
  AgentSessionCloudSyncState,
  type DeadLetteredCloudSyncState,
} from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import {
  dispositionForTerminalSkipReason,
  type SessionTranscriptVerdict,
} from "@repo/api/src/types/transcript-terminal-skip-disposition";
import { TranscriptSyncStatus } from "../../shared/transcript-sync-status-contract.js";
import {
  type TranscriptMainBlobState,
  transcriptCursorMatchesComputeTarget,
} from "../transcript-sync/transcript-sync-types.js";

export function deriveLocalTranscriptVerdict(
  state: TranscriptMainBlobState,
  computeTargetId: string
): SessionTranscriptVerdict {
  if (state.status === TranscriptSyncStatus.Dead) {
    return {
      disposition: dispositionForTerminalSkipReason(state.terminalSkipReason),
      reason: state.terminalSkipReason,
    };
  }
  if (
    hasCloudReadableBytes(state, computeTargetId) ||
    hasCurrentTargetCloudAck(state, computeTargetId)
  ) {
    return { disposition: TranscriptDisposition.Synced, reason: null };
  }
  if (state.status === TranscriptSyncStatus.Failed) {
    return { disposition: TranscriptDisposition.FailedTransient, reason: null };
  }
  return { disposition: TranscriptDisposition.Syncing, reason: null };
}

export function buildLocalTranscriptVerdicts(
  states: TranscriptMainBlobState[],
  computeTargetId: string
): Map<string, SessionTranscriptVerdict> {
  const byId = new Map<string, SessionTranscriptVerdict>();
  for (const state of states) {
    byId.set(
      state.externalSessionId,
      deriveLocalTranscriptVerdict(state, computeTargetId)
    );
  }
  return byId;
}

export function buildLocalCloudSyncDisclosure(
  outbox: OutboxDisclosureInput,
  transcript: TranscriptDisclosureInput
): {
  cloudSyncState?: AgentSessionCloudSyncState;
  transcriptDisposition?: TranscriptDisposition;
  transcriptDispositionReason?: TranscriptSkipReason;
} {
  if (!outbox.known) {
    return {};
  }
  if (outbox.pending) {
    return { cloudSyncState: AgentSessionCloudSyncState.Pending };
  }
  if (outbox.deadLetter) {
    return {
      ...transcriptVerdictFields(transcript),
      cloudSyncState: outbox.deadLetter,
    };
  }
  if (!transcript.available) {
    return {};
  }
  return {
    cloudSyncState: reconcileCloudSyncState(transcript.verdict?.disposition),
    ...transcriptVerdictFields(transcript),
  };
}

function transcriptVerdictFields(transcript: TranscriptDisclosureInput): {
  transcriptDisposition?: TranscriptDisposition;
  transcriptDispositionReason?: TranscriptSkipReason;
} {
  const verdict = transcript.available ? transcript.verdict : undefined;
  return {
    ...(verdict ? { transcriptDisposition: verdict.disposition } : {}),
    ...(verdict?.reason ? { transcriptDispositionReason: verdict.reason } : {}),
  };
}

function hasCloudReadableBytes(
  state: TranscriptMainBlobState,
  computeTargetId: string
): boolean {
  if (state.syncedByteOffset <= 0) {
    return false;
  }
  return transcriptCursorMatchesComputeTarget(
    state.syncedComputeTargetId,
    computeTargetId
  );
}

function hasCurrentTargetCloudAck(
  state: TranscriptMainBlobState,
  computeTargetId: string
): boolean {
  return (
    state.cloudUploadedAt !== null &&
    state.cloudUploadedComputeTargetId === computeTargetId
  );
}

export const EMPTY_TRANSCRIPT_VERDICTS: ReadonlyMap<
  string,
  SessionTranscriptVerdict
> = new Map<string, SessionTranscriptVerdict>();

export type LoadTranscriptBlobStates = (
  externalSessionIds: string[]
) => Promise<TranscriptMainBlobState[]>;

export type TranscriptVerdictLookup =
  | { available: true; byId: ReadonlyMap<string, SessionTranscriptVerdict> }
  | { available: false };

export type OutboxDisclosureInput =
  | {
      known: true;
      pending: boolean;
      deadLetter?: DeadLetteredCloudSyncState;
    }
  | { known: false };
export type TranscriptDisclosureInput =
  | { available: true; verdict: SessionTranscriptVerdict | undefined }
  | { available: false };

export async function loadLocalTranscriptVerdicts(
  computeTargetId: string | null,
  loadTranscriptBlobStates: LoadTranscriptBlobStates | undefined,
  externalSessionIds: string[]
): Promise<TranscriptVerdictLookup> {
  if (
    !(computeTargetId && loadTranscriptBlobStates) ||
    externalSessionIds.length === 0
  ) {
    return { available: true, byId: EMPTY_TRANSCRIPT_VERDICTS };
  }
  try {
    const states = await loadTranscriptBlobStates(externalSessionIds);
    return {
      available: true,
      byId: buildLocalTranscriptVerdicts(states, computeTargetId),
    };
  } catch {
    return { available: false };
  }
}
