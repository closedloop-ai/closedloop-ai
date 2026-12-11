import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { INDEX_KEY_PROJECTED_METRIC } from "@/lib/index-key-projection";
import {
  IndexKeyProjectionEmissionGate,
  IndexKeyProjectionReason,
} from "@/lib/index-key-projection-telemetry";
import type { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";

export const COMPONENT_INDEX_KEY_PROJECTED_EVENT =
  "desktop_component_index_key_projected";

export const COMPONENT_INDEX_KEY_PROJECTED_MESSAGE =
  "Projected desktop component index keys";

export type ComponentIndexKeyScope = {
  organizationId: string;
  computeTargetId: string;
};

export const componentIndexKeyProjectionGate =
  new IndexKeyProjectionEmissionGate({
    reason: IndexKeyProjectionReason.Component,
    onRollup: (scope, occurrences, flushedBy) =>
      emitComponentIndexKeyRollup(scope, occurrences, flushedBy),
  });

export function reportComponentIndexKeyProjections(
  context: Readonly<ComponentIndexKeyScope>,
  projectedCount: number
): void {
  if (projectedCount === 0) {
    return;
  }
  const scope: ComponentIndexKeyScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  try {
    if (!componentIndexKeyProjectionGate.record(scope, Date.now())) {
      return;
    }
    log.warn(COMPONENT_INDEX_KEY_PROJECTED_MESSAGE, {
      ...scope,
      event: COMPONENT_INDEX_KEY_PROJECTED_EVENT,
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
    log.warn("[desktop-components] Failed to report projected index keys", {
      event: COMPONENT_INDEX_KEY_PROJECTED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

function emitComponentIndexKeyRollup(
  scope: { organizationId: string; computeTargetId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(COMPONENT_INDEX_KEY_PROJECTED_MESSAGE, {
    ...scope,
    event: COMPONENT_INDEX_KEY_PROJECTED_EVENT,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
