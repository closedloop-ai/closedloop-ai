import { z } from "zod";

export const SessionMeshCollisionOutcome = {
  Realized: "realized",
  Avoided: "avoided",
  Deferred: "deferred",
  Unknown: "unknown",
} as const;
export type SessionMeshCollisionOutcome =
  (typeof SessionMeshCollisionOutcome)[keyof typeof SessionMeshCollisionOutcome];

export const SESSION_MESH_COLLISION_OUTCOME = Object.values(
  SessionMeshCollisionOutcome
);

export const sessionMeshCollisionEvidenceValidator = z.object({
  path: z.string().trim().min(1).max(1000),
  intentBeforeDelivery: z.boolean(),
  editedDuringClaim: z.boolean(),
  editedAfterClaim: z.boolean(),
});
export type SessionMeshCollisionEvidence = z.infer<
  typeof sessionMeshCollisionEvidenceValidator
>;

export function classifySessionMeshCollision(
  evidence: SessionMeshCollisionEvidence
): SessionMeshCollisionOutcome {
  if (evidence.editedDuringClaim) {
    return SessionMeshCollisionOutcome.Realized;
  }
  if (!evidence.intentBeforeDelivery) {
    return SessionMeshCollisionOutcome.Unknown;
  }
  if (evidence.editedAfterClaim) {
    return SessionMeshCollisionOutcome.Deferred;
  }
  return SessionMeshCollisionOutcome.Avoided;
}

export const sessionMeshCollisionTotalsValidator = z.object({
  detected: z.number().int().nonnegative(),
  realized: z.number().int().nonnegative(),
  avoided: z.number().int().nonnegative(),
  deferred: z.number().int().nonnegative(),
  unknown: z.number().int().nonnegative(),
});
export type SessionMeshCollisionTotals = z.infer<
  typeof sessionMeshCollisionTotalsValidator
>;

export function sessionMeshAvoidanceRate(
  totals: SessionMeshCollisionTotals
): number | null {
  const judged = totals.avoided + totals.realized;
  if (!(Number.isFinite(judged) && judged > 0)) {
    return null;
  }
  const rate = totals.avoided / judged;
  return Number.isFinite(rate) ? rate : null;
}
