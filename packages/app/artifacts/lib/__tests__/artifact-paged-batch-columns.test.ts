import { pagedBatchColumnEnabled } from "@repo/app/shared/lib/paged-list-source";
import { describe, expect, it } from "vitest";
import { ARTIFACT_PAGED_BATCH_COLUMNS } from "../artifact-paged-batch-columns";

describe("AC-3 artifact batch-column declarations", () => {
  it("reads board comment counts with list columns hidden but leaves Related Sessions hidden", () => {
    const hidden = new Set<string>();
    const interactions = ARTIFACT_PAGED_BATCH_COLUMNS[0];
    const related = ARTIFACT_PAGED_BATCH_COLUMNS[1];
    expect(interactions).toBeDefined();
    expect(related).toBeDefined();
    if (!(interactions && related)) {
      throw new Error("The artifact list must declare both batch reads");
    }
    expect(pagedBatchColumnEnabled(interactions, "list", hidden)).toBe(false);
    expect(pagedBatchColumnEnabled(interactions, "board", hidden)).toBe(true);
    expect(pagedBatchColumnEnabled(related, "board", hidden)).toBe(false);
    expect(
      pagedBatchColumnEnabled(interactions, "list", new Set(["comments"]))
    ).toBe(true);
  });
});
