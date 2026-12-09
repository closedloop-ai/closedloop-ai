import { z } from "zod";

export const SessionMeshEvidenceArm = {
  Delivered: "delivered",
  Withheld: "withheld",
} as const;
export type SessionMeshEvidenceArm =
  (typeof SessionMeshEvidenceArm)[keyof typeof SessionMeshEvidenceArm];

export const SESSION_MESH_EVIDENCE_ARM = Object.values(SessionMeshEvidenceArm);

export const sessionMeshDeliveryEvidenceValidator = z.object({
  messageId: z.string().trim().min(1).max(500),
  arm: z.enum(SessionMeshEvidenceArm),
  subject: z.string().trim().min(1).max(1000),

  intentBeforeDelivery: z.boolean(),
  editedDuringClaim: z.boolean(),
  editedAfterClaim: z.boolean(),

  subjectAdopted: z.boolean().nullable(),
  abandonedInFlight: z.boolean().nullable(),
  convergenceTrips: z.number().int().nonnegative().nullable(),

  placeboAdopted: z.boolean().nullable(),
});
export type SessionMeshDeliveryEvidence = z.infer<
  typeof sessionMeshDeliveryEvidenceValidator
>;

export function sessionMeshTripsSavedBy(
  evidence: Pick<SessionMeshDeliveryEvidence, "convergenceTrips">,
  baselineTrips: number | null
): number | null {
  const { convergenceTrips } = evidence;
  if (convergenceTrips === null) {
    return null;
  }
  if (
    !(
      typeof baselineTrips === "number" &&
      Number.isFinite(baselineTrips) &&
      baselineTrips >= 0
    )
  ) {
    return null;
  }
  return Math.max(0, baselineTrips - convergenceTrips);
}

export const sessionMeshProxyTotalsValidator = z.object({
  observed: z.number().int().nonnegative(),
  subjectAdopted: z.number().int().nonnegative(),
  abandonedInFlight: z.number().int().nonnegative(),
  converged: z.number().int().nonnegative(),
  placeboAdopted: z.number().int().nonnegative(),
});
export type SessionMeshProxyTotals = z.infer<
  typeof sessionMeshProxyTotalsValidator
>;

export function sessionMeshAdoptionLift(
  totals: SessionMeshProxyTotals
): number | null {
  if (!(Number.isFinite(totals.observed) && totals.observed > 0)) {
    return null;
  }
  const lift =
    (totals.subjectAdopted - totals.placeboAdopted) / totals.observed;
  return Number.isFinite(lift) ? lift : null;
}
