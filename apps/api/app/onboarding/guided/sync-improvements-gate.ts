/**
 * @file sync-improvements-gate.ts
 * @description The per-viewer memo for the `onboarding-sync-improvements` gate
 * (ISS-14953, behind a flag by operator decision, Saffi Hingorani).
 *
 * Built like `required-phases-gate.ts`, and for its reasons: the gate decides a
 * BLOCKING sequence, and the snapshot a reader is shown and the transition that
 * is refused must come from the same answer, across the cold instances
 * `apps/api` runs on.
 */

import { createFeatureFlagDecisionStore } from "@/lib/feature-flag-decision-store";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import { ONBOARDING_SYNC_IMPROVEMENTS_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { createMemoizedFeatureFlagGate } from "@/lib/memoized-feature-flag-gate";

/** How long one viewer's evaluated decision is reused. */
const SYNC_IMPROVEMENTS_DECISION_TTL_MS = 30_000;

/** Re-arm window after an unanswered lookup; short, so a recovery is picked up. */
const SYNC_IMPROVEMENTS_UNAVAILABLE_BACKOFF_MS = 5000;

/** Per-viewer memo cap. Bounded growth (repo rule: no unbounded cache). */
const SYNC_IMPROVEMENTS_MAX_ENTRIES = 5000;

/** How long after its evaluation another instance may honor a decision. */
const SYNC_IMPROVEMENTS_SHARED_DECISION_TTL_MS = 900_000;

const syncImprovementsGate = createMemoizedFeatureFlagGate({
  flag: ONBOARDING_SYNC_IMPROVEMENTS_SERVER_FLAG,
  unavailableLogKey: `${ONBOARDING_SYNC_IMPROVEMENTS_SERVER_FLAG.key}_flag_unavailable`,
  ttlMs: SYNC_IMPROVEMENTS_DECISION_TTL_MS,
  unavailableBackoffMs: SYNC_IMPROVEMENTS_UNAVAILABLE_BACKOFF_MS,
  maxEntries: SYNC_IMPROVEMENTS_MAX_ENTRIES,
  sharedDecisionStore: createFeatureFlagDecisionStore(),
  sharedDecisionTtlMs: SYNC_IMPROVEMENTS_SHARED_DECISION_TTL_MS,
});

/**
 * Whether this viewer's guided run is held at the download step. An unanswered
 * lookup resolves `false`: no hold.
 */
export function resolveOnboardingSyncImprovements(
  identity: FeatureFlagIdentity,
  now: number = Date.now()
): Promise<boolean> {
  return syncImprovementsGate.resolve(identity, now);
}
