import { ARTIFACT_STATUS_ROOT_ORDER_FLAG_KEY } from "@repo/api/src/types/artifact-status-root-order-flag";
import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import { ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY } from "@repo/api/src/types/onboarding-sync-improvements-flag";
import { PENSERO_INTEGRATION_FLAG_KEY } from "@repo/api/src/types/pensero-integration-flag";
import { PENSERO_POINTS_PER_DOLLAR_FLAG_KEY } from "@repo/api/src/types/pensero-points-per-dollar-flag";
import { SESSION_MESH_V1_FEATURE_FLAG_KEY } from "@repo/api/src/types/session-mesh-flag";
import { TOKEN_CAPITALIZATION_REPORT_FLAG_KEY } from "@repo/api/src/types/token-capitalization-flag";
import { WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY } from "@repo/api/src/types/web-guided-onboarding-required-phases-flag";
import {
  defineGrantFlag,
  defineRestrictionFlag,
  type GrantFeatureFlag,
  type ServerFeatureFlag,
  ServerFeatureFlagKind,
} from "./server-feature-flag";
import {
  type GrantSuppression,
  suppressGrants,
} from "./server-feature-flag-suppression";

export const PENSERO_INTEGRATION_SERVER_FLAG = defineGrantFlag(
  PENSERO_INTEGRATION_FLAG_KEY
);

export const PENSERO_POINTS_PER_DOLLAR_SERVER_FLAG = defineGrantFlag(
  PENSERO_POINTS_PER_DOLLAR_FLAG_KEY
);

export const ATTRIBUTION_ENGINE_SERVER_FLAG = defineGrantFlag(
  ATTRIBUTION_ENGINE_FLAG_KEY
);

export const ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG = defineGrantFlag(
  ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY
);

export const ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG = defineGrantFlag(
  ARTIFACT_STATUS_ROOT_ORDER_FLAG_KEY
);

export const WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG =
  defineRestrictionFlag(WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY);

/**
 * ISS-14953, behind a flag by operator decision (Saffi Hingorani). ON ⇒ the Web
 * download step holds until a session has synced, a browser caller is held there
 * whatever host it claims, and an invitee into an organization with no synced
 * session reads the guided run's own completion; OFF ⇒ none of those. The same
 * key gates the client's "Failed sync" state (ISS-14790).
 *
 * RESTRICTION on the same terms as
 * {@link WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG}: it holds a reader
 * inside a blocking phase, so withholding it widens what is reachable.
 */
export const ONBOARDING_SYNC_IMPROVEMENTS_SERVER_FLAG = defineRestrictionFlag(
  ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY
);

export const SESSION_MESH_V1_SERVER_FLAG = defineGrantFlag(
  SESSION_MESH_V1_FEATURE_FLAG_KEY
);

export const DEV_MODE_SERVER_FLAG = defineGrantFlag(DEV_MODE_FLAG_KEY);

export const TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG = defineGrantFlag(
  TOKEN_CAPITALIZATION_REPORT_FLAG_KEY
);

export const SERVER_FEATURE_FLAGS = {
  sessionMeshV1: SESSION_MESH_V1_SERVER_FLAG,
  artifactStatusRootOrder: ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG,
  attributionEngine: ATTRIBUTION_ENGINE_SERVER_FLAG,
  attributionEvidencePolicy: ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG,
  devMode: DEV_MODE_SERVER_FLAG,
  onboardingSyncImprovements: ONBOARDING_SYNC_IMPROVEMENTS_SERVER_FLAG,
  penseroIntegration: PENSERO_INTEGRATION_SERVER_FLAG,
  penseroPointsPerDollar: PENSERO_POINTS_PER_DOLLAR_SERVER_FLAG,
  tokenCapitalizationReport: TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG,
  webGuidedOnboardingRequiredPhases:
    WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG,
} as const;

export type ServerFeatureFlagKey =
  (typeof SERVER_FEATURE_FLAGS)[keyof typeof SERVER_FEATURE_FLAGS]["key"];

export type RegisteredServerFeatureFlag =
  ServerFeatureFlag<ServerFeatureFlagKey>;

type RegisteredServerFeatureFlagEntry =
  (typeof SERVER_FEATURE_FLAGS)[keyof typeof SERVER_FEATURE_FLAGS];

export type RegisteredGrantFeatureFlag = Extract<
  RegisteredServerFeatureFlagEntry,
  GrantFeatureFlag
>;

export function listServerFeatureFlags(): readonly RegisteredServerFeatureFlag[] {
  return Object.values(SERVER_FEATURE_FLAGS);
}

export function suppressAllGrants(): GrantSuppression {
  const entries: readonly RegisteredServerFeatureFlagEntry[] =
    Object.values(SERVER_FEATURE_FLAGS);
  return suppressGrants(entries.filter(isRegisteredGrant));
}

export function grantSuppressionForKeys(
  keys: ReadonlySet<string>
): GrantSuppression {
  const entries: readonly RegisteredServerFeatureFlagEntry[] =
    Object.values(SERVER_FEATURE_FLAGS);
  return suppressGrants(
    entries.filter(isRegisteredGrant).filter((flag) => keys.has(flag.key))
  );
}

function isRegisteredGrant(
  flag: RegisteredServerFeatureFlagEntry
): flag is RegisteredGrantFeatureFlag {
  return flag.kind === ServerFeatureFlagKind.Grant;
}
