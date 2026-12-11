import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { isFinalChunkDelivery } from "./chunk-revision-gating";
import type { AgentSessionUpsertTx } from "./records";

export const ACTIVITY_TILING_STRIPPED_EVENT =
  "agent_session_activity_tiling_stripped";

export function resolveActivityTilingStripPatch(
  session: SyncedAgentSession,
  watermarkAllowsWrite = true
): { activitySegmentRowsStripped?: boolean } {
  return watermarkAllowsWrite && session.activitySegmentRowsStripped === true
    ? { activitySegmentRowsStripped: true }
    : {};
}

export function shouldClearRecordedTilingStrip(
  input: Readonly<{
    recordedStripped: boolean | null | undefined;
    activityTilingPersisted: boolean;
  }>
): boolean {
  return input.recordedStripped === true && input.activityTilingPersisted;
}

export async function clearRecordedTilingStripIfRepaired(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    artifactId: string;
    recordedStripped: boolean | null | undefined;
    activityTilingPersisted: boolean;
    watermarkAllowsWrite: boolean;
  }>
): Promise<void> {
  if (!(input.watermarkAllowsWrite && shouldClearRecordedTilingStrip(input))) {
    return;
  }
  await tx.sessionDetail.update({
    where: { artifactId: input.artifactId },
    data: { activitySegmentRowsStripped: false },
    select: { artifactId: true },
  });
}

export function countStrippedTilings(
  sessions: readonly SyncedAgentSession[],
  committedSessionIds: readonly string[]
): number {
  if (committedSessionIds.length === 0) {
    return 0;
  }
  const committed = new Set(committedSessionIds);
  return sessions.filter(
    (session) =>
      session.activitySegmentRowsStripped === true &&
      committed.has(session.externalSessionId) &&
      isFinalChunkDelivery(session.chunk)
  ).length;
}

type StrippedTilingScope = {
  organizationId: string;
  computeTargetId: string;
};

const KEY_DELIMITER = "|";

export const activityTilingStrippedThrottle =
  new FixedWindowEmissionThrottle<StrippedTilingScope>({
    onFlush: (scope, occurrences, cause) =>
      emitStrippedTilingRollup(scope, occurrences, cause),
  });

export function reportStrippedTilings(
  context: Readonly<StrippedTilingScope>,
  strippedSessionCount: number
): void {
  if (strippedSessionCount <= 0) {
    return;
  }
  const scope: StrippedTilingScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    const decision = activityTilingStrippedThrottle.record(
      buildStrippedTilingKey(scope),
      scope,
      Date.now()
    );
    if (decision.flushedSuppressedCount > 0) {
      emitStrippedTilingRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn(ACTIVITY_TILING_STRIPPED_EVENT, {
        ...scope,
        strippedSessionCount,
        occurrences: 1,
      });
    }
  } catch (error) {
    log.warn("[agent-sessions] Failed to report a stripped activity tiling", {
      event: ACTIVITY_TILING_STRIPPED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function buildStrippedTilingKey(scope: StrippedTilingScope): string {
  return [scope.organizationId, scope.computeTargetId].join(KEY_DELIMITER);
}

function emitStrippedTilingRollup(
  scope: StrippedTilingScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(ACTIVITY_TILING_STRIPPED_EVENT, {
    ...scope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
