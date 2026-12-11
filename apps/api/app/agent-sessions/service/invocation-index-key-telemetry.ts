import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { INDEX_KEY_PROJECTED_METRIC } from "@/lib/index-key-projection";
import {
  IndexKeyProjectionEmissionGate,
  IndexKeyProjectionReason,
} from "@/lib/index-key-projection-telemetry";
import type { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";

export const INVOCATION_INDEX_KEY_PROJECTED_EVENT =
  "desktop_invocation_index_key_projected";

export const INVOCATION_INDEX_KEY_PROJECTED_MESSAGE =
  "Projected agent component invocation index keys";

export type InvocationIndexKeyOrgScope = {
  organizationId: string;
};

export type InvocationIndexKeyScope = InvocationIndexKeyOrgScope & {
  computeTargetId: string;
};

export const invocationIndexKeyProjectionGate =
  new IndexKeyProjectionEmissionGate({
    reason: IndexKeyProjectionReason.Invocation,
    onRollup: (scope, occurrences, cause) =>
      emitInvocationIndexKeyRollup(scope, occurrences, cause),
  });

export type InvocationIndexKeyPartContext = InvocationIndexKeyScope & {
  externalSessionId: string;
  externalGenerationId: string;
  partIndex: number;
};

export function reportInvocationIndexKeyProjections(
  context: Readonly<InvocationIndexKeyPartContext>,
  projectedCount: number
): void {
  if (projectedCount === 0) {
    return;
  }
  const scope: InvocationIndexKeyScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    if (!invocationIndexKeyProjectionGate.record(scope, Date.now())) {
      return;
    }
    log.warn(INVOCATION_INDEX_KEY_PROJECTED_MESSAGE, {
      ...scope,
      event: INVOCATION_INDEX_KEY_PROJECTED_EVENT,
      externalSessionId: context.externalSessionId,
      externalGenerationId: context.externalGenerationId,
      partIndex: context.partIndex,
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
      event: INVOCATION_INDEX_KEY_PROJECTED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function emitInvocationIndexKeyRollup(
  scope: InvocationIndexKeyOrgScope & { computeTargetId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(INVOCATION_INDEX_KEY_PROJECTED_MESSAGE, {
    ...scope,
    event: INVOCATION_INDEX_KEY_PROJECTED_EVENT,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
