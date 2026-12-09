import { z } from "zod";

export const ATTRIBUTION_EVIDENCE_RESEND_STORE_OP =
  "attributionEvidenceResend.run" as const;

export const ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP =
  "attributionEvidenceResend.pending" as const;

export const ATTRIBUTION_EVIDENCE_RESEND_GATE_MARGIN_MS = 60_000;

export const attributionEvidenceResendResultSchema = z.object({
  requeued: z.number().int().nonnegative(),
  sourceKeys: z.array(z.string()),
});

export type AttributionEvidenceResendResult = z.infer<
  typeof attributionEvidenceResendResultSchema
>;

export const attributionEvidenceResendPendingSchema = z.object({
  pending: z.number().int().nonnegative(),
});

export const ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP =
  "attributionEvidenceResend.recordDelivery" as const;
