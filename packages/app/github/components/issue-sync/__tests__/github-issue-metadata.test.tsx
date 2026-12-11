import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GitHubIssueMetadata } from "../github-issue-metadata";
import {
  repositoryIssueDetailSnapshot,
  repositoryIssueSnapshots,
} from "../github-sync-issue-snapshots";

describe("GitHub provider metadata", () => {
  it.each(["In progress", { name: "In progress" }])(
    "preserves a supported status shape without failing other facts",
    (status) => {
      render(<GitHubIssueMetadata metadata={{ status, comments: 2 }} />);
      expect(screen.getByText("In progress")).toBeInTheDocument();
      expect(screen.getByText("2")).toBeInTheDocument();
    }
  );
  it.each(repositoryIssueSnapshots)(
    "renders real issue $number values without replacing empty names or closure reasons",
    (issue) => {
      render(
        <GitHubIssueMetadata
          metadata={{
            state: issue.state,
            state_reason: issue.stateReason || null,
            user: issue.author,
            assignees: issue.assignees,
            milestone: issue.milestone,
          }}
        />
      );
      expect(screen.getByText(issue.state)).toBeInTheDocument();
      if (issue.stateReason) {
        expect(screen.getByText(issue.stateReason)).toBeInTheDocument();
      }
      for (const assignee of issue.assignees) {
        expect(
          screen.getAllByText(assignee.name || assignee.login).length
        ).toBeGreaterThan(0);
      }
    }
  );
  it("retains observed zero counts and unknown/null facts distinctly", () => {
    render(<GitHubIssueMetadata metadata={repositoryIssueDetailSnapshot} />);
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
    expect(screen.getByText("0 / 0")).toBeInTheDocument();
    expect(screen.queryByText("Synced")).not.toBeInTheDocument();
  });
  it("does not manufacture provider rows for an older omitted projection", () => {
    const { container } = render(<GitHubIssueMetadata />);
    expect(container).toBeEmptyDOMElement();
  });
  it.each([-1, Number.POSITIVE_INFINITY, 1.5, ""])(
    "shows unavailable for corrupt count %s rather than a valid zero",
    (comments) => {
      render(<GitHubIssueMetadata metadata={{ comments }} />);
      expect(screen.getByRole("alert")).toHaveTextContent("aren't available");
      expect(screen.queryByText("0")).not.toBeInTheDocument();
    }
  );
});
