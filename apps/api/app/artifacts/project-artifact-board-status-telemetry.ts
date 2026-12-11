import "server-only";

import { log } from "@repo/observability/log";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaErrorCode,
  getPrismaRawQuerySqlState,
} from "@/lib/db-utils";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

type BoardStatusFailureScope = {
  organizationId: string;
  reason: string;
};

const ENRICHMENT_KIND = "board_branch_status";

export const boardStatusFailureThrottle =
  new FixedWindowEmissionThrottle<BoardStatusFailureScope>({
    onFlush: (scope, suppressedCount, flushedBy) =>
      emitBoardStatusFailureRollup(scope, suppressedCount, flushedBy),
  });

export function reportBoardStatusFailure(
  organizationId: string,
  projectId: string,
  error: unknown
): void {
  const scope = { organizationId, reason: boardStatusFailureReason(error) };
  const now = Date.now();
  try {
    boardStatusFailureThrottle.drainExpired(now);
    const decision = boardStatusFailureThrottle.record(
      JSON.stringify([scope.organizationId, scope.reason]),
      scope,
      now
    );
    if (decision.flushedSuppressedCount > 0) {
      emitBoardStatusFailureRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn("telemetry.enrichment_failed", {
        enrichmentKind: ENRICHMENT_KIND,
        errorClass:
          error instanceof Error ? error.constructor.name : "UnknownError",
        organizationId,
        projectId,
        reason: scope.reason,
        occurrences: 1,
      });
    }
  } catch {}
}

function emitBoardStatusFailureRollup(
  scope: BoardStatusFailureScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn("telemetry.enrichment_failed", {
    enrichmentKind: ENRICHMENT_KIND,
    organizationId: scope.organizationId,
    reason: scope.reason,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

function boardStatusFailureReason(error: unknown): string {
  return (
    getPrismaRawQuerySqlState(error) ??
    getPrismaDriverAdapterSqlState(error) ??
    getPrismaErrorCode(error) ??
    (error instanceof Error ? error.constructor.name : "UnknownError")
  );
}
