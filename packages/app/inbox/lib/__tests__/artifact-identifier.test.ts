import { ArtifactType } from "@repo/api/src/types/artifact";
import { describe, expect, it } from "vitest";
import { artifactIdentifier } from "../artifact-identifier";

describe("artifactIdentifier", () => {
  it("prefers the artifact's own slug", () => {
    expect(
      artifactIdentifier({
        type: ArtifactType.Document,
        slug: "PRD-7",
        prNumber: 12,
      })
    ).toBe("PRD-7");
  });

  it("names a branch by its newest pull request when it has no slug", () => {
    expect(
      artifactIdentifier({
        type: ArtifactType.Branch,
        slug: null,
        prNumber: 4926,
      })
    ).toBe("BR-4926");
  });

  it("gives a branch with no pull request, and any other slugless type, no identifier", () => {
    expect(
      artifactIdentifier({
        type: ArtifactType.Branch,
        slug: null,
        prNumber: null,
      })
    ).toBeNull();
    expect(
      artifactIdentifier({
        type: ArtifactType.Session,
        slug: null,
        prNumber: 9,
      })
    ).toBeNull();
  });
});
