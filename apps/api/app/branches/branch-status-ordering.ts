import {
  type BranchStatusOrdering,
  branchStatusOrderingFor,
} from "@repo/api/src/types/branch-status-order";
import {
  evaluateFeatureFlagForAnyIdentity,
  type FeatureFlagIdentity,
  resolveDistinctIdsForIdentity,
} from "@/lib/feature-flag-identity";
import { ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";

const FLAG_LOG_KEY = "branches.status-ordering.flag-evaluation-failed";

export async function resolveBranchStatusOrdering(
  identity: FeatureFlagIdentity
): Promise<BranchStatusOrdering> {
  const enabled = await evaluateBranchStatusRootOrder(identity);
  return branchStatusOrderingFor(enabled === true);
}

export async function resolveServedBranchStatusOrderingName(
  identity: FeatureFlagIdentity
): Promise<string | undefined> {
  const enabled = await evaluateBranchStatusRootOrder(identity);
  return enabled === null ? undefined : branchStatusOrderingFor(enabled).name;
}

const HELD_ORDERING_TTL_MS = 60_000;
const HELD_ORDERING_MAX_PRINCIPALS = 5000;
const heldOrderingByPrincipal = new Map<
  string,
  { enabled: boolean; at: number }
>();

async function evaluateBranchStatusRootOrder(
  identity: FeatureFlagIdentity
): Promise<boolean | null> {
  const evaluated = await evaluateFeatureFlagForAnyIdentity(
    ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG,
    identity,
    FLAG_LOG_KEY
  );
  const principal = principalKey(identity);
  if (principal === null) {
    return evaluated;
  }
  if (evaluated === null) {
    return heldOrderingFor(principal);
  }
  holdOrderingFor(principal, evaluated);
  return evaluated;
}

function principalKey(identity: FeatureFlagIdentity): string | null {
  const [distinctId] = resolveDistinctIdsForIdentity(identity);
  return distinctId ?? null;
}

function heldOrderingFor(principal: string): boolean | null {
  const held = heldOrderingByPrincipal.get(principal);
  if (!held) {
    return null;
  }
  if (Date.now() - held.at > HELD_ORDERING_TTL_MS) {
    heldOrderingByPrincipal.delete(principal);
    return null;
  }
  return held.enabled;
}

function holdOrderingFor(principal: string, enabled: boolean): void {
  heldOrderingByPrincipal.delete(principal);
  heldOrderingByPrincipal.set(principal, { enabled, at: Date.now() });
  while (heldOrderingByPrincipal.size > HELD_ORDERING_MAX_PRINCIPALS) {
    const oldest = heldOrderingByPrincipal.keys().next();
    if (oldest.done) {
      return;
    }
    heldOrderingByPrincipal.delete(oldest.value);
  }
}

export function resetHeldBranchStatusOrderings(): void {
  heldOrderingByPrincipal.clear();
}
