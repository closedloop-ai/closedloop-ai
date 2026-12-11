import type { BranchRow } from "@repo/api/src/types/branch";
import { countImpossibleBranchLastActiveInstants } from "@repo/lib/branches/branch-list-page";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT } from "./branch-last-active-cohort";

export const BranchLastActiveInvalidReason = {
  ImpossibleInstant: "impossible_last_active_instant",
} as const;
export type BranchLastActiveInvalidReason =
  (typeof BranchLastActiveInvalidReason)[keyof typeof BranchLastActiveInvalidReason];

export const BranchLastActiveScanScope = {
  Cohort: "cohort",

  Page: "page",
} as const;
export type BranchLastActiveScanScope =
  (typeof BranchLastActiveScanScope)[keyof typeof BranchLastActiveScanScope];

type InstantDetectionScope = {
  organizationId: string;
  scanScope: BranchLastActiveScanScope;
  reason: BranchLastActiveInvalidReason;
};

export function reportImpossibleBranchLastActiveInstants(input: {
  rows: readonly BranchRow[];
  nowIso: string;
  organizationId: string;
  scanScope: BranchLastActiveScanScope;
}): number {
  try {
    throttle.drainExpired(Date.now());
    const impossibleRowCount = countImpossibleBranchLastActiveInstants(
      input.rows,
      input.nowIso
    );
    if (impossibleRowCount > 0) {
      reportImpossibleInstants(input, impossibleRowCount);
    }
    return impossibleRowCount;
  } catch (error) {
    log.warn(
      "[branch-last-active-instant] Failed to report impossible instants",
      {
        event: BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT,
        organizationId: input.organizationId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return 0;
  }
}

function reportImpossibleInstants(
  input: {
    rows: readonly BranchRow[];
    organizationId: string;
    scanScope: BranchLastActiveScanScope;
  },
  impossibleRowCount: number
): void {
  const detectionScope: InstantDetectionScope = {
    organizationId: input.organizationId,
    scanScope: input.scanScope,
    reason: BranchLastActiveInvalidReason.ImpossibleInstant,
  };
  const decision = throttle.record(
    `${input.organizationId}${KEY_DELIMITER}${input.scanScope}`,
    detectionScope,
    Date.now()
  );
  if (decision.flushedSuppressedCount > 0) {
    emitAggregate(
      detectionScope,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }

  log.warn(BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT, {
    ...detectionScope,
    impossibleRowCount,
    scannedRowCount: input.rows.length,
    occurrences: 1,
  });
}

function emitAggregate(
  detectionScope: InstantDetectionScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(BRANCH_LAST_ACTIVE_COHORT_INVALID_EVENT, {
    ...detectionScope,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

const KEY_DELIMITER = "|";

const throttle = new FixedWindowEmissionThrottle<InstantDetectionScope>({
  onFlush: (detectionScope, suppressedCount, cause) =>
    emitAggregate(detectionScope, suppressedCount, cause),
});
