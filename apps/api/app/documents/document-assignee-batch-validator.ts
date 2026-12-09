import { z } from "zod";
import {
  batchDocumentIdsSchema,
  batchDocumentSelectionSchema,
  refineBatchSelectionArms,
} from "./validators";

export const batchUpdateAssigneeValidator = z
  .object({
    documentIds: batchDocumentIdsSchema.optional(),
    selection: batchDocumentSelectionSchema.optional(),
    assigneeId: z.uuid().nullable(),
  })
  .strict()
  .superRefine(refineBatchSelectionArms);
