import {
  POSTGRES_INT4_MAX,
  POSTGRES_INT4_MIN,
} from "@closedloop-ai/loops-api/column-limits";
import { DocumentStatus } from "@repo/api/src/types/document";
import type { TransactionClient } from "@repo/database";
import { describe, expect, it } from "vitest";
import { computeNextSortOrder } from "@/app/documents/document-sort-order";
import {
  ARTIFACT_SORT_ORDER_MAX,
  updateDocumentValidator,
} from "@/app/documents/validators";

function parseSortOrder(sortOrder: unknown) {
  return updateDocumentValidator.safeParse({ sortOrder });
}

describe("updateDocumentValidator.sortOrder — int4 column bounds (ISS-9487)", () => {
  const inRange = [POSTGRES_INT4_MIN, -1, 0, 1, ARTIFACT_SORT_ORDER_MAX];

  const outOfRange = [
    ARTIFACT_SORT_ORDER_MAX + 1,
    POSTGRES_INT4_MAX,
    POSTGRES_INT4_MAX + 1,
    POSTGRES_INT4_MIN - 1,
    1e21,
    -1e21,
  ];

  const fractional = [1.5, -1.5, 0.1, ARTIFACT_SORT_ORDER_MAX - 0.5];

  it.each(inRange)("accepts %d", (sortOrder) => {
    expect(parseSortOrder(sortOrder).success).toBe(true);
  });

  it.each(outOfRange)("refuses %d, outside the column's range", (sortOrder) => {
    expect(parseSortOrder(sortOrder).success).toBe(false);
  });

  it.each(fractional)("refuses %d, not an integer", (sortOrder) => {
    expect(parseSortOrder(sortOrder).success).toBe(false);
  });

  it("refuses a non-finite magnitude arriving as a JSON literal", () => {
    const parsed = JSON.parse('{"sortOrder":1e400}') as { sortOrder: number };
    expect(parsed.sortOrder).toBe(Number.POSITIVE_INFINITY);
    expect(parseSortOrder(parsed.sortOrder).success).toBe(false);
  });

  it("leaves room for the next append above the highest rank it admits", async () => {
    expect(parseSortOrder(ARTIFACT_SORT_ORDER_MAX).success).toBe(true);
    const tx = {
      artifact: {
        aggregate: () =>
          Promise.resolve({ _max: { sortOrder: ARTIFACT_SORT_ORDER_MAX } }),
      },
    } as unknown as TransactionClient;

    const next = await computeNextSortOrder(tx, "org-1", "project-1");

    expect(next).toBeGreaterThan(ARTIFACT_SORT_ORDER_MAX);
    expect(next).toBeLessThanOrEqual(POSTGRES_INT4_MAX);
  });

  it("still accepts an explicit null, which clears the rank", () => {
    expect(parseSortOrder(null).success).toBe(true);
  });

  it("still accepts a body that omits the key entirely", () => {
    expect(
      updateDocumentValidator.safeParse({ status: DocumentStatus.Draft })
        .success
    ).toBe(true);
  });
});
