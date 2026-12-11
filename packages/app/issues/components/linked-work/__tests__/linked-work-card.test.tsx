import { GitHubPRState } from "@repo/api/src/types/github";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import {
  LINKED_WORK_FIELD_SOURCES,
  LinkedWorkBranchState,
  LinkedWorkCard,
  linkedWorkBranchState,
} from "../linked-work-card";
import {
  BRANCH_CLOSED,
  BRANCH_IN_PROGRESS,
  BRANCH_IN_REVIEW,
  BRANCH_MERGED,
  BRANCH_ON_SUB_ISSUE,
  BRANCH_UNCONFIRMED,
} from "../linked-work-card.fixtures";

function renderCard(ui: ReactElement) {
  const { adapter } = createMemoryNavigation();
  return render(ui, {
    wrapper: ({ children }) => (
      <NavigationProvider adapter={adapter}>{children}</NavigationProvider>
    ),
  });
}

describe("LinkedWorkCard (ISS-12580)", () => {
  it("reads a branch's state from its pull request", () => {
    expect(linkedWorkBranchState(null)).toBe(LinkedWorkBranchState.InProgress);
    expect(linkedWorkBranchState({ state: GitHubPRState.Open })).toBe(
      LinkedWorkBranchState.InReview
    );
    expect(linkedWorkBranchState({ state: GitHubPRState.Merged })).toBe(
      LinkedWorkBranchState.Merged
    );
    expect(linkedWorkBranchState({ state: GitHubPRState.Closed })).toBe(
      LinkedWorkBranchState.ClosedWithoutMerge
    );
    expect(linkedWorkBranchState({ state: null })).toBe(
      LinkedWorkBranchState.Unconfirmed
    );
  });

  it("names every branch with its state, and links the branch record", () => {
    renderCard(
      <LinkedWorkCard
        branches={[
          BRANCH_IN_PROGRESS,
          BRANCH_IN_REVIEW,
          BRANCH_MERGED,
          BRANCH_CLOSED,
        ]}
      />
    );
    const branches = within(
      screen.getByRole("list", { name: "Branches" })
    ).getAllByRole("article");
    expect(branches.map((branch) => branch.textContent)).toEqual([
      expect.stringContaining("In progress"),
      expect.stringContaining("In review"),
      expect.stringContaining("Merged"),
      expect.stringContaining("Closed without merge"),
    ]);
    expect(
      screen.getByRole("link", { name: BRANCH_IN_REVIEW.name })
    ).toHaveAttribute("href", BRANCH_IN_REVIEW.href);
  });

  it("says Unconfirmed, as the PR badge does, for a pull request with no state", () => {
    renderCard(<LinkedWorkCard branches={[BRANCH_UNCONFIRMED]} />);
    const branch = screen.getByRole("article", {
      name: BRANCH_UNCONFIRMED.name,
    });
    expect(branch).not.toHaveTextContent("In progress");
    expect(within(branch).getAllByText("Unconfirmed")).toHaveLength(2);
  });

  it("says a branch implements a sub-issue", () => {
    renderCard(<LinkedWorkCard branches={[BRANCH_ON_SUB_ISSUE]} />);
    expect(screen.getByRole("link", { name: "ISS-12579" })).toHaveAttribute(
      "href",
      "/issues/ISS-12579"
    );
  });

  it("holds no place for a description or a Storybook preview", () => {
    renderCard(<LinkedWorkCard branches={[BRANCH_IN_REVIEW]} />);
    const branch = screen.getByRole("article", { name: BRANCH_IN_REVIEW.name });
    expect(within(branch).queryByText("Description")).toBeNull();
    expect(within(branch).queryByText("Storybook preview")).toBeNull();
    expect(within(branch).queryByText("Data pending")).toBeNull();
  });

  it("labels every field with its data source only when asked", () => {
    const { rerender } = renderCard(
      <LinkedWorkCard branches={[BRANCH_ON_SUB_ISSUE]} />
    );
    expect(
      screen.queryByText(LINKED_WORK_FIELD_SOURCES.checks)
    ).not.toBeInTheDocument();
    rerender(<LinkedWorkCard branches={[BRANCH_ON_SUB_ISSUE]} showSources />);
    for (const source of Object.values(LINKED_WORK_FIELD_SOURCES)) {
      expect(screen.getByText(source)).toBeInTheDocument();
    }
  });

  it("says there is no branch yet", () => {
    renderCard(<LinkedWorkCard branches={[]} />);
    expect(screen.getByText("No branch yet")).toBeInTheDocument();
  });
});
