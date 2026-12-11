import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { SessionSyncMetric } from "./session-sync-metrics";

type LegacyAckScope = {
  organizationId: string;
  computeTargetId: string;
};

const KEY_DELIMITER = "|";

export const legacyAckContractThrottle =
  new FixedWindowEmissionThrottle<LegacyAckScope>({
    onFlush: (scope, occurrences, cause) =>
      emitLegacyAckRollup(scope, occurrences, cause),
  });

export function reportRowLevelAckNotRequested(
  context: Readonly<LegacyAckScope>,
  rowLevelAck: boolean,
  sessionCount: number
): void {
  if (rowLevelAck) {
    return;
  }
  const scope: LegacyAckScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    const decision = legacyAckContractThrottle.record(
      buildLegacyAckKey(scope),
      scope,
      Date.now()
    );
    if (decision.flushedSuppressedCount > 0) {
      emitLegacyAckRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      emitTelemetryMetric({
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: scope.organizationId,
        computeTargetId: scope.computeTargetId,
        count: 1,
        sessionCount,
      });
    }
  } catch (error) {
    log.warn("[agent-sessions] Failed to report the legacy ack contract", {
      metric: SessionSyncMetric.RowLevelAckNotRequested,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function buildLegacyAckKey(scope: LegacyAckScope): string {
  return [scope.organizationId, scope.computeTargetId].join(KEY_DELIMITER);
}

function emitLegacyAckRollup(
  scope: LegacyAckScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  emitTelemetryMetric({
    metric: SessionSyncMetric.RowLevelAckNotRequested,
    organizationId: scope.organizationId,
    computeTargetId: scope.computeTargetId,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
