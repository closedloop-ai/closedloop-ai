import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
  type DisplayedArtifactStatus,
} from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { toArtifactStatusFromProject } from "@repo/api/src/types/artifact-status-mapping";
import { ProjectStatus } from "@repo/api/src/types/project";
import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STATUS_DETAIL_APPEARANCE,
  ARTIFACT_STATUS_ROOT_APPEARANCE,
  ARTIFACT_STATUS_VOCABULARY_OVERRIDE,
  resolveArtifactStatusMark,
} from "../artifact-status-appearance";
import type { ArtifactStatusFacet } from "../artifact-status-view-contract";

describe("resolveArtifactStatusMark", () => {
  it("selects the detail's row over the override claiming the same root", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Document, {
          detail: ARTIFACT_STATUS_DETAIL.DocumentChangesRequested,
          root: ARTIFACT_STATUS_ROOT.InReview,
        })
      )
    ).toBe(
      ARTIFACT_STATUS_DETAIL_APPEARANCE[
        ARTIFACT_STATUS_DETAIL.DocumentChangesRequested
      ]
    );
  });

  it("selects the vocabulary override when the root carries no detail", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Document, {
          root: ARTIFACT_STATUS_ROOT.InReview,
        })
      )
    ).toBe(
      ARTIFACT_STATUS_VOCABULARY_OVERRIDE[ArtifactStatusVocabulary.Document]?.[
        ARTIFACT_STATUS_ROOT.InReview
      ]
    );
  });

  it("selects the plain root for a vocabulary the override does not cover", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Issue, {
          root: ARTIFACT_STATUS_ROOT.InReview,
        })
      )
    ).toBe(ARTIFACT_STATUS_ROOT_APPEARANCE[ARTIFACT_STATUS_ROOT.InReview]);
  });

  it("refuses a detail belonging to another vocabulary", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Session, {
          detail: ARTIFACT_STATUS_DETAIL.DocumentApproved,
          root: ARTIFACT_STATUS_ROOT.Done,
        })
      )
    ).toBe(ARTIFACT_STATUS_ROOT_APPEARANCE[ARTIFACT_STATUS_ROOT.Done]);
  });

  it("falls back to the unknown row for a root it cannot place", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Document, {
          root: "constructor" as DisplayedArtifactStatus,
        })
      )
    ).toBe(ARTIFACT_STATUS_ROOT_APPEARANCE[DISPLAYED_ARTIFACT_STATUS.Unknown]);
  });

  it("does not return a prototype member for a detail named like one", () => {
    expect(
      resolveArtifactStatusMark(
        facetOf(ArtifactStatusVocabulary.Issue, {
          detail: "toString" as never,
          root: ARTIFACT_STATUS_ROOT.Todo,
        })
      )
    ).toBe(ARTIFACT_STATUS_ROOT_APPEARANCE[ARTIFACT_STATUS_ROOT.Todo]);
  });

  it("keeps two values of one root apart when only one carries a detail", () => {
    const archived = resolveArtifactStatusMark(
      facetOf(
        ArtifactStatusVocabulary.Project,
        toArtifactStatusFromProject(ProjectStatus.Archived)
      )
    );

    expect(archived).toBe(
      ARTIFACT_STATUS_DETAIL_APPEARANCE[ARTIFACT_STATUS_DETAIL.ProjectArchived]
    );
    expect(archived).not.toBe(
      resolveArtifactStatusMark(
        facetOf(
          ArtifactStatusVocabulary.Project,
          toArtifactStatusFromProject(ProjectStatus.Completed)
        )
      )
    );
  });
});

function facetOf(
  vocabulary: ArtifactStatusVocabulary,
  normalized: ArtifactStatusFacet["normalized"]
): ArtifactStatusFacet {
  return { normalized, raw: null, vocabulary };
}
