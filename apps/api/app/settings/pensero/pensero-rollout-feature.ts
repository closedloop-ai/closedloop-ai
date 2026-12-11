import "server-only";

import {
  type FeatureFlagIdentity,
  isFeatureFlagEnabledForAnyIdentity,
} from "@/lib/feature-flag-identity";
import { PENSERO_INTEGRATION_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";

export function isPenseroIntegrationRolloutEnabled(
  identity: FeatureFlagIdentity
): Promise<boolean> {
  return isFeatureFlagEnabledForAnyIdentity(
    PENSERO_INTEGRATION_SERVER_FLAG,
    identity,
    "pensero_integration_feature_flag_unavailable"
  );
}
