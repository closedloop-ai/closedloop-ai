import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  IssueActivitySummarySection,
  IssueBranchSection,
  IssueCanvasRegion,
  IssueSubIssuesSection,
} from "../issue-canvas-sections";

describe("issue canvas sections' read states (ISS-13436)", () => {
  it("draws no Sub-issues section for an issue with none, and says Unavailable when the links read failed", () => {
    const { rerender } = render(<IssueSubIssuesSection rows={[]} />);
    expect(screen.queryByText(IssueCanvasRegion.SubIssues)).toBeNull();
    rerender(<IssueSubIssuesSection rows={[]} unavailable />);
    const section = screen.getByRole("region", {
      name: IssueCanvasRegion.SubIssues,
    });
    expect(within(section).getByText(DETAILS_UNAVAILABLE_LABEL)).toBeVisible();
  });

  it("says Unavailable in the Branch section instead of claiming no branch when the links read failed", () => {
    render(<IssueBranchSection branches={[]} unavailable />);
    const section = screen.getByRole("region", {
      name: IssueCanvasRegion.Branch,
    });
    expect(within(section).getByText(DETAILS_UNAVAILABLE_LABEL)).toBeVisible();
    expect(within(section).queryByText("No branch yet")).toBeNull();
  });

  it("shows the Activity summary loading while the history is read, Unavailable on failure, and nothing for an empty history", () => {
    const onShowActivity = vi.fn();
    const { rerender } = render(
      <IssueActivitySummarySection
        loading
        onShowActivity={onShowActivity}
        rows={[]}
      />
    );
    expect(
      screen.getByRole("status", { name: "Loading activity" })
    ).toBeVisible();
    rerender(
      <IssueActivitySummarySection
        onShowActivity={onShowActivity}
        rows={[]}
        unavailable
      />
    );
    expect(screen.getByText(DETAILS_UNAVAILABLE_LABEL)).toBeVisible();
    rerender(
      <IssueActivitySummarySection onShowActivity={onShowActivity} rows={[]} />
    );
    expect(screen.queryByText(IssueCanvasRegion.ActivitySummary)).toBeNull();
  });
});
