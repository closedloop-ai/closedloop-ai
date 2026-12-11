import "server-only";

import type { BranchLeadTimeActivity } from "@repo/api/src/types/branch";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { DeliveryPointWindow } from "@/lib/delivery-points/delivery-point-attribution";
import { penseroDeliveryWindow } from "@/lib/delivery-points/delivery-point-window";
import { earliestTimestamp, latestTimestamp } from "@/lib/iso-timestamp-bounds";
import { hasFailedPenseroBackfillDay } from "../cron/backfill-pensero-delivery/ledger";
import type {
  BranchPenseroAttributedPoints,
  BranchPenseroNumerator,
} from "./branch-pensero-numerator";

export async function withBranchFailedAcquisitionDay(
  numerator: BranchPenseroAttributedPoints | null | undefined,
  organizationId: string,
  activity: BranchLeadTimeActivity
): Promise<BranchPenseroNumerator | null> {
  if (!numerator) {
    return null;
  }
  return {
    ...numerator,
    hasFailedAcquisitionDay: await failedAcquisitionDay(
      organizationId,
      activityWindow(activity)
    ),
  };
}

function activityWindow({
  firstActivityT,
  lastActivityT,
}: BranchLeadTimeActivity): DeliveryPointWindow | undefined {
  if (firstActivityT === null || lastActivityT === null) {
    return penseroDeliveryWindow({
      startDate: firstActivityT,
      endDate: lastActivityT,
    });
  }
  return penseroDeliveryWindow({
    startDate: earliestTimestamp(firstActivityT, lastActivityT),
    endDate: latestTimestamp(firstActivityT, lastActivityT),
  });
}

export async function failedAcquisitionDay(
  organizationId: string,
  window?: DeliveryPointWindow
): Promise<boolean> {
  try {
    return await hasFailedPenseroBackfillDay(organizationId, window);
  } catch (error) {
    log.warn("pensero_failed_backfill_day_probe_failed", {
      organizationId,
      error: parseError(error),
    });
    return false;
  }
}
