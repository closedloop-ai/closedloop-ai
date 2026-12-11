import { RetiredFeatureFlag } from "@repo/api/src/types/retired-feature-flags";
import "server-only";

import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { evaluateAttributionEvidenceForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { getAllFeatureFlagsForAnyIdentity } from "@/lib/feature-flag-identity";
import {
  evaluateServerFeatureFlagForOrganization,
  localTrustedEnabledFlagKeys,
} from "@/lib/feature-flags/server-feature-flag-evaluation";
import { ATTRIBUTION_ENGINE_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { createMemoizedOrganizationFeatureFlagGate } from "@/lib/memoized-feature-flag-gate";
import { RETIRED_FEATURE_FLAG_ASSIGNMENTS } from "@/lib/retired-feature-flag-assignments";

const DESKTOP_FEATURE_FLAG_EVALUATION_FAILED =
  "desktop_feature_flag_evaluation_failed";

type DesktopFeatureFlagsServiceInput = {
  userId: string;
  clerkUserId: string | null;
  organizationId: string;
};

export const desktopFeatureFlagsService = {
  async get(
    input: DesktopFeatureFlagsServiceInput
  ): Promise<DesktopFeatureFlagAssignment> {
    const [flags, attributionEvidence, engine] = await Promise.all([
      getAllFeatureFlagsForAnyIdentity(
        { userId: input.userId, clerkUserId: input.clerkUserId },
        DESKTOP_FEATURE_FLAG_EVALUATION_FAILED
      ),
      evaluateAttributionEvidenceForOrganization(input.organizationId),
      engineGate.resolve(input.organizationId),
    ]);
    const orgVerdicts = [[ATTRIBUTION_ENGINE_FLAG_KEY, engine]] as const;
    const evaluated =
      attributionEvidence === null
        ? []
        : [String(ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY)];
    const assignments: Record<string, boolean> = {
      ...withOrganizationAttributionVerdict(flags ?? {}, attributionEvidence),
      ...Object.fromEntries(
        localTrustedEnabledFlagKeys().map((key) => [key, true])
      ),
      ...RETIRED_FEATURE_FLAG_ASSIGNMENTS,
    };
    for (const [key, verdict] of orgVerdicts) {
      Reflect.deleteProperty(assignments, key);
      if (verdict !== null) {
        assignments[key] = verdict;
        evaluated.push(key);
      }
    }
    return {
      userId: input.userId,
      resolved: true,
      flags: assignments,
      ...(evaluated.length > 0 && { organizationEvaluated: evaluated }),
    };
  },

  getAnonymous(nodeUuid: string): Promise<DesktopFeatureFlagAssignment> {
    return Promise.resolve({
      userId: nodeUuid,
      resolved: true,
      flags: { [RetiredFeatureFlag.DesktopSessionReplay]: true },
    });
  },
};

async function evaluateEngineForOrganization(organizationId: string) {
  try {
    const organization = await withDb((db) =>
      db.organization.findUnique({
        where: { id: organizationId },
        select: { clerkId: true },
      })
    );
    if (organization) {
      const verdict = await evaluateServerFeatureFlagForOrganization(
        ATTRIBUTION_ENGINE_SERVER_FLAG,
        organization.clerkId
      );
      if (verdict !== null) {
        return verdict;
      }
      log.warn(engineUnavailableLogKey, {
        status: "warn",
        organizationId,
        reason: "no-provider-verdict",
      });
    }
    return null;
  } catch (error) {
    log.warn(engineUnavailableLogKey, {
      status: "warn",
      organizationId,
      reason: "evaluation-failed",
      error: parseError(error),
    });
    return null;
  }
}

function withOrganizationAttributionVerdict(
  flags: Record<string, boolean>,
  verdict: boolean | null
): Record<string, boolean> {
  const { [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: _perPerson, ...rest } = flags;
  return verdict === null
    ? rest
    : { ...rest, [ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY]: verdict };
}

const engineUnavailableLogKey = "desktop_attribution_engine_flag_unavailable";
const engineGate = createMemoizedOrganizationFeatureFlagGate({
  flag: ATTRIBUTION_ENGINE_SERVER_FLAG,
  unavailableLogKey: engineUnavailableLogKey,
  ttlMs: 30_000,
  unavailableBackoffMs: 5000,
  maxEntries: 5000,
  allowExpiredLocalDecision: false,
  evaluate: evaluateEngineForOrganization,
});

export function clearAttributionEngineGateMemo(): void {
  engineGate.clear();
}
