import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaErrorCode,
  QUERY_CANCELED_SQLSTATE,
} from "@/lib/db-utils";
import type { UpsertSessionsContext } from "./records";
import { boundSampledIdentifier } from "./sampled-identifier";
import { SessionSyncMetric } from "./session-sync-metrics";

const TRANSACTION_TIMEOUT_ERROR_CODE = "P2028";

export function isSliceDeadlineFailure(error: unknown): boolean {
  const code = getPrismaErrorCode(error);
  if (code === TRANSACTION_TIMEOUT_ERROR_CODE) {
    return true;
  }
  return (
    code !== undefined &&
    UNMAPPED_DRIVER_ERROR_CODES.has(code) &&
    getPrismaDriverAdapterSqlState(error) === QUERY_CANCELED_SQLSTATE
  );
}

export function reportLegacyBatchDeadlineFailure(
  context: UpsertSessionsContext,
  error: unknown,
  externalSessionId: string
): void {
  if (!isSliceDeadlineFailure(error)) {
    return;
  }
  reportSessionIngestDeadlineExceeded(context, [externalSessionId]);
}

export function reportSessionIngestDeadlineExceeded(
  context: UpsertSessionsContext,
  externalSessionIds: readonly string[]
): void {
  if (externalSessionIds.length === 0) {
    return;
  }
  log.error("Desktop agent session exceeded its write deadline", {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    deadlineExceededSessionCount: externalSessionIds.length,
    externalSessionIds: externalSessionIds
      .slice(0, DEADLINE_SESSION_LOG_SAMPLE)
      .map(boundSampledIdentifier),
  });
  emitTelemetryMetric({
    metric: SessionSyncMetric.IngestSessionDeadlineExceeded,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: externalSessionIds.length,
  });
}

const DEADLINE_SESSION_LOG_SAMPLE = 5;

const UNMAPPED_DRIVER_ERROR_CODES: ReadonlySet<string> = new Set([
  "P2010",
  "P2039",
]);
