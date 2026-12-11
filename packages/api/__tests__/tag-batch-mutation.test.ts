import { describe, expect, it } from "vitest";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "../src/types/batch-mutation-result";
import { tagBatchMutationResponseSchema } from "../src/types/tag-batch-mutation";

const results = [
  batchItemApplied("artifact-a"),
  batchItemApplied("artifact-b"),
];

describe("tag batch insert-count response boundary", () => {
  it("preserves older responses without a count and accepts real zero or two inserts", () => {
    expect(tagBatchMutationResponseSchema.parse({ results })).toEqual({
      results,
    });
    for (const appliedCount of [0, 2]) {
      expect(
        tagBatchMutationResponseSchema.parse({ results, appliedCount })
      ).toEqual({ results, appliedCount });
    }
  });

  it.each([
    -1,
    1.5,
    3,
    Number.MAX_SAFE_INTEGER + 1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "2",
  ])(
    "rejects an impossible insert count %s instead of publishing a plausible toast",
    (appliedCount) => {
      expect(
        tagBatchMutationResponseSchema.safeParse({ results, appliedCount })
          .success
      ).toBe(false);
    }
  );

  it("bounds inserts by distinct successful identities, not duplicate result rows", () => {
    expect(
      tagBatchMutationResponseSchema.safeParse({
        results: [results[0], results[0]],
        appliedCount: 2,
      }).success
    ).toBe(false);
  });

  it("does not count a contradictory success status carrying a failure code", () => {
    expect(
      tagBatchMutationResponseSchema.safeParse({
        results: [
          {
            ...batchItemFailed(
              "artifact-a",
              BatchItemFailureCode.OutcomeUnknown
            ),
            status: BATCH_ITEM_APPLIED_STATUS,
          },
        ],
        appliedCount: 1,
      }).success
    ).toBe(false);
  });
});
