import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import type { DegradedTimestampTally } from "./timestamp-floor";

export const COMPONENT_TIMESTAMP_DEGRADED_EVENT =
  "desktop_component_timestamp_degraded";

export const COMPONENT_TIMESTAMP_DEGRADED_MESSAGE =
  "Degraded desktop component timestamps below the Postgres floor";

export type DegradedComponentTimestampOrgScope = {
  organizationId: string;
};

export type DegradedComponentTimestampScope =
  DegradedComponentTimestampOrgScope & {
    computeTargetId: string;
  };

export const degradedComponentTimestampThrottle =
  new FixedWindowEmissionThrottle<DegradedComponentTimestampScope>({
    onFlush: (scope, occurrences, cause) =>
      emitDegradedComponentTimestampRollup(scope, occurrences, cause),
  });

export const DEGRADED_COMPONENT_TIMESTAMP_ORG_BUDGET = 10;

export const degradedComponentTimestampOrgBudget =
  new FixedWindowEmissionThrottle<DegradedComponentTimestampOrgScope>({
    maxPerWindow: DEGRADED_COMPONENT_TIMESTAMP_ORG_BUDGET,
    onFlush: (scope, occurrences, cause) =>
      emitDegradedComponentTimestampRollup(scope, occurrences, cause),
  });

export function reportDegradedComponentTimestamps(
  context: Readonly<DegradedComponentTimestampScope>,
  degraded: DegradedTimestampTally
): void {
  if (Object.keys(degraded).length === 0) {
    return;
  }
  const scope: DegradedComponentTimestampScope = {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
  };
  const orgScope: DegradedComponentTimestampOrgScope = {
    organizationId: context.organizationId,
  };
  try {
    const now = Date.now();
    const budget = degradedComponentTimestampOrgBudget.record(
      orgScope.organizationId,
      orgScope,
      now
    );
    if (budget.flushedSuppressedCount > 0) {
      emitDegradedComponentTimestampRollup(
        orgScope,
        budget.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (!budget.emit) {
      return;
    }
    const decision = degradedComponentTimestampThrottle.record(
      buildDegradedComponentTimestampKey(scope),
      scope,
      now
    );
    if (decision.flushedSuppressedCount > 0) {
      emitDegradedComponentTimestampRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn(COMPONENT_TIMESTAMP_DEGRADED_MESSAGE, {
        ...scope,
        event: COMPONENT_TIMESTAMP_DEGRADED_EVENT,
        degraded,
        occurrences: 1,
      });
    }
  } catch (error) {
    log.warn("[desktop-components] Failed to report degraded timestamps", {
      event: COMPONENT_TIMESTAMP_DEGRADED_EVENT,
      computeTargetId: scope.computeTargetId,
      error: parseError(error),
    });
  }
}

const KEY_DELIMITER = "|";

function buildDegradedComponentTimestampKey(
  scope: DegradedComponentTimestampScope
): string {
  return [scope.organizationId, scope.computeTargetId].join(KEY_DELIMITER);
}

function emitDegradedComponentTimestampRollup(
  scope: DegradedComponentTimestampOrgScope & { computeTargetId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(COMPONENT_TIMESTAMP_DEGRADED_MESSAGE, {
    ...scope,
    event: COMPONENT_TIMESTAMP_DEGRADED_EVENT,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
