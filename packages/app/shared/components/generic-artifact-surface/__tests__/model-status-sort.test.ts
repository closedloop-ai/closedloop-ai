import { describe, expect, it } from "vitest";
import { ArtifactStatus, initialArtifactRows } from "../fixtures";
import { sortArtifacts } from "../model";

const issue = initialArtifactRows[0]!;
const sameRootRows = [
  { ...issue, id: "todo", status: ArtifactStatus.Todo },
  { ...issue, id: "triage", status: ArtifactStatus.Triage },
  { ...issue, id: "backlog", status: ArtifactStatus.Backlog },
];

describe("sortArtifacts status ordering", () => {
  it("orders one root by its visible detail label (ISS-13971)", () => {
    expect(
      sortArtifacts(sameRootRows, "status", "asc").map((row) => row.status)
    ).toEqual([
      ArtifactStatus.Todo,
      ArtifactStatus.Backlog,
      ArtifactStatus.Triage,
    ]);
    expect(
      sortArtifacts(sameRootRows, "status", "desc").map((row) => row.status)
    ).toEqual([
      ArtifactStatus.Triage,
      ArtifactStatus.Backlog,
      ArtifactStatus.Todo,
    ]);
  });
});
