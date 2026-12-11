import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/[projectId]/components/create-document-modal",
  () => ({ CreateDocumentModal: () => null })
);
vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({ IssueCreationDialog: () => null })
);
vi.mock("@/app/(authenticated)/[orgSlug]/teams/components/team-modal", () => ({
  TeamModal: () => null,
}));

import {
  MY_TASKS_RECENCY_EMPTY_TITLE,
  MY_TASKS_RECENCY_SHOW_ALL_LABEL,
} from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { MyTasksEmptyState } from "../components/my-tasks-empty-state";

const QUEUE_CLEAR_TITLE = "Your queue is clear";

const projects = [
  { id: "project-1", teams: [{ id: "team-1" }] },
] as unknown as ProjectWithDetails[];

describe("MyTasksEmptyState recency disclosure (FEA-1626)", () => {
  it("says the queue is clear when no window is in force", () => {
    render(<MyTasksEmptyState projects={projects} recencyWindow={null} />);

    expect(screen.getByText(QUEUE_CLEAR_TITLE)).toBeInTheDocument();
    expect(
      screen.queryByText(MY_TASKS_RECENCY_EMPTY_TITLE)
    ).not.toBeInTheDocument();
  });

  it("says the work aged out — NOT that the queue is clear — under a window", () => {
    render(
      <MyTasksEmptyState
        projects={projects}
        recencyWindow={{ onShowAll: vi.fn() }}
      />
    );

    expect(screen.getByText(MY_TASKS_RECENCY_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(QUEUE_CLEAR_TITLE)).not.toBeInTheDocument();
  });

  it("offers a way back to the full history, and invokes it", () => {
    const onShowAll = vi.fn();
    render(
      <MyTasksEmptyState projects={projects} recencyWindow={{ onShowAll }} />
    );

    fireEvent.click(
      screen.getByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL })
    );

    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  it("keeps the default state when the prop is omitted entirely", () => {
    render(<MyTasksEmptyState projects={projects} />);

    expect(screen.getByText(QUEUE_CLEAR_TITLE)).toBeInTheDocument();
  });
});
