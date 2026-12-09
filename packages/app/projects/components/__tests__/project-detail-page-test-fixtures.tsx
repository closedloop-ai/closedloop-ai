import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import {
  type ProjectDetailHeaderInput,
  ProjectDetailPage,
} from "@repo/app/projects/components/project-detail-page";
import { useProjectNavOrigin } from "@repo/app/projects/hooks/use-project-nav-origin";
import {
  fireEvent,
  type RenderResult,
  render,
  screen,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, type Mock, vi } from "vitest";

export type TabName =
  | "all"
  | "overview"
  | "documents"
  | "issues"
  | "plans"
  | "branches";

const mocks = vi.hoisted(() => {
  const mock = (): Mock => vi.fn();
  return {
    project: { data: undefined, isLoading: false, error: null } as {
      data: unknown;
      isLoading: boolean;
      error: Error | null;
    },
    team: { data: undefined, isLoading: false, error: null } as {
      data: unknown;
      isLoading: boolean;
      error: Error | null;
    },
    tabReady: true,
    continuousScroll: false,
    permalinkRedirect: null as string | null,
    permalinkArgs: mock(),
    search: "",
    navigate: mock(),
    tab: "all" as string,
    setActiveTab: mock(),
    tabConfig: mock(),
    tree: {
      data: "flat-tree" as unknown,
      isError: false,
      isLoadingError: false,
      isLoading: false,
      refetch: mock(),
    },
    treeOpts: mock(),
    hierarchy: {
      data: "hierarchy-tree" as unknown,
      isError: false,
      isLoadingError: false,
      isLoading: false,
      refetch: mock(),
      refetchMerged: mock(),
      hasNextPage: undefined as boolean | undefined,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      loadMore: mock(),
    },
    hierarchyOpts: mock(),
    favorite: false,
    toggleFavorite: { isPending: false, mutate: mock() },
    status: { isPending: false, handleUpdateStatus: mock() },
    statusOptions: mock(),
    remove: { isPending: false, mutateAsync: mock() },
    owner: { mutate: mock() },
    priority: { mutate: mock() },
    dueDate: { mutate: mock() },
    listProps: mock(),
  };
});

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProject: () => mocks.project,
  useIsFavorite: () => mocks.favorite,
  useToggleFavorite: () => mocks.toggleFavorite,
  useProjectStatusHandler: (options: unknown) => {
    mocks.statusOptions(options);
    return mocks.status;
  },
  useDeleteProject: () => mocks.remove,
  useUpdateProjectAssignee: () => mocks.owner,
  useUpdateProjectPriority: () => mocks.priority,
  useUpdateProjectTargetDate: () => mocks.dueDate,
}));
vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeam: () => mocks.team,
}));
vi.mock("@repo/app/shared/hooks/use-remembered-tab", () => ({
  useRememberedTab: (declaration: unknown, persistKey: string) => {
    mocks.tabConfig({ declaration, persistKey });
    return {
      activeTab: mocks.tab,
      isReady: mocks.tabReady,
      setActiveTab: mocks.setActiveTab,
    };
  },
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/feature-flags/use-feature-flag-enabled")
    >()),
    useFeatureFlagGateOptional: (key: string) => ({
      enabled:
        key === CONTINUOUS_SCROLL_LISTS_FLAG_KEY && mocks.continuousScroll,
      isReady: true,
      isResolved: true,
    }),
  })
);
vi.mock("@repo/app/projects/hooks/use-project-tree", () => ({
  useProjectTreeWithDetails: (id: string, opts: unknown) => {
    mocks.treeOpts(id, opts);
    return mocks.tree;
  },
  useProjectTreeRootPages: (id: string, opts: unknown) => {
    mocks.hierarchyOpts(id, opts);
    return mocks.hierarchy;
  },
}));
vi.mock(
  "@repo/app/projects/hooks/use-project-permalink-canonicalization",
  async () => {
    const actual = await vi.importActual<
      typeof import("@repo/app/projects/hooks/use-project-permalink-canonicalization")
    >("@repo/app/projects/hooks/use-project-permalink-canonicalization");
    return {
      ...actual,
      useProjectPermalinkCanonicalization: (args: unknown) => {
        mocks.permalinkArgs(args);
        return mocks.permalinkRedirect;
      },
    };
  }
);
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/org-x${path}`,
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate }),
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => ({ toString: () => mocks.search }),
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, ...rest }: ComponentProps<"a">) => (
    <a {...rest}>{children}</a>
  ),
}));
vi.mock("@repo/app/projects/components/project-artifact-list", () => ({
  ProjectArtifactList: (props: {
    category: string;
    onRefresh: () => Promise<unknown>;
    onRetry: () => void;
    onRequestCreate: () => void;
    loadMoreRootPages: () => void;
    tabs?: ReactNode;
    tree: unknown;
  }) => {
    mocks.listProps({ ...props, navOrigin: useProjectNavOrigin() });
    return (
      <div>
        {props.tabs}
        <span>{`list category=${props.category}`}</span>
        <button onClick={props.onRetry} type="button">
          List retry
        </button>
        <button onClick={props.onRequestCreate} type="button">
          List create
        </button>
        <button
          onClick={() => {
            props.onRefresh();
          }}
          type="button"
        >
          List refresh
        </button>
      </div>
    );
  },
}));
vi.mock("@repo/app/projects/components/editable-project-title", () => ({
  EditableProjectTitle: (props: { initialTitle: string }) => (
    <span>{`title:${props.initialTitle}`}</span>
  ),
}));
vi.mock("@repo/app/projects/components/editable-project-description", () => ({
  EditableProjectDescription: (props: { initialDescription: string }) => (
    <span>{`description:[${props.initialDescription}]`}</span>
  ),
}));
vi.mock("@repo/app/projects/components/detail/overview-properties", () => ({
  OverviewProperties: (props: {
    onUpdateAssignee: (id: string | null) => void;
    onUpdatePriority: (priority: "HIGH" | null) => void;
    onUpdateTargetDate: (date: Date | null) => void;
  }) => (
    <div>
      <button onClick={() => props.onUpdateAssignee("user-2")} type="button">
        Overview assignee
      </button>
      <button onClick={() => props.onUpdatePriority("HIGH")} type="button">
        Overview priority
      </button>
      <button
        onClick={() => props.onUpdateTargetDate(new Date(2030, 0, 2))}
        type="button"
      >
        Overview date
      </button>
    </div>
  ),
}));
vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({
    IssueCreationDialog: (props: {
      open: boolean;
      fixedProject?: boolean;
      initialDraft?: { projectId?: string | null; teamId?: string | null };
    }) =>
      props.open ? (
        <div>{`issue composer ${props.initialDraft?.projectId} ${props.initialDraft?.teamId} fixed:${props.fixedProject === true}`}</div>
      ) : null,
  })
);
vi.mock("@repo/app/projects/components/detail/create-document-modal", () => ({
  CreateDocumentModal: (props: {
    open: boolean;
    documentType: string;
    projectId: string;
    teamId: string;
  }) =>
    props.open ? (
      <div>{`document modal ${props.documentType} ${props.projectId} ${props.teamId}`}</div>
    ) : null,
}));
vi.mock("@repo/app/projects/components/detail/project-rename-dialog", () => ({
  ProjectRenameDialog: (props: {
    open: boolean;
    currentName: string;
    projectId: string;
  }) =>
    props.open ? (
      <div>{`rename dialog ${props.currentName} ${props.projectId}`}</div>
    ) : null,
}));
vi.mock("@repo/app/shared/components/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: (props: {
    open: boolean;
    itemName: string;
    title: string;
    isPending: boolean;
    onConfirm: () => Promise<boolean>;
  }) =>
    props.open ? (
      <div>
        <span>{`delete ${props.title} ${props.itemName} pending=${props.isPending}`}</span>
        <button
          onClick={() => {
            props.onConfirm().catch(() => undefined);
          }}
          type="button"
        >
          Confirm delete
        </button>
      </div>
    ) : null,
}));

export const CUSTOM_HEADER_PATTERN = /custom header/;
export const LIST_CATEGORY_PATTERN = /list category=/;
export const PROJECT_ID = "project-1";
export const TEAM_ID = "team-1";
export const PROJECTS_HREF = `/org-x/teams/${TEAM_ID}/projects`;

export function makeProject(
  overrides: Partial<ProjectWithDetails> = {}
): ProjectWithDetails {
  return {
    id: PROJECT_ID,
    organizationId: "org-1",
    name: "Roadmap",
    description: "Project description",
    priority: null,
    status: ProjectStatus.InProgress,
    assigneeId: null,
    createdById: "user-1",
    slug: "PRO-1",
    targetDate: null,
    codebaseSummary: null,
    lastIndexedAt: null,
    settings: {},
    sortOrder: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    completionPercentage: 0,
    teams: [{ id: TEAM_ID, name: "Team One" }],
    ...overrides,
  };
}

export function setLoaded(project: ProjectWithDetails = makeProject()) {
  mocks.project = { data: project, isLoading: false, error: null };
  mocks.team = {
    data: { id: TEAM_ID, name: "Team One" },
    isLoading: false,
    error: null,
  };
}

export function setTab(tab: TabName) {
  mocks.tab = tab;
}

export function renderPage(
  renderHeader?: (input: ProjectDetailHeaderInput) => ReactNode
): RenderResult {
  return render(
    <ProjectDetailPage
      projectId={PROJECT_ID}
      renderHeader={renderHeader}
      teamId={TEAM_ID}
    />
  );
}

export function openMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions" }), {
    key: "Enter",
  });
}

export function clickMenuItem(name: string) {
  openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permalinkRedirect = null;
  mocks.search = "";
  mocks.tab = "all";
  mocks.tabReady = true;
  mocks.continuousScroll = false;
  mocks.favorite = false;
  mocks.toggleFavorite = { isPending: false, mutate: vi.fn() };
  mocks.status = { isPending: false, handleUpdateStatus: vi.fn() };
  mocks.remove = { isPending: false, mutateAsync: vi.fn() };
  mocks.tree = {
    data: "flat-tree",
    isError: false,
    isLoadingError: false,
    isLoading: false,
    refetch: vi.fn(),
  };
  mocks.hierarchy = {
    data: "hierarchy-tree",
    isError: false,
    isLoadingError: false,
    isLoading: false,
    refetch: vi.fn(),
    refetchMerged: vi.fn(),
    hasNextPage: undefined,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    loadMore: vi.fn(),
  };
  setLoaded();
});

export { mocks };

export function projectPage(
  props: Partial<ComponentProps<typeof ProjectDetailPage>> = {}
) {
  return (
    <ProjectDetailPage projectId={PROJECT_ID} teamId={TEAM_ID} {...props} />
  );
}
