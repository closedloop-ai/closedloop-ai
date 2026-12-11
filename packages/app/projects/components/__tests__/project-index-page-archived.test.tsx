import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DATE_RANGE } from "../../../shared/lib/format-utils";
import { ARCHIVED_PROJECTS_EMPTY_COPY } from "../../lib/project-archived-copy";
import { ProjectIndexPage } from "../project-index-page";
import { ProjectsEmptyState } from "../projects-table";

const mocks = vi.hoisted(() => ({
  renderHeader: vi.fn(() => null),
  statusHandler: vi.fn(),
  surface: vi.fn(),
  teamError: null as Error | null,
  projectsRead: {
    data: [] as unknown[] | undefined,
    error: null,
    isLoading: false,
  },
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock("../../../shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (key: string) => key,
}));
vi.mock("../../../teams/hooks/use-teams", () => ({
  useTeam: () => ({
    data: { id: "team", name: "Team" },
    error: mocks.teamError,
    isLoading: false,
  }),
}));
vi.mock("../../hooks/use-projects-date-range", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../hooks/use-projects-date-range")
  >()),
  useProjectsDateRange: () => ({
    dateRange: { range: DEFAULT_DATE_RANGE, setRange: vi.fn() },
    isReady: true,
  }),
}));

vi.mock("../../hooks/use-projects", () => ({
  useCreateProject: () => ({ mutateAsync: vi.fn() }),
  useDeleteProject: () => ({ mutateAsync: vi.fn() }),
  useProjectStatusHandler: (options: unknown) => {
    mocks.statusHandler(options);
    return { handleUpdateStatus: vi.fn() };
  },
  useProjectsByTeam: () => mocks.projectsRead,
  useUpdateProjectAssignee: () => ({ mutate: vi.fn() }),
  useUpdateProjectPriority: () => ({ mutate: vi.fn() }),
  useUpdateProjectTargetDate: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../../hooks/use-project-group-drop-writes", () => ({
  useProjectGroupDropWrites: () => vi.fn(),
}));
vi.mock("../project-index-bulk-actions", () => ({
  useProjectIndexBulkActions: () => ({ actions: [], enabled: false }),
}));
vi.mock("../create-project-modal", () => ({ CreateProjectModal: () => null }));
vi.mock("../projects-portable-surface", () => ({
  ProjectsPortableSurface: (props: unknown) => {
    mocks.surface(props);
    return null;
  },
}));

beforeEach(() => {
  mocks.renderHeader.mockClear();
  mocks.statusHandler.mockClear();
  mocks.surface.mockClear();
  mocks.teamError = null;
  mocks.projectsRead = { data: [], error: null, isLoading: false };
});

describe("ProjectIndexPage archived mode (ISS-13035)", () => {
  it("ARCHIVED-1 offers Undo on unarchive, as the archived page always did", () => {
    render(
      <ProjectIndexPage
        archived
        renderHeader={mocks.renderHeader}
        teamId="team"
      />
    );

    expect(mocks.statusHandler).toHaveBeenCalledWith({
      showUndoOnUnarchive: true,
    });
  });

  it("ARCHIVED-2 offers no Undo on the active list", () => {
    render(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );

    expect(mocks.statusHandler).toHaveBeenCalledWith({
      showUndoOnUnarchive: false,
    });
  });

  it("ARCHIVED-3 hands the surface the archived empty-state words, and the active list none", () => {
    const archived = render(
      <ProjectIndexPage
        archived
        renderHeader={mocks.renderHeader}
        teamId="team"
      />
    );
    expect(mocks.surface.mock.lastCall?.[0]).toMatchObject({
      emptyStateCopy: ARCHIVED_PROJECTS_EMPTY_COPY,
    });
    archived.unmount();
    render(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );
    expect(mocks.surface.mock.lastCall?.[0]).toHaveProperty(
      "emptyStateCopy",
      undefined
    );
  });
});

describe("ProjectIndexPage archived chrome (ISS-13096)", () => {
  it("ARCHIVED-6 marks the surface archived and hands the header no create action", () => {
    render(
      <ProjectIndexPage
        archived
        renderHeader={mocks.renderHeader}
        teamId="team"
      />
    );

    expect(mocks.surface.mock.lastCall?.[0]).toMatchObject({ archived: true });
    expect(mocks.renderHeader).toHaveBeenLastCalledWith(null);
  });

  it("ARCHIVED-7 keeps the create action on the active list", () => {
    render(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );

    expect(mocks.surface.mock.lastCall?.[0]).toMatchObject({ archived: false });
    expect(mocks.renderHeader).toHaveBeenLastCalledWith(expect.anything());
  });

  it("withholds the create action while the team read failed over cached data", () => {
    mocks.teamError = new Error("Forbidden");
    render(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );

    expect(mocks.renderHeader).toHaveBeenLastCalledWith(null);
  });

  it("keeps the surface and the create action up while a window change re-reads", () => {
    const page = render(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );
    mocks.projectsRead = { data: undefined, error: null, isLoading: true };
    page.rerender(
      <ProjectIndexPage renderHeader={mocks.renderHeader} teamId="team" />
    );

    expect(mocks.surface.mock.lastCall?.[0]).toMatchObject({ isLoading: true });
    expect(mocks.renderHeader).toHaveBeenLastCalledWith(expect.anything());
  });

  it("renders the host's header and no heading of its own (ISS-14411)", () => {
    render(
      <ProjectIndexPage
        renderHeader={() => <header data-testid="host-header" />}
        teamId="team"
      />
    );

    expect(screen.getByTestId("host-header")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("ProjectsEmptyState words", () => {
  it("ARCHIVED-4 draws the archived words when given them", () => {
    render(
      <ProjectsEmptyState emptyStateCopy={ARCHIVED_PROJECTS_EMPTY_COPY} />
    );

    expect(
      screen.getByText(ARCHIVED_PROJECTS_EMPTY_COPY.title)
    ).toBeInTheDocument();
    expect(
      screen.getByText(ARCHIVED_PROJECTS_EMPTY_COPY.description)
    ).toBeInTheDocument();
  });

  it("ARCHIVED-5 keeps the shared default words otherwise", () => {
    render(<ProjectsEmptyState />);

    expect(screen.getByText("No projects yet")).toBeInTheDocument();
    expect(screen.queryByText(ARCHIVED_PROJECTS_EMPTY_COPY.title)).toBeNull();
  });
});
