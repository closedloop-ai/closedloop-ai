import { z } from "zod";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
  type BatchMutationResponse,
  batchMutationResponseSchema,
} from "./batch-mutation-result.ts";

export const tagBatchMutationResponseSchema = batchMutationResponseSchema
  .extend({
    appliedCount: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
  })
  .superRefine((response, context) => {
    const appliedIds = new Set(
      response.results
        .filter(
          (result) =>
            result.status === BATCH_ITEM_APPLIED_STATUS &&
            result.code === undefined
        )
        .map((result) => result.id)
    );
    const addedIds = new Set(
      response.results
        .filter(
          (item) =>
            item.code === undefined &&
            item.outcome === BatchItemAppliedOutcome.Added
        )
        .map((item) => item.id)
    );
    const existingIds = new Set(
      response.results
        .filter(
          (item) =>
            item.code === undefined &&
            item.outcome === BatchItemAppliedOutcome.AlreadyPresent
        )
        .map((item) => item.id)
    );
    if (
      response.appliedCount !== undefined &&
      response.appliedCount > appliedIds.size
    ) {
      context.addIssue({
        code: "custom",
        path: ["appliedCount"],
        message: "Tag insert count exceeds successful targets",
      });
    }
    if (
      response.appliedCount !== undefined &&
      (response.appliedCount < addedIds.size ||
        response.appliedCount > appliedIds.size - existingIds.size)
    ) {
      context.addIssue({
        code: "custom",
        path: ["appliedCount"],
        message: "Tag insert count contradicts per-item outcomes",
      });
    }
  });
export type TagBatchMutationResponse = BatchMutationResponse &
  Pick<z.infer<typeof tagBatchMutationResponseSchema>, "appliedCount">;
