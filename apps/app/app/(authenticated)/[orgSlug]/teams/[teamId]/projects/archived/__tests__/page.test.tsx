import { ARCHIVED_PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TeamArchivedProjectsPage from "../page";

const useTeamMock = vi.fn();

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: () => ({ teamId: "team-1" }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeam: () => useTeamMock(),
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({
    breadcrumbs,
    suppressPageHeading,
  }: {
    breadcrumbs: { label: string }[];
    suppressPageHeading?: boolean;
  }) => (
    <div
      data-suppress-page-heading={String(Boolean(suppressPageHeading))}
      data-testid="page-header"
    >
      {breadcrumbs.map((crumb) => (
        <span key={crumb.label}>{crumb.label}</span>
      ))}
    </div>
  ),
}));

vi.mock("@repo/app/projects/components/project-index-page", () => ({
  ProjectIndexPage: ({
    archived,
    renderHeader,
    teamId,
  }: {
    archived?: boolean;
    renderHeader: (action: ReactNode) => ReactNode;
    teamId: string;
  }) => (
    <div
      data-archived={String(archived)}
      data-team-id={teamId}
      data-testid="project-index-page"
    >
      {renderHeader(null)}
    </div>
  ),
}));

describe("TeamArchivedProjectsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTeamMock.mockReturnValue({
      data: { id: "team-1", name: "Platform" },
      isLoading: false,
      error: null,
    });
  });

  it("mounts the archived project index for the route's team (ISS-13035)", () => {
    render(<TeamArchivedProjectsPage />);

    const index = screen.getByTestId("project-index-page");
    expect(index).toHaveAttribute("data-archived", "true");
    expect(index).toHaveAttribute("data-team-id", "team-1");
  });

  it("breadcrumbs through the team to the archived heading", () => {
    render(<TeamArchivedProjectsPage />);

    const header = screen.getByTestId("page-header");
    expect(header).toHaveTextContent("Platform");
    expect(header).toHaveTextContent(ARCHIVED_PROJECTS_HEADING);
  });

  it("lets the shell header own the page heading, as Sessions and Documents do (ISS-14411)", () => {
    render(<TeamArchivedProjectsPage />);

    expect(screen.getByTestId("page-header")).toHaveAttribute(
      "data-suppress-page-heading",
      "false"
    );
  });
});
