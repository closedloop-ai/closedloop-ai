import {
  ARCHIVED_PROJECTS_HEADING,
  PROJECTS_HEADING,
} from "@repo/app/projects/lib/project-archived-copy";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ProjectContextView } from "../project-context-view";

const projectIndexPage = vi.hoisted(() => vi.fn());

vi.mock("@repo/app/projects/components/project-index-page", () => ({
  ProjectIndexPage: (props: {
    archived: boolean;
    renderHeader: (action: ReactNode) => ReactNode;
    teamId: string;
  }) => {
    projectIndexPage(props);
    return (
      <div data-testid="desktop-project-index">
        {props.renderHeader(
          props.archived ? null : <button type="button">Add Project</button>
        )}
      </div>
    );
  },
}));

vi.mock("@repo/app/projects/components/project-detail-page", () => ({
  ProjectDetailPage: () => <div data-testid="desktop-project-detail" />,
}));

describe("Desktop Project index host", () => {
  it("mounts the shared ProjectIndexPage that owns registry-backed bulk actions", () => {
    render(<ProjectContextView archived={false} teamId="team-1" />);

    expect(screen.getByTestId("desktop-project-index")).toBeTruthy();
    expect(projectIndexPage).toHaveBeenCalledWith({
      archived: false,
      renderHeader: expect.any(Function),
      teamId: "team-1",
    });
  });

  it("puts the action it is handed in its header row beside the page h1 (ISS-14411)", () => {
    render(<ProjectContextView archived={false} teamId="team-1" />);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: PROJECTS_HEADING })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Project" })).toBeTruthy();
  });

  it("heads the archived list Archived Projects with no header row", () => {
    render(<ProjectContextView archived teamId="team-1" />);

    expect(
      screen.getByRole("heading", { level: 1, name: ARCHIVED_PROJECTS_HEADING })
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
