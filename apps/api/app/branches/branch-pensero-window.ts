import "server-only";

import {
  type PenseroDateWindowQuery,
  penseroDeliveryWindow,
} from "@/lib/delivery-points/delivery-point-window";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import type { BranchPenseroNumerator } from "./branch-pensero-numerator";
import { cohortPenseroPointsReader } from "./branch-pensero-numerator";

export function cohortPenseroReaderForRequest(
  identity: FeatureFlagIdentity,
  organizationId: string,
  query: PenseroDateWindowQuery
): (
  branchArtifactIds: readonly string[]
) => Promise<BranchPenseroNumerator | null> {
  return cohortPenseroPointsReader(
    identity,
    organizationId,
    penseroDeliveryWindow(query)
  );
}
