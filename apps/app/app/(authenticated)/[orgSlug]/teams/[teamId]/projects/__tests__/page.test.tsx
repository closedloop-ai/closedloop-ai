import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { PROJECTS_HEADING } from "@repo/app/projects/lib/project-archived-copy";
import { STATUS_UPDATED_TOAST } from "@repo/app/shared/lib/status-updated-toast";
import { createWrapper } from "@repo/app/shared/test-utils";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TeamProjectsPage from "../page";

const updateTargetDateHookMock = vi.hoisted(() => vi.fn());

const useTeamMock = vi.fn();
const useProjectsByTeamMock = vi.fn();
const useTeamProjectsReadMock = vi.fn();
const readStateMock = vi.fn();
const DATE_RANGE = { range: "30d", setRange: vi.fn() };
const updateAssigneeMutateMock = vi.fn();
const updateTargetDateMutateAsyncMock = vi.fn();
const updatePriorityMutateMock = vi.fn();
const createProjectMutateAsyncMock = vi.fn();
const deleteProjectMutateAsyncMock = vi.fn();
const statusMutateMock = vi.fn();
const navigateMock = vi.fn();
const toastSuccessMock = vi.fn();

type ProjectsPortableSurfaceTestProps = {
  dateRange?: typeof DATE_RANGE;
  isLoading?: boolean;
  orgSlug: string;
  projects: unknown[];
  teamId: string;
  onCreateProject: () => void;
  onDelete: (projectId: string) => Promise<boolean>;
  onUpdateAssignee: (projectId: string, assigneeId: string | null) => void;
  onUpdateTargetDate: (
    projectId: string,
    date: Date | null,
    recoverableErrorOwner?: () => boolean
  ) => Promise<unknown> | undefined;
  onUpdatePriority: (projectId: string, priority: string) => void;
  onUpdateStatus: (
    projectId: string,
    status: string,
    previousStatus: string
  ) => void;
};

type CreateProjectModalTestProps = {
  open: boolean;
  onCreateProject: (input: { name: string; teamId: string }) => Promise<void>;
};

function defaultPortableSurfaceProps(): ProjectsPortableSurfaceTestProps {
  return {
    orgSlug: "",
    projects: [],
    teamId: "",
    onCreateProject: () => undefined,
    onDelete: () => Promise.resolve(false),
    onUpdateAssignee: () => undefined,
    onUpdateTargetDate: () => undefined,
    onUpdatePriority: () => undefined,
    onUpdateStatus: () => undefined,
  };
}

function defaultCreateProjectModalProps(): CreateProjectModalTestProps {
  return { open: false, onCreateProject: () => Promise.resolve() };
}

let latestPortableSurfaceProps: ProjectsPortableSurfaceTestProps =
  defaultPortableSurfaceProps();
let latestCreateProjectModalProps: CreateProjectModalTestProps =
  defaultCreateProjectModalProps();

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: () => ({ teamId: "team-1" }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    navigate: navigateMock,
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeam: () => useTeamMock(),
}));

vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({ data: undefined }),
  useOrganizationUsers: () => ({ data: undefined }),
}));

vi.mock("@repo/app/projects/hooks/use-team-projects-read", () => ({
  useTeamProjectsRead: (...args: unknown[]) => {
    useTeamProjectsReadMock(...args);
    const projects = useProjectsByTeamMock();
    return {
      dateRange: DATE_RANGE,
      isInitialLoading: projects.isLoading,
      isRereading: false,
      ownerRoster: projects.data ?? null,
      projects,
      ...readStateMock(),
    };
  },
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useFavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useFavoriteProjects: () => ({ data: undefined }),
  useUnfavoriteProject: () => ({ mutateAsync: vi.fn() }),
  useUpdateProjectAssignee: () => ({ mutate: updateAssigneeMutateMock }),
  useUpdateProjectTargetDate: (...args: unknown[]) => {
    updateTargetDateHookMock(...args);
    return { mutateAsync: updateTargetDateMutateAsyncMock };
  },
  useUpdateProjectPriority: () => ({ mutate: updatePriorityMutateMock }),
  useCreateProject: () => ({ mutateAsync: createProjectMutateAsyncMock }),
  useDeleteProject: () => ({ mutateAsync: deleteProjectMutateAsyncMock }),
  useUpdateProjectStatus: () => ({
    mutate: (vars: unknown, opts?: { onSuccess?: () => void }) => {
      statusMutateMock(vars);
      opts?.onSuccess?.();
    },
  }),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: (...args: unknown[]) => toastSuccessMock(...args) },
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({
    breadcrumbs,
    children,
    suppressPageHeading,
  }: {
    breadcrumbs: { label: string }[];
    children?: React.ReactNode;
    suppressPageHeading?: boolean;
  }) => (
    <div
      data-suppress-page-heading={String(Boolean(suppressPageHeading))}
      data-testid="page-header"
    >
      {breadcrumbs.map((crumb) => (
        <span key={crumb.label}>{crumb.label}</span>
      ))}
      {children}
    </div>
  ),
}));

vi.mock("../components/create-project-modal", () => ({
  CreateProjectModal: (props: CreateProjectModalTestProps) => {
    latestCreateProjectModalProps = props;
    return <div data-testid="create-project-modal" />;
  },
}));

vi.mock("../components/projects-portable-surface", () => ({
  ProjectsPortableSurface: (props: ProjectsPortableSurfaceTestProps) => {
    latestPortableSurfaceProps = props;
    return <div data-testid="projects-portable-surface" />;
  },
}));

const TEAM = { id: "team-1", name: "Platform" };
const PROJECTS = [{ id: "project-1", name: "Apollo" }];

function primePageMocks() {
  vi.clearAllMocks();
  latestPortableSurfaceProps = defaultPortableSurfaceProps();
  latestCreateProjectModalProps = defaultCreateProjectModalProps();

  useTeamMock.mockReturnValue({ data: TEAM, isLoading: false, error: null });
  readStateMock.mockReturnValue({});
  useProjectsByTeamMock.mockReturnValue({
    data: PROJECTS,
    isLoading: false,
    error: null,
  });
  createProjectMutateAsyncMock.mockResolvedValue({ id: "project-9" });
  deleteProjectMutateAsyncMock.mockResolvedValue({ deleted: true });
  updateTargetDateMutateAsyncMock.mockResolvedValue(undefined);
}

describe("TeamProjectsPage", () => {
  beforeEach(primePageMocks);

  it("keeps the surface up, loading, while the team query is in flight", () => {
    useTeamMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(screen.getByTestId("page-header")).toHaveTextContent(
      PROJECTS_HEADING
    );
    expect(screen.queryByTestId("create-project-modal")).toBeNull();
    expect(screen.getByTestId("projects-portable-surface")).toBeInTheDocument();
    expect(latestPortableSurfaceProps.isLoading).toBe(true);
    expect(screen.queryByText("Team not found")).toBeNull();
  });

  it("keeps the surface up, loading, while the projects query is in flight", () => {
    useProjectsByTeamMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(screen.getByTestId("page-header")).toBeInTheDocument();
    expect(screen.getByTestId("projects-portable-surface")).toBeInTheDocument();
    expect(latestPortableSurfaceProps.isLoading).toBe(true);
  });

  it("keeps the surface and the create action up while a window change re-reads", () => {
    useProjectsByTeamMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    });
    readStateMock.mockReturnValue({
      isInitialLoading: false,
      isRereading: true,
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(screen.getByTestId("projects-portable-surface")).toBeInTheDocument();
    expect(latestPortableSurfaceProps.isLoading).toBe(true);
    expect(screen.getByTestId("create-project-modal")).toBeInTheDocument();
  });

  it("shows the team query's own error message", () => {
    useTeamMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Forbidden: not a member of this team"),
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(
      screen.getByText("Forbidden: not a member of this team")
    ).toBeInTheDocument();
    expect(screen.getByTestId("page-header")).toBeInTheDocument();
    expect(screen.queryByTestId("create-project-modal")).toBeNull();
  });

  it("shows the projects query's error message when the team read succeeds", () => {
    useProjectsByTeamMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Projects unavailable"),
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(screen.getByText("Projects unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId("create-project-modal")).toBeNull();
  });

  it("falls back to 'Team not found' when both reads settle with no error and no team", () => {
    useTeamMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
    });

    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(screen.getByText("Team not found")).toBeInTheDocument();
    expect(screen.getByTestId("page-header")).toBeInTheDocument();
    expect(screen.queryByTestId("projects-portable-surface")).toBeNull();
  });

  it("composes the header and the projects surface once both reads succeed", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    const header = screen.getByTestId("page-header");
    expect(header).toHaveTextContent("Platform");
    expect(header).toHaveTextContent(PROJECTS_HEADING);
    expect(header).toHaveAttribute("data-suppress-page-heading", "false");
    expect(screen.getByTestId("projects-portable-surface")).toBeInTheDocument();
    expect(latestPortableSurfaceProps.projects).toEqual(PROJECTS);
    expect(latestPortableSurfaceProps.teamId).toBe("team-1");
    expect(latestPortableSurfaceProps.orgSlug).toBe("acme");
  });

  it("reads the active list within its window and hands the window to the surface (ISS-14412)", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(useTeamProjectsReadMock).toHaveBeenCalledWith("team-1", false);
    expect(latestPortableSurfaceProps.dateRange).toBe(DATE_RANGE);
  });

  it("wires assignee updates to the assignee mutation", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    latestPortableSurfaceProps.onUpdateAssignee("project-1", "user-2");

    expect(updateAssigneeMutateMock).toHaveBeenCalledWith({
      projectId: "project-1",
      assigneeId: "user-2",
    });
  });

  it("returns the target-date mutation settlement to the table", async () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });
    const targetDate = new Date("2026-01-01");
    const refusal = new Error("save refused");
    const recoverableErrorOwner = () => true;
    updateTargetDateMutateAsyncMock.mockRejectedValueOnce(refusal);

    const settlement = latestPortableSurfaceProps.onUpdateTargetDate(
      "project-1",
      targetDate,
      recoverableErrorOwner
    );

    expect(updateTargetDateMutateAsyncMock).toHaveBeenCalledWith({
      projectId: "project-1",
      recoverableErrorOwner,
      targetDate,
    });
    await expect(settlement).rejects.toBe(refusal);
  });

  it("leaves toast ownership to each attempt's feedback owner, not a flag read here", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(updateTargetDateHookMock).toHaveBeenCalledWith();
  });

  it("wires priority updates to the priority mutation", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    latestPortableSurfaceProps.onUpdatePriority("project-1", Priority.High);

    expect(updatePriorityMutateMock).toHaveBeenCalledWith({
      projectId: "project-1",
      priority: Priority.High,
    });
  });

  it("creates a project and navigates to its detail route", async () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    await latestCreateProjectModalProps.onCreateProject({
      name: "New project",
      teamId: "team-1",
    });

    expect(createProjectMutateAsyncMock).toHaveBeenCalledWith({
      name: "New project",
      teamId: "team-1",
    });
    expect(navigateMock).toHaveBeenCalledWith(
      "/acme/teams/team-1/projects/project-9"
    );
  });

  it("resolves a delete to the mutation's own `deleted` flag", async () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    const result = await latestPortableSurfaceProps.onDelete("project-1");

    expect(deleteProjectMutateAsyncMock).toHaveBeenCalledWith("project-1");
    expect(result).toBe(true);
  });

  it("defaults a delete result to false when the mutation omits `deleted`", async () => {
    deleteProjectMutateAsyncMock.mockResolvedValue({});
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    const result = await latestPortableSurfaceProps.onDelete("project-1");

    expect(result).toBe(false);
  });

  it("archives a project and offers an undo that restores the previous status", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    latestPortableSurfaceProps.onUpdateStatus(
      "project-1",
      ProjectStatus.Archived,
      ProjectStatus.InProgress
    );

    expect(statusMutateMock).toHaveBeenCalledWith({
      projectId: "project-1",
      status: ProjectStatus.Archived,
    });
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Project archived",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
      })
    );

    const [, options] = toastSuccessMock.mock.calls[0];
    options.action.onClick();

    expect(statusMutateMock).toHaveBeenLastCalledWith({
      projectId: "project-1",
      status: ProjectStatus.InProgress,
    });
  });

  it("unarchives a project with a plain success toast and no undo action", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    latestPortableSurfaceProps.onUpdateStatus(
      "project-1",
      ProjectStatus.InProgress,
      ProjectStatus.Archived
    );

    expect(toastSuccessMock).toHaveBeenCalledWith("Project unarchived");
  });

  it("confirms a non-archive status change without the unarchive toast", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    latestPortableSurfaceProps.onUpdateStatus(
      "project-1",
      ProjectStatus.Completed,
      ProjectStatus.NotStarted
    );

    expect(statusMutateMock).toHaveBeenCalledWith({
      projectId: "project-1",
      status: ProjectStatus.Completed,
    });
    expect(toastSuccessMock).toHaveBeenCalledExactlyOnceWith(
      STATUS_UPDATED_TOAST
    );
  });

  it("opens the create-project modal when the surface's create action fires", () => {
    render(<TeamProjectsPage />, { wrapper: createWrapper() });

    expect(latestCreateProjectModalProps.open).toBe(false);

    act(() => {
      latestPortableSurfaceProps.onCreateProject();
    });

    expect(latestCreateProjectModalProps.open).toBe(true);
  });
});

vi.mock("@repo/navigation/use-search-params-value", () => {
  const params = new URLSearchParams();
  return { useSearchParamsValue: () => params };
});
