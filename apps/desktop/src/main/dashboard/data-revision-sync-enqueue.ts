import { AgentSessionSyncClass } from "../agent-sync/agent-session-sync-contract.js";
import { buildAgentSessionSyncSourceKey } from "../agent-sync/agent-session-sync-source.js";

export type DataRevisionOutboxEnqueue = (
  sourceKey: string,
  entries: { externalSessionId: string; syncClass: AgentSessionSyncClass }[]
) => void | Promise<void>;

export type RunDataRevisionSyncEnqueueInput = {
  changedSessionIds: readonly string[];
  capturedComputeTargetId: string | null;
  enqueueOutboxEntries: DataRevisionOutboxEnqueue | undefined;
  resolveLiveComputeTargetId: () => string | null;
  injectSyncBackfillIds:
    | ((ids: readonly string[], sourceKey: string | null) => void)
    | undefined;
  shouldContinue: () => boolean;
  log: (message: string) => void;
};

export async function runDataRevisionSyncEnqueueAndFeed(
  input: RunDataRevisionSyncEnqueueInput
): Promise<void> {
  const capturedSourceKey = input.capturedComputeTargetId
    ? buildAgentSessionSyncSourceKey(input.capturedComputeTargetId)
    : null;

  if (input.changedSessionIds.length === 0) {
    return;
  }
  const enqueueConfirmed = await enqueueRebuiltSessionsForSync(
    input,
    capturedSourceKey
  );
  if (!input.shouldContinue()) {
    return;
  }
  if (enqueueConfirmed) {
    input.injectSyncBackfillIds?.(input.changedSessionIds, capturedSourceKey);
  }
}

async function enqueueRebuiltSessionsForSync(
  input: RunDataRevisionSyncEnqueueInput,
  capturedSourceKey: string | null
): Promise<boolean> {
  const changedSessionIds = input.changedSessionIds;
  if (!(input.capturedComputeTargetId && capturedSourceKey)) {
    return false;
  }
  const enqueueOutboxEntries = input.enqueueOutboxEntries;
  if (!enqueueOutboxEntries) {
    return false;
  }
  const liveComputeTargetId = input.resolveLiveComputeTargetId();
  if (liveComputeTargetId !== input.capturedComputeTargetId) {
    input.log(
      `data-revision rebuild: compute target changed during the rebuild (captured ${input.capturedComputeTargetId}, live ${liveComputeTargetId ?? "null"}); skipping enqueue so the captured target retries next boot`
    );
    return false;
  }
  try {
    await Promise.resolve(
      enqueueOutboxEntries(
        capturedSourceKey,
        changedSessionIds.map((externalSessionId) => ({
          externalSessionId,
          syncClass: AgentSessionSyncClass.Backfill,
        }))
      )
    );
    return true;
  } catch (e: unknown) {
    input.log(
      `data-revision rebuild: failed to enqueue ${changedSessionIds.length} changed session(s) for sync: ${e instanceof Error ? e.message : String(e)}`
    );
    return false;
  }
}
