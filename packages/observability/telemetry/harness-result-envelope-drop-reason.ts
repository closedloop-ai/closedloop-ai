import { z } from "zod";

export const HarnessResultEnvelopeDropReason = {
  CorruptPersistedRow: "corrupt_persisted_row",
} as const;

export type HarnessResultEnvelopeDropReason =
  (typeof HarnessResultEnvelopeDropReason)[keyof typeof HarnessResultEnvelopeDropReason];

export const harnessResultEnvelopesDroppedDiagnosticsSchema = z
  .object({
    reason: z.enum(Object.values(HarnessResultEnvelopeDropReason)),
    count: z.number().int().positive(),
  })
  .strip()
  .optional();
