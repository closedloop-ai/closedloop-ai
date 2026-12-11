import { describe, expect, it } from "vitest";
import { artifactFilterKey } from "../artifact-filter-key";
import {
  type ArtifactFilters,
  initialArtifactFilters,
} from "../artifact-list-model";

function statuses(values: string[]): ArtifactFilters {
  return { ...initialArtifactFilters, statuses: values };
}

describe("artifactFilterKey", () => {
  it("ignores the order values were picked in", () => {
    expect(artifactFilterKey(statuses(["todo", "done"]), {}, {})).toBe(
      artifactFilterKey(statuses(["done", "todo"]), {}, {})
    );
  });

  it("treats a field filter with nothing selected as no field filter", () => {
    const filters = statuses(["todo"]);
    expect(
      artifactFilterKey(filters, { size: { selectedValues: [] } }, {})
    ).toBe(artifactFilterKey(filters, {}, {}));
    expect(
      artifactFilterKey(filters, {}, { owner: { selectedValues: [] } })
    ).toBe(artifactFilterKey(filters, {}, {}));
  });

  it("still tells different filters apart", () => {
    expect(artifactFilterKey(statuses(["todo"]), {}, {})).not.toBe(
      artifactFilterKey(statuses(["done"]), {}, {})
    );
    expect(
      artifactFilterKey(
        statuses(["todo"]),
        { size: { selectedValues: ["s"] } },
        {}
      )
    ).not.toBe(artifactFilterKey(statuses(["todo"]), {}, {}));
  });
});
