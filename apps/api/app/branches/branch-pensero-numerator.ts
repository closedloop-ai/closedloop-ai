import "server-only";

import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  branchCorruptStoredShareRowCount,
  branchDeliveryPoints,
  branchUnresolvedRowCount,
  type DeliveryPointAttribution,
  type DeliveryPointWindow,
} from "@/lib/delivery-points/delivery-point-attribution";
import { readPenseroBranchDeliveryPoints } from "@/lib/delivery-points/delivery-point-read";
import {
  type FeatureFlagIdentity,
  isFeatureFlagEnabledForAnyIdentity,
} from "@/lib/feature-flag-identity";
import { PENSERO_POINTS_PER_DOLLAR_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { failedAcquisitionDay } from "./branch-pensero-failed-day";

export type BranchPenseroNumerator = {
  readonly points: number;
  readonly hasFailedAcquisitionDay: boolean;
  readonly hasAmbiguousPoints: boolean;
  readonly hasUnreadablePointValues: boolean;
};

export type BranchPenseroAttributedPoints = Omit<
  BranchPenseroNumerator,
  "hasFailedAcquisitionDay"
>;

export function branchPenseroNumerator(
  attribution: DeliveryPointAttribution | null,
  branchArtifactId: string
): BranchPenseroAttributedPoints | null {
  if (attribution === null) {
    return null;
  }
  const points = branchDeliveryPoints(attribution, branchArtifactId);
  if (points === null) {
    return null;
  }
  return {
    points: points.toNumber(),
    hasAmbiguousPoints:
      branchUnresolvedRowCount(attribution, branchArtifactId) > 0,
    hasUnreadablePointValues:
      branchCorruptStoredShareRowCount(attribution, branchArtifactId) > 0,
  };
}

export async function readBranchPenseroNumerator(
  identity: FeatureFlagIdentity,
  organizationId: string,
  branchArtifactId: string
): Promise<BranchPenseroAttributedPoints | null> {
  try {
    if (!(await isPenseroPointsPerDollarEnabled(identity))) {
      return null;
    }
    const attribution = await readPenseroBranchDeliveryPoints(
      identity,
      organizationId,
      [branchArtifactId]
    );
    return branchPenseroNumerator(attribution, branchArtifactId);
  } catch (error) {
    log.warn("branch_pensero_numerator_read_failed", {
      branchArtifactId,
      error: parseError(error),
    });
    return null;
  }
}

export async function readCohortPenseroNumerator(
  identity: FeatureFlagIdentity,
  organizationId: string,
  branchArtifactIds: readonly string[],
  window?: DeliveryPointWindow
): Promise<BranchPenseroNumerator | null> {
  if (branchArtifactIds.length === 0) {
    return null;
  }
  try {
    if (!(await isPenseroPointsPerDollarEnabled(identity))) {
      return null;
    }
    const attribution = await readPenseroBranchDeliveryPoints(
      identity,
      organizationId,
      branchArtifactIds,
      window
    );
    const points = attribution?.cohortPoints ?? null;
    if (points === null) {
      return null;
    }
    return {
      points: points.toNumber(),
      hasAmbiguousPoints:
        (attribution?.unattributed.cohortUnresolvedRowCount ?? 0) > 0,
      hasUnreadablePointValues:
        (attribution?.unattributed.cohortCorruptStoredShareRowCount ?? 0) > 0,
      hasFailedAcquisitionDay: await failedAcquisitionDay(
        organizationId,
        window
      ),
    };
  } catch (error) {
    log.warn("cohort_pensero_numerator_read_failed", {
      branchCount: branchArtifactIds.length,
      error: parseError(error),
    });
    return null;
  }
}

export function cohortPenseroPointsReader(
  identity: FeatureFlagIdentity,
  organizationId: string,
  window?: DeliveryPointWindow
): (
  branchArtifactIds: readonly string[]
) => Promise<BranchPenseroNumerator | null> {
  return (branchArtifactIds) =>
    readCohortPenseroNumerator(
      identity,
      organizationId,
      branchArtifactIds,
      window
    );
}

export function isPenseroPointsPerDollarEnabled(
  identity: FeatureFlagIdentity
): Promise<boolean> {
  return isFeatureFlagEnabledForAnyIdentity(
    PENSERO_POINTS_PER_DOLLAR_SERVER_FLAG,
    identity,
    "pensero_points_per_dollar_feature_flag_unavailable"
  );
}
