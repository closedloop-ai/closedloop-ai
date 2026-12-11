import { ACTIVITY_SEGMENT_BACKFILL_STORE_OP } from "../../database/activity-segment-backfill-contract.js";
import {
  type ActivitySegmentBackfillResult,
  backfillChangedActivitySegmentProjection,
} from "./activity-segment-backfill.js";
import {
  type DbChangedWindow,
  notifyDbChanged,
} from "./backfill-runtime-window.js";

type ActivitySegmentBackfillRuntimeBoundaryOptions = {
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  shouldContinue: () => boolean;
  getWindow: () => DbChangedWindow | null;
};

export async function runActivitySegmentBackfillRuntimeBoundary(
  options: ActivitySegmentBackfillRuntimeBoundaryOptions
): Promise<ActivitySegmentBackfillResult | null> {
  const backfillSummary = (await options.invokeStoreOp(
    ACTIVITY_SEGMENT_BACKFILL_STORE_OP
  )) as ActivitySegmentBackfillResult;
  if (!options.shouldContinue()) {
    return null;
  }
  if (backfillChangedActivitySegmentProjection(backfillSummary)) {
    notifyDbChanged(options.getWindow());
  }
  return backfillSummary;
}
