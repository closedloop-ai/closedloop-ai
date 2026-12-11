import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { INDEX_KEY_PROJECTED_METRIC } from "@/lib/index-key-projection";
import {
  IndexKeyProjectionEmissionGate,
  IndexKeyProjectionReason,
} from "@/lib/index-key-projection-telemetry";
import type { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";

export const SESSION_BATCH_INDEX_KEY_PROJECTED_EVENT =
  "desktop_session_batch_index_key_projected";

export const SESSION_BATCH_INDEX_KEY_PROJECTED_MESSAGE =
  "Projected desktop agent session index keys";

export type SessionBatchIndexKeyScope = {
  organizationId: string;
  computeTargetId: string;
};

export const sessionBatchIndexKeyProjectionGate =
  new IndexKeyProjectionEmissionGate({
    reason: IndexKeyProjectionReason.SessionBatch,
    onRollup: (scope, occurrences, flushedBy) =>
      emitSessionBatchIndexKeyRollup(scope, occurrences, flushedBy),
  });

export function reportSessionBatchIndexKeyProjections(
  context: Readonly<SessionBatchIndexKeyScope>,
  projectedCount: number
): void {
  if (projectedCount === 0) {
    return;
  }
  const scope: SessionBatchIndexKeyScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    if (!sessionBatchIndexKeyProjectionGate.record(scope, Date.now())) {
      return;
    }
    log.warn(SESSION_BATCH_INDEX_KEY_PROJECTED_MESSAGE, {
      ...scope,
      event: SESSION_BATCH_INDEX_KEY_PROJECTED_EVENT,
      projectedCount,
      occurrences: 1,
    });
    emitTelemetryMetric({
      metric: INDEX_KEY_PROJECTED_METRIC,
      organizationId: scope.organizationId,
      computeTargetId: scope.computeTargetId,
      count: projectedCount,
    });
  } catch (error) {
    log.warn("[agent-sessions] Failed to report projected index keys", {
      event: SESSION_BATCH_INDEX_KEY_PROJECTED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function emitSessionBatchIndexKeyRollup(
  scope: { organizationId: string; computeTargetId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(SESSION_BATCH_INDEX_KEY_PROJECTED_MESSAGE, {
    ...scope,
    event: SESSION_BATCH_INDEX_KEY_PROJECTED_EVENT,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
