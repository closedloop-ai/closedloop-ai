import { describe, expect, it } from "vitest";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "../../fixtures";
import {
  compareGenericArtifactStatus,
  genericArtifactCompare,
  genericArtifactSortValue,
} from "../artifact-list-custom-cells";

const VERSIONS = ["v1.9", "v2.0", "v1.10", "v1.2"] as const;

function artifactWithVersion(currentVersion: string): GenericArtifact {
  return { currentVersion } as GenericArtifact;
}

function sortValue(currentVersion: string): string | number | null {
  return genericArtifactSortValue(
    artifactWithVersion(currentVersion),
    "currentVersion",
    [],
    []
  );
}

describe("generic-artifact version ordering (ISS-6384)", () => {
  it("orders v1.9 before v1.10, the case digit-stripping got backwards", () => {
    const sorted = [...VERSIONS].sort((left, right) =>
      genericArtifactCompare(
        sortValue(left),
        sortValue(right),
        "currentVersion"
      )
    );

    expect(sorted).toEqual(["v1.2", "v1.9", "v1.10", "v2.0"]);
  });

  it("sorts on the value the cell actually renders", () => {
    expect(sortValue("v1.10")).toBe("v1.10");
  });

  it("leaves the numeric and lexical columns comparing as they did", () => {
    expect(genericArtifactCompare(3, 10, "comments")).toBeLessThan(0);
    expect(genericArtifactCompare("beta", "alpha", "owner")).toBeGreaterThan(0);
  });
});

describe("generic-artifact status ordering", () => {
  const recognized = {
    kind: ArtifactKind.Issue,
    status: ArtifactStatus.Todo,
  } as GenericArtifact;
  const unknown = {
    ...recognized,
    statusRaw: "FUTURE_STATUS",
  } as GenericArtifact;

  it("keeps unknown last in both directions", () => {
    expect(
      compareGenericArtifactStatus(recognized, unknown, "asc")
    ).toBeLessThan(0);
    expect(
      compareGenericArtifactStatus(recognized, unknown, "desc")
    ).toBeLessThan(0);
  });

  it("orders a shared root by its visible detail label (ISS-13971)", () => {
    const triage = {
      kind: ArtifactKind.Issue,
      status: ArtifactStatus.Triage,
    } as GenericArtifact;
    const todo = {
      kind: ArtifactKind.Issue,
      status: ArtifactStatus.Todo,
    } as GenericArtifact;

    expect(compareGenericArtifactStatus(todo, triage, "asc")).toBeLessThan(0);
    expect(compareGenericArtifactStatus(todo, triage, "desc")).toBeGreaterThan(
      0
    );
  });
});
