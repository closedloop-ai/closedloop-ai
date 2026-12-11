import { ArtifactType } from "@repo/api/src/types/artifact";
import type { ArtifactCollaboratorEntry } from "@repo/api/src/types/artifact-collaborators";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { describe, expect, it } from "vitest";
import { initialArtifactFilters } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { projectStoryArtifact } from "../../components/project-artifact-story-fixtures";
import { projectArtifactFilterEvidenceUnavailable } from "../project-artifact-filter-evidence";
import { projectArtifactListRow } from "../project-artifact-list-adapter";
import type { ProjectArtifactReadModel } from "../project-artifact-read-model";

const COMMENTS_FILTER = {
  filters: initialArtifactFilters,
  extensionFilters: { comments: { min: 1 } },
  customFieldFilters: {},
};
const NOW = Date.parse("2026-10-30T12:00:00.000Z");

function modelOf(artifact: DetailedArtifact): ProjectArtifactReadModel {
  return {
    artifactsById: new Map([[artifact.id, artifact]]),
    orderedArtifactIds: [artifact.id],
    parentByArtifactId: new Map(),
    parentContextByArtifactId: new Map(),
    hierarchyByArtifactId: new Map(),
    truncation: undefined,
  };
}

function unavailable(
  artifact: DetailedArtifact,
  people: ReadonlyMap<string, ArtifactCollaboratorEntry> = new Map(),
  controller: Parameters<
    typeof projectArtifactFilterEvidenceUnavailable
  >[2] = COMMENTS_FILTER
) {
  return projectArtifactFilterEvidenceUnavailable(
    modelOf(artifact),
    [artifact.id],
    controller,
    people
  );
}

describe("projectArtifactFilterEvidenceUnavailable comments (ISS-13167)", () => {
  it("[ISS-13167] a Comments filter has its evidence from the tree's count before the collaborators read lands", () => {
    const branch = {
      ...projectStoryArtifact,
      commentCount: 3,
      subtype: null,
      type: ArtifactType.Branch,
    };

    expect(unavailable(branch)).toBe(false);
  });

  it("[ISS-13167] a Comments filter waits when neither the tree nor the collaborators read has a count", () => {
    const branch = {
      ...projectStoryArtifact,
      commentCount: undefined,
      subtype: null,
      type: ArtifactType.Branch,
    };

    expect(unavailable(branch)).toBe(true);
  });
});

it("ISS-13431 v5: an active Tags filter treats omitted tags as an empty list, not unavailable evidence", () => {
  const untagged = { ...projectStoryArtifact, tags: undefined };
  expect(
    unavailable(untagged, new Map(), {
      filters: { ...initialArtifactFilters, tags: ["missing-tag"] },
      extensionFilters: {},
      customFieldFilters: {},
    })
  ).toBe(false);
  expect(projectArtifactListRow(untagged, null, "Sprint", NOW).tags).toEqual(
    []
  );
});
