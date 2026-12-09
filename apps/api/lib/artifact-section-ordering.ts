import { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import {
  evaluateFeatureFlagForAnyIdentity,
  type FeatureFlagIdentity,
} from "@/lib/feature-flag-identity";
import { ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";

const FLAG_LOG_KEY = "assigned_tree.section_ordering.flag_evaluation_failed";

export async function resolveArtifactSectionOrdering(
  identity: FeatureFlagIdentity
): Promise<ArtifactSectionOrdering> {
  const rootOrder = await evaluateFeatureFlagForAnyIdentity(
    ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG,
    identity,
    FLAG_LOG_KEY
  );
  if (rootOrder === true) {
    return ArtifactSectionOrdering.RootFirst;
  }

  return ArtifactSectionOrdering.Retained;
}
