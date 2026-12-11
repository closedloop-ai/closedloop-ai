import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { posthogFeatureFlagAdapter } from "@/lib/app-core-adapters";
import ProjectDetailPage from "../page";
import { registerProjectDetailHierarchyHostTests } from "./page-host-regressions";
import {
  PROJECT_DETAIL_TEST_PROJECT as PROJECT,
  PROJECT_DETAIL_TEST_TEAM as TEAM,
} from "./page-test-fixtures";

const useProjectMock = vi.fn();
const useTeamMock = vi.fn();
const useProjectTreeRootPagesMock = vi.fn();
const useProjectTreeWithDetailsMock = vi.fn();
const rememberedTabMock = vi.fn();
const featureFlagGateMock = vi.fn();
const unsetPriorityFlagMock = vi.fn();
const projectArtifactListPropsMock = vi.fn();
const placementCapabilityMock = vi.fn();

const replaceMock = vi.fn();
const routeParamsMock = vi.fn();
const searchParamsMock = vi.fn();

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: () => routeParamsMock(),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    navigate: vi.fn(),
    push: vi.fn(),
    replace: replaceMock,
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/acme/teams/team-1/projects/project-1",
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => searchParamsMock(),
}));
vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useDeleteProject: () => ({ mutate: vi.fn(), isPending: false }),
  useIsFavorite: () => false,
  useProject: () => useProjectMock(),
  useProjectStatusHandler: () => ({
    handleUpdateStatus: vi.fn(),
    isPending: false,
  }),
  useToggleFavorite: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateProject: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useUpdateProjectAssignee: () => ({ mutate: vi.fn() }),
  useUpdateProjectPriority: () => ({ mutate: vi.fn() }),
  useUpdateProjectTargetDate: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/projects/hooks/use-artifact-placement", () => ({
  useArtifactPlacementCapability: (projectId: string) =>
    placementCapabilityMock(projectId),
}));
vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeam: () => useTeamMock(),
}));
vi.mock("@repo/app/teams/hooks/use-team-members", () => ({
  useTeamMembers: () => ({ members: [], isLoading: false, error: null }),
}));

vi.mock("@repo/app/projects/hooks/use-project-tree", () => ({
  useProjectTreeRootPages: (...args: unknown[]) =>
    useProjectTreeRootPagesMock(...args),
  useProjectTreeWithDetails: (...args: unknown[]) =>
    useProjectTreeWithDetailsMock(...args),
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: { id: "user-1" } }),
}));

vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [] }),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({ mutate: vi.fn() }),
}));

const portRead = vi.hoisted(() => ({
  enabled: (_key: string): boolean => false,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => portRead.enabled(key),
  useFeatureFlagGate: (key: string) => featureFlagGateMock(key),
  useFeatureFlagEnabledOptional: () => unsetPriorityFlagMock(),
  useFeatureFlagGateOptional: (key: string) => featureFlagGateMock(key),
}));
portRead.enabled = posthogFeatureFlagAdapter.useFeatureFlagEnabled;

vi.mock("@repo/app/shared/hooks/use-column-visibility", () => ({
  DocumentColumn: { Type: "type" },
  useColumnVisibility: () => ({
    userVisibility: {},
    visibleColumns: [],
    toggleColumn: vi.fn(),
    reorderColumns: vi.fn(),
    resetColumnOrder: vi.fn(),
  }),
}));

vi.mock("@repo/app/shared/hooks/use-scroll-restore", () => ({
  useScrollRestore: () => ({ clearPosition: vi.fn() }),
}));

vi.mock("@repo/app/shared/hooks/use-remembered-tab", () => ({
  useRememberedTab: () => ({ isReady: true, ...rememberedTabMock() }),
}));

vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: () => ["", vi.fn(), vi.fn()],
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({
    breadcrumbs,
  }: {
    breadcrumbs: { label: string; href?: string }[];
  }) => (
    <div data-testid="page-header">
      {breadcrumbs.map((crumb) => (
        <span key={crumb.label}>{crumb.label}</span>
      ))}
    </div>
  ),
}));

vi.mock("@repo/app/projects/components/project-artifact-list", () => ({
  ProjectArtifactList: (props: { tree: unknown }) => {
    projectArtifactListPropsMock(props);
    return <div data-testid="shared-project-tree" />;
  },
}));

vi.mock("@repo/app/tags/components/tag-picker", () => ({
  TagPicker: () => null,
}));

vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({ IssueCreationDialog: () => null })
);
vi.mock("@repo/app/projects/components/detail/create-document-modal", () => ({
  CreateDocumentModal: () => null,
}));
vi.mock("@repo/app/projects/components/detail/project-rename-dialog", () => ({
  ProjectRenameDialog: () => null,
}));

describe("ProjectDetailPage", () => {
  beforeEach(() => {
    rememberedTabMock.mockReset();
    featureFlagGateMock.mockReset();
    unsetPriorityFlagMock.mockReset();
    projectArtifactListPropsMock.mockReset();
    placementCapabilityMock.mockReset();
    rememberedTabMock.mockReturnValue({
      activeTab: "all",
      setActiveTab: vi.fn(),
    });
    featureFlagGateMock.mockReturnValue({ enabled: false, isReady: true });
    unsetPriorityFlagMock.mockReturnValue(false);
    placementCapabilityMock.mockReturnValue(false);
    useProjectMock.mockReset();
    useTeamMock.mockReset();
    useProjectTreeRootPagesMock.mockReset();
    useProjectTreeWithDetailsMock.mockReset();
    replaceMock.mockReset();
    routeParamsMock.mockReset();
    searchParamsMock.mockReset();

    routeParamsMock.mockReturnValue({
      orgSlug: "acme",
      teamId: "team-1",
      projectId: "project-1",
    });
    searchParamsMock.mockReturnValue(new URLSearchParams());

    useProjectMock.mockReturnValue({
      data: PROJECT,
      isLoading: false,
      error: null,
    });
    useTeamMock.mockReturnValue({ data: TEAM, isLoading: false, error: null });
    useProjectTreeWithDetailsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    useProjectTreeRootPagesMock.mockReturnValue({
      data: undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
      isLoading: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      refetchMerged: vi.fn(),
    });
  });

  registerProjectDetailHierarchyHostTests({
    project: PROJECT,
    projectArtifactListPropsMock,
    renderPage: () => render(<ProjectDetailPage />),
    rememberedTabMock,
    useProjectTreeRootPagesMock,
    useProjectTreeWithDetailsMock,
  });

  test("keeps the production tree request legacy-shaped when its flag is off", () => {
    render(<ProjectDetailPage />);

    const baseRead = useProjectTreeWithDetailsMock.mock.calls.find(
      ([, options]) =>
        !(options as { filters?: { category?: string } } | undefined)?.filters
          ?.category
    );
    expect(baseRead?.[1]).not.toHaveProperty("filters.hierarchy");
  });

  test("surfaces the loader's own message when the project read is REJECTED", () => {
    useProjectMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Forbidden: not a member of this project"),
    });

    render(<ProjectDetailPage />);

    expect(
      screen.getByText("Forbidden: not a member of this project")
    ).toBeInTheDocument();
    expect(screen.queryByText("Project not found")).toBeNull();
    expect(screen.queryByTestId("page-header")).toBeNull();
  });

  test("surfaces the team loader's message when the TEAM read is rejected", () => {
    useTeamMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Team unavailable"),
    });

    render(<ProjectDetailPage />);

    expect(screen.getByText("Team unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId("page-header")).toBeNull();
  });

  test("says 'Project not found' — not a loader error — when the read SUCCEEDS with no project", () => {
    useProjectMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
    });

    render(<ProjectDetailPage />);

    expect(screen.getByText("Project not found")).toBeInTheDocument();
  });

  test("keeps the header mounted without claiming an error while reads are in flight", () => {
    useProjectMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    });

    render(<ProjectDetailPage />);

    expect(screen.queryByText("Project not found")).toBeNull();
    expect(screen.getByTestId("page-header")).toBeInTheDocument();
    expect(screen.getByTestId("project-page-loading")).toHaveAttribute(
      "aria-busy",
      "true"
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  describe("stale team segment in the permalink", () => {
    function arriveOnStalePermalink() {
      routeParamsMock.mockReturnValue({
        orgSlug: "acme",
        teamId: "team-old",
        projectId: "project-1",
      });
      useProjectMock.mockReturnValue({
        data: { ...PROJECT, teams: [{ id: "team-new", name: "Infra" }] },
        isLoading: false,
        error: null,
      });
      useTeamMock.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("Team not found"),
      });
    }

    test("redirects the reader to the project's current location", () => {
      arriveOnStalePermalink();

      render(<ProjectDetailPage />);

      expect(replaceMock).toHaveBeenCalledWith(
        "/acme/teams/team-new/projects/project-1"
      );
    });

    test("does not flash 'Project not found' over a project that exists", () => {
      arriveOnStalePermalink();

      render(<ProjectDetailPage />);

      expect(screen.queryByText("Project not found")).toBeNull();
      expect(screen.queryByText("Team not found")).toBeNull();
    });

    test("announces the wait instead of going silent", () => {
      arriveOnStalePermalink();

      render(<ProjectDetailPage />);

      expect(screen.getByRole("status")).toHaveTextContent("Loading project");
    });

    test("preserves the query string and the deep-link fragment", () => {
      arriveOnStalePermalink();
      searchParamsMock.mockReturnValue(new URLSearchParams("tab=issues"));
      const originalHash = globalThis.location.hash;
      globalThis.location.hash = "#risks";

      try {
        render(<ProjectDetailPage />);

        expect(replaceMock).toHaveBeenCalledWith(
          "/acme/teams/team-new/projects/project-1?tab=issues#risks"
        );
      } finally {
        globalThis.location.hash = originalHash;
      }
    });

    test("leaves a permalink that still names a current team alone", () => {
      useProjectMock.mockReturnValue({
        data: { ...PROJECT, teams: [{ id: "team-1", name: "Platform" }] },
        isLoading: false,
        error: null,
      });

      render(<ProjectDetailPage />);

      expect(replaceMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("page-header")).toHaveTextContent("Apollo");
    });

    test("still reports a genuinely missing project instead of redirecting", () => {
      routeParamsMock.mockReturnValue({
        orgSlug: "acme",
        teamId: "team-old",
        projectId: "project-that-does-not-exist",
      });
      useProjectMock.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: null,
      });

      render(<ProjectDetailPage />);

      expect(replaceMock).not.toHaveBeenCalled();
      expect(screen.getByText("Project not found")).toBeInTheDocument();
    });
  });
});
