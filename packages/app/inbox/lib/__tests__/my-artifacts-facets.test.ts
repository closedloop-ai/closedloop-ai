import { ArtifactType } from "@repo/api/src/types/artifact";
import { describe, expect, it, vi } from "vitest";
import { artifactFacets } from "../my-artifacts-facets";

describe("artifactFacets artifact-type options", () => {
  it("offers every artifact type but a Storybook story", () => {
    const facet = artifactFacets({
      filters: {},
      onChange: vi.fn(),
      projects: [],
      statuses: [],
    }).find((candidate) => candidate.id === "artifactType");

    const values = facet?.options.map((option) => option.value);
    expect(values).toContain(ArtifactType.Document);
    expect(values).not.toContain(ArtifactType.StorybookStory);
  });
});
