import "server-only";

import { locPerDollarFromLines } from "@repo/api/src/utils/loc-per-dollar";
import {
  isPenseroPointsPerDollarEnabled,
  readCohortPenseroNumerator,
} from "@/app/branches/branch-pensero-numerator";
import type { DeliveryPointWindow } from "@/lib/delivery-points/delivery-point-attribution";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";

export async function readSessionsPenseroPointsPerDollar(
  identity: FeatureFlagIdentity,
  organizationId: string,
  branchArtifactIds: readonly string[],
  costUsd: number,
  window?: DeliveryPointWindow
): Promise<number | null> {
  const numerator = await readCohortPenseroNumerator(
    identity,
    organizationId,
    branchArtifactIds,
    window
  );
  if (numerator === null) {
    return null;
  }
  return locPerDollarFromLines(numerator.points, costUsd);
}

export type SessionsPenseroPointsReader = (
  branchArtifactIds: readonly string[],
  costUsd: number
) => Promise<number | null>;

export async function sessionsPenseroPointsReader(
  identity: FeatureFlagIdentity,
  organizationId: string,
  window?: DeliveryPointWindow
): Promise<SessionsPenseroPointsReader | undefined> {
  if (!(await isPenseroPointsPerDollarEnabled(identity))) {
    return undefined;
  }
  return (branchArtifactIds, costUsd) =>
    readSessionsPenseroPointsPerDollar(
      identity,
      organizationId,
      branchArtifactIds,
      costUsd,
      window
    );
}
