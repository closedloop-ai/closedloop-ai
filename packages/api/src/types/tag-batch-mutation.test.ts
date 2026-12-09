import { describe, expect, it } from "vitest";
import {
  BatchItemAppliedOutcome,
  batchItemApplied,
  batchItemAppliedWithOutcome,
} from "./batch-mutation-result.ts";
import { tagBatchMutationResponseSchema } from "./tag-batch-mutation.ts";

describe("Add Tag per-item outcomes", () => {
  it("retains new and pre-existing membership outcomes alongside the insert count", () => {
    const wire = {
      results: [
        batchItemAppliedWithOutcome("first", BatchItemAppliedOutcome.Added),
        batchItemAppliedWithOutcome(
          "second",
          BatchItemAppliedOutcome.AlreadyPresent
        ),
      ],
      appliedCount: 1,
    };
    expect(tagBatchMutationResponseSchema.parse(wire)).toEqual(wire);
  });

  it.each([0, 2])(
    "rejects an insert count of %s that contradicts the outcomes",
    (appliedCount) => {
      expect(
        tagBatchMutationResponseSchema.safeParse({
          results: [
            batchItemAppliedWithOutcome("first", BatchItemAppliedOutcome.Added),
            batchItemAppliedWithOutcome(
              "second",
              BatchItemAppliedOutcome.AlreadyPresent
            ),
          ],
          appliedCount,
        }).success
      ).toBe(false);
    }
  );

  it("accepts older responses that omit outcomes and counts", () => {
    const wire = { results: [batchItemApplied("first")] };
    expect(tagBatchMutationResponseSchema.parse(wire)).toEqual(wire);
  });

  it("drops an unknown future outcome while preserving the count", () => {
    const parsed = tagBatchMutationResponseSchema.parse({
      results: [{ ...batchItemApplied("first"), outcome: "future_outcome" }],
      appliedCount: 0,
    });
    expect(parsed.results[0]).toMatchObject(batchItemApplied("first"));
    expect(parsed.results[0]).not.toHaveProperty("outcome", "future_outcome");
    expect(parsed.appliedCount).toBe(0);
  });
});
