import { getAllFeatureFlagsForDistinctId } from "@repo/analytics/feature-flags";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { evaluateServerFeatureFlagForDistinctId } from "@/lib/feature-flags/server-feature-flag-evaluation";
import type { GrantSuppression } from "@/lib/feature-flags/server-feature-flag-suppression";
import type { RegisteredServerFeatureFlag } from "@/lib/feature-flags/server-feature-flags";

export type FeatureFlagIdentity = {
  userId: string;
  clerkUserId?: string | null;
};

export function resolveDistinctIdsForIdentity(
  identity: FeatureFlagIdentity
): string[] {
  const browserDistinctId = identity.clerkUserId;
  if (browserDistinctId) {
    return [browserDistinctId];
  }
  return identity.userId ? [identity.userId] : [];
}

/**
 * Fail-closed rollout check. Returns true only when an explicit `true` comes
 * back from the exact PostHog key for the principal's distinct id (see
 * {@link resolveDistinctIdsForIdentity}); unavailable, false, null, or a thrown
 * evaluation all resolve to false so a dark-launched feature stays unreachable
 * outside the flag.
 *
 * @param logKey - Structured-log event name emitted when flag evaluation throws.
 * @param suppression - ISS-7778: an optional blanket withholding. It can only
 *   ever contain GRANTS, so a restriction reaches PostHog whatever is passed.
 */
export async function isFeatureFlagEnabledForAnyIdentity(
  flag: RegisteredServerFeatureFlag,
  identity: FeatureFlagIdentity,
  logKey: string,
  suppression?: GrantSuppression
): Promise<boolean> {
  return (
    (await evaluateFeatureFlagForAnyIdentity(
      flag,
      identity,
      logKey,
      suppression
    )) === true
  );
}

/**
 * ISS-4556: the same rollout check as
 * {@link isFeatureFlagEnabledForAnyIdentity}, but reporting UNAVAILABLE
 * (`null`) distinctly from an evaluated `false`.
 *
 * The boolean wrapper above collapses the two, which is the right default for a
 * one-shot gate: an unreachable flag service must not open a dark-launched
 * feature. It is the wrong answer for a caller that needs several reads in one
 * page load to agree, because a transient outage on ONE of them silently
 * rewrites that read's cohort while its siblings keep the evaluated value. Such
 * a caller needs to see "could not evaluate" so it can hold its previous
 * decision instead of flipping.
 *
 * ISS-4556: UNAVAILABLE is now genuinely REACHABLE for the failure mode it was
 * built for. `isFeatureFlagEnabledForDistinctId` no longer folds posthog-node's
 * `undefined` — which is what a failed or unresolvable evaluation resolves to,
 * since it does not reject — into a definite `false`, so a PostHog outage reports
 * `null` here instead of masquerading as an evaluated OFF.
 *
 * @returns `true`/`false` when PostHog actually answered for the principal's
 *   distinct id, `null` when no evaluation was possible (the principal carries
 *   no id at all, no analytics client is configured, the client reported the
 *   flag unevaluated, or the evaluation threw).
 */
export async function evaluateFeatureFlagForAnyIdentity(
  flag: RegisteredServerFeatureFlag,
  identity: FeatureFlagIdentity,
  logKey: string,
  suppression?: GrantSuppression
): Promise<boolean | null> {
  let evaluated = false;
  for (const distinctId of resolveDistinctIdsForIdentity(identity)) {
    let result: boolean | null = null;
    try {
      result = await evaluateServerFeatureFlagForDistinctId(
        flag,
        distinctId,
        suppression
      );
    } catch (error) {
      log.warn(logKey, {
        featureFlagKey: flag.key,
        error: parseError(error),
      });
      continue;
    }
    if (result === true) {
      return true;
    }
    evaluated = evaluated || result !== null;
  }
  return evaluated ? false : null;
}

/**
 * ISS-8024: the WHOLE-ASSIGNMENT twin of
 * {@link evaluateFeatureFlagForAnyIdentity}, for a caller that needs every key
 * at once rather than one named key.
 *
 * Reads the assignment for the SAME distinct id the per-key check evaluates
 * (see {@link resolveDistinctIdsForIdentity}), so a desktop gate and a web gate
 * evaluated for the same person cannot disagree about which id decided them.
 *
 * ISS-8196 narrowed that resolver to at most ONE id, which retired this
 * function's cross-id merge: it landed (ISS-8024) while the resolver still
 * returned both ids and ORed them, and that OR was the second draw ISS-8196
 * removes. The merge shape is kept rather than flattened for the same reason
 * the per-key sibling keeps its loop — the no-id principal must fall through to
 * `null`, and the per-id failure isolation must survive.
 *
 * @returns the per-key verdict, or `null` when NO id produced an assignment (the
 *   principal carries no id at all, no analytics client is configured, or the
 *   read threw). `null` is UNKNOWN, not "all off"; a caller that renders from
 *   this must still fail closed.
 */
export async function getAllFeatureFlagsForAnyIdentity(
  identity: FeatureFlagIdentity,
  logKey: string
): Promise<Record<string, boolean> | null> {
  const distinctIds = resolveDistinctIdsForIdentity(identity);
  const settled = await Promise.allSettled(
    distinctIds.map((distinctId) => getAllFeatureFlagsForDistinctId(distinctId))
  );

  const merged: Record<string, boolean> = Object.create(null);
  let answered = false;

  for (const [index, outcome] of settled.entries()) {
    if (outcome.status === "rejected") {
      log.warn(logKey, {
        distinctIdKind: distinctIdKindOf(distinctIds[index], identity),
        error: parseError(outcome.reason),
      });
      continue;
    }
    if (!outcome.value) {
      continue;
    }
    answered = true;
    for (const [flag, enabled] of Object.entries(outcome.value)) {
      merged[flag] = merged[flag] === true || enabled;
    }
  }

  return answered ? { ...merged } : null;
}

export const DistinctIdKind = {
  Clerk: "clerk",
  Internal: "internal",
} as const;
export type DistinctIdKind =
  (typeof DistinctIdKind)[keyof typeof DistinctIdKind];

function distinctIdKindOf(
  distinctId: string | undefined,
  identity: FeatureFlagIdentity
): DistinctIdKind {
  return distinctId === identity.clerkUserId
    ? DistinctIdKind.Clerk
    : DistinctIdKind.Internal;
}
