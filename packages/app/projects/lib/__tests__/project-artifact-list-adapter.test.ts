import { ArtifactType } from "@repo/api/src/types/artifact";
import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { BranchStatus } from "@repo/api/src/types/branch";
import { describe, expect, it } from "vitest";
import { genericArtifactStatusFacet } from "../../../shared/components/generic-artifact-surface/generic-artifact-status";
import { projectStoryArtifact } from "../../components/project-artifact-story-fixtures";
import { projectArtifactListRow } from "../project-artifact-list-adapter";

const NOW = Date.parse("2026-10-27T12:00:00Z");

function branchRow(overrides: { branchStatus?: BranchStatus; status: string }) {
  return projectArtifactListRow(
    {
      ...projectStoryArtifact,
      subtype: null,
      type: ArtifactType.Branch,
      ...overrides,
    },
    null,
    "Sprint",
    NOW
  );
}

describe("projectArtifactListRow Branch status (AC-3)", () => {
  it("reads a draft PR as Draft for sort, group and filter when the tree carries the canonical status", () => {
    const row = branchRow({ branchStatus: BranchStatus.Draft, status: "OPEN" });

    expect(row.statusRaw).toBe(BranchStatus.Draft);
    expect(genericArtifactStatusFacet(row).normalized.detail).toBe(
      ARTIFACT_STATUS_DETAIL.BranchDraft
    );
  });

  it("folds the raw PR state when an older server omits the canonical status", () => {
    const row = branchRow({ status: "OPEN" });

    expect(row.statusRaw).toBe("OPEN");
    expect(genericArtifactStatusFacet(row).normalized.detail).toBe(
      ARTIFACT_STATUS_DETAIL.BranchPrOpen
    );
  });

  it("does not read the canonical status on a non-Branch row", () => {
    const row = projectArtifactListRow(
      { ...projectStoryArtifact, branchStatus: BranchStatus.Draft },
      null,
      "Sprint",
      NOW
    );

    expect(row.statusRaw).toBe(projectStoryArtifact.status);
  });
});
