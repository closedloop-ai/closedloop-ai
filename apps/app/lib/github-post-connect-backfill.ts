"use client";

export const MAX_CLAIMED_ORGS = 32;

let claimedOrgSlugs: ReadonlySet<string> = new Set<string>();
const listeners = new Set<() => void>();

function emitClaimChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePostConnectBackfillClaims(
  listener: () => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPostConnectBackfillClaims(): ReadonlySet<string> {
  return claimedOrgSlugs;
}

export function claimPostConnectBackfill(orgSlug: string): boolean {
  if (claimedOrgSlugs.has(orgSlug)) {
    return false;
  }
  const next = new Set(claimedOrgSlugs);
  next.add(orgSlug);
  if (next.size > MAX_CLAIMED_ORGS) {
    const oldest = next.values().next().value;
    if (oldest !== undefined) {
      next.delete(oldest);
    }
  }
  claimedOrgSlugs = next;
  emitClaimChange();
  return true;
}

export function resetPostConnectBackfillClaims(): void {
  claimedOrgSlugs = new Set<string>();
  emitClaimChange();
}
