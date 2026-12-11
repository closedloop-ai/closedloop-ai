import type { ReadSessionDeadLetterState } from "../agent-sync/agent-session-dead-letter-sync-state.js";
import type { GetSharedAgentSessionsOptions } from "../session/shared-agent-sessions-api.js";
import type { TranscriptMainBlobState } from "../transcript-sync/transcript-sync-types.js";

export function resolveRebuildSyncComputeTargetId(options: {
  getSyncComputeTargetId?: () => string | null;
  getComputeTargetId?: () => string | null;
}): string | null {
  if (options.getSyncComputeTargetId) {
    return options.getSyncComputeTargetId() ?? null;
  }
  return options.getComputeTargetId?.() ?? null;
}

type TranscriptBlobStateReader = {
  transcriptSync?: {
    listMainBlobStates: (
      externalSessionIds: string[]
    ) => Promise<TranscriptMainBlobState[]>;
  } | null;
};

export function buildSharedAgentSessionsListOptions(
  agentDatabase: TranscriptBlobStateReader,
  options: {
    getSyncComputeTargetId?: () => string | null;
    getComputeTargetId?: () => string | null;
    readSessionDeadLetterState?: ReadSessionDeadLetterState;
  }
): GetSharedAgentSessionsOptions {
  return {
    computeTargetId: resolveRebuildSyncComputeTargetId(options),
    readSessionDeadLetterState: options.readSessionDeadLetterState,
    loadTranscriptBlobStates: (externalSessionIds) =>
      agentDatabase.transcriptSync?.listMainBlobStates(externalSessionIds) ??
      Promise.resolve([]),
  };
}
