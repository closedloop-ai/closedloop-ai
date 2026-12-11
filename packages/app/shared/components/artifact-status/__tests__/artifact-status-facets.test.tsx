import { IssueStatus } from "@closedloop-ai/loops-api/document";
import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { toArtifactStatusFromIssue } from "@repo/api/src/types/artifact-status-mapping";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import type { ArtifactStatusView } from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const TRIAGE_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.IssueTriage];

const TRIAGE_ROW: ArtifactStatusView = {
  artifactId: "artifact-7f3c",
  normalized: toArtifactStatusFromIssue(IssueStatus.Triage),
  raw: IssueStatus.Triage,
  vocabulary: ArtifactStatusVocabulary.Issue,
};

describe("the facet variants", () => {
  it("states the lane's status exactly once in the accessibility tree", () => {
    render(
      <ArtifactStatus
        facet={TRIAGE_ROW}
        variant={ArtifactStatusVariant.BoardLane}
      />
    );

    expect(screen.queryAllByRole("img", { name: TRIAGE_LABEL })).toHaveLength(
      0
    );
    expect(screen.getByText(TRIAGE_LABEL)).toBeInTheDocument();
  });

  it("gives the lane header the heading scale and an option the option scale", () => {
    const lane = render(
      <ArtifactStatus
        facet={TRIAGE_ROW}
        variant={ArtifactStatusVariant.BoardLane}
      />
    );
    expect(screen.getByText(TRIAGE_LABEL)).toHaveClass("text-sm");
    lane.unmount();

    render(
      <ArtifactStatus
        facet={TRIAGE_ROW}
        variant={ArtifactStatusVariant.FilterOption}
      />
    );
    expect(screen.getByText(TRIAGE_LABEL)).not.toHaveClass("text-sm");
    expect(
      screen.queryByText(ARTIFACT_STATUS_DISPLAY_LABELS.todo)
    ).not.toBeInTheDocument();
  });

  it("draws a filter option as the status word alone and keeps the glyph elsewhere", () => {
    const option = render(
      <ArtifactStatus
        facet={TRIAGE_ROW}
        variant={ArtifactStatusVariant.FilterOption}
      />
    );
    expect(screen.getByText(TRIAGE_LABEL)).toBeInTheDocument();
    expect(option.container.querySelector("svg")).toBeNull();
    option.unmount();

    for (const variant of [
      ArtifactStatusVariant.BulkOption,
      ArtifactStatusVariant.BoardLane,
    ]) {
      const other = render(
        <ArtifactStatus facet={TRIAGE_ROW} variant={variant} />
      );
      expect(screen.getByText(TRIAGE_LABEL)).toBeInTheDocument();
      expect(other.container.querySelector("svg")).not.toBeNull();
      other.unmount();
    }
  });
});
