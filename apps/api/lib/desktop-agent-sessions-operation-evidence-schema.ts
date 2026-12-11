import {
  type ParsedSessionOperationEvidence,
  sessionOperationEvidenceSchema,
} from "@repo/api/src/types/operation-claims-schema";
import { z } from "zod";

export const syncedOperationEvidenceSchema = z
  .preprocess((value) => {
    if (value === undefined) {
      return;
    }
    const parsed = sessionOperationEvidenceSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }, z.custom<ParsedSessionOperationEvidence>().optional())
  .optional();
