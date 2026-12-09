import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { describe, expect, it } from "vitest";
import { bulkTagUndoCalls } from "../bulk-tag-completion";
import { BulkTagMutation } from "../bulk-tag-mutation";

const TAG = { id: "tag-a", label: "backend" };

function artifactIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `artifact-${index}`);
}

describe("bulk tag Undo calls", () => {
  it("rebuilds the removed tag in one batch call up to the batch limit", () => {
    const ids = artifactIds(BATCH_MUTATION_ENTITY_LIMIT);

    expect(
      bulkTagUndoCalls({
        operation: BulkTagMutation.Remove,
        tag: TAG,
        appliedArtifactIds: ids,
        changedArtifactIds: ids,
      })
    ).toHaveLength(1);
  });

  it("offers no Remove Tag Undo past the batch limit", () => {
    const ids = artifactIds(BATCH_MUTATION_ENTITY_LIMIT + 1);

    expect(
      bulkTagUndoCalls({
        operation: BulkTagMutation.Remove,
        tag: TAG,
        appliedArtifactIds: ids,
        changedArtifactIds: ids,
      })
    ).toBeUndefined();
  });

  it("offers no Undo when the changed set is unknown or empty", () => {
    const ids = artifactIds(2);

    expect(
      bulkTagUndoCalls({
        operation: BulkTagMutation.Add,
        tag: TAG,
        appliedArtifactIds: ids,
        changedArtifactIds: undefined,
      })
    ).toBeUndefined();
    expect(
      bulkTagUndoCalls({
        operation: BulkTagMutation.Remove,
        tag: TAG,
        appliedArtifactIds: ids,
        changedArtifactIds: [],
      })
    ).toBeUndefined();
  });
});
