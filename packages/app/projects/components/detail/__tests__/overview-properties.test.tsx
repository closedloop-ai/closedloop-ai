import { Priority } from "@repo/api/src/types/common";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { buildSettingsPanelRoute } from "@repo/api/src/types/settings-route-links";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { OverviewProperties } from "@repo/app/projects/components/detail/overview-properties";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import type { TeamRepoWithTeamId } from "@repo/app/teams/hooks/use-team-repositories-union";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type PickerProps = {
  projectId: string;
  teams: { id: string; name: string }[];
  currentOverride: unknown;
  currentSettings: unknown;
};
type TestUser = { id: string; name: string; avatarUrl?: string };

const mocks = vi.hoisted(() => ({
  flags: {} as Record<string, boolean>,
  githubConnected: true,
  members: [] as TestUser[],
  memberArgs: vi.fn(),
  union: {
    repositories: [] as unknown[],
    isLoading: false,
    error: null as string | null,
  },
  unionArgs: vi.fn(),
  pickerProps: vi.fn(),
  priorityEditor: vi.fn(),
  pickUser: null as TestUser | null,
  userPopoverProps: vi.fn(),
  datePopoverProps: vi.fn(),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: (key: string) => mocks.flags[key] === true,
}));
vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  useGitHubIntegrationStatus: () => ({
    data: { connected: mocks.githubConnected },
  }),
}));
vi.mock("@repo/app/teams/hooks/use-team-members", () => ({
  useTeamMembers: (args: unknown) => {
    mocks.memberArgs(args);
    return { members: mocks.members, isLoading: false, error: null };
  },
}));
vi.mock("@repo/app/teams/hooks/use-team-repositories-union", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/teams/hooks/use-team-repositories-union")
  >("@repo/app/teams/hooks/use-team-repositories-union");
  return {
    ...actual,
    useTeamRepositoriesUnion: (args: unknown) => {
      mocks.unionArgs(args);
      return mocks.union;
    },
  };
});
vi.mock("@repo/app/projects/components/detail/repo-override-picker", () => ({
  RepoOverridePicker: (props: PickerProps) => {
    mocks.pickerProps(props);
    return <div>{`picker for ${props.projectId}`}</div>;
  },
}));
vi.mock(
  "@repo/app/documents/components/artifact-priority/artifact-priority-editor",
  () => ({
    ArtifactPriorityEditor: (props: {
      priority: string | null;
      onSelect: (priority: string | null) => void;
    }) => {
      mocks.priorityEditor(props);
      return (
        <div>
          <span>{`editor priority=${props.priority}`}</span>
          <button onClick={() => props.onSelect(null)} type="button">
            Clear priority
          </button>
        </div>
      );
    },
  })
);
vi.mock("@repo/design-system/components/ui/user-select-popover", () => ({
  UserSelectPopover: (props: {
    trigger: ReactNode;
    users: TestUser[];
    value: TestUser | null;
    placeholder: string;
    onSelect: (user: TestUser | null) => void;
  }) => {
    mocks.userPopoverProps(props);
    return (
      <div>
        {props.trigger}
        <button onClick={() => props.onSelect(mocks.pickUser)} type="button">
          Choose user
        </button>
      </div>
    );
  },
}));
vi.mock("@repo/design-system/components/ui/date-picker-popover", () => ({
  DatePickerPopover: (props: {
    trigger: ReactNode;
    value: Date | null;
    onSelect: (date: Date | null) => void;
  }) => {
    mocks.datePopoverProps(props);
    return (
      <div>
        {props.trigger}
        <button
          onClick={() => props.onSelect(new Date(2030, 0, 2))}
          type="button"
        >
          Choose date
        </button>
        <button onClick={() => props.onSelect(null)} type="button">
          Clear date
        </button>
      </div>
    );
  },
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/org-x${path}`,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: (props: { href: string; children?: ReactNode }) => (
    <a href={props.href}>{props.children}</a>
  ),
}));

const ADA_PATTERN = /Ada Lovelace/;
const LOADING_PATTERN = /Loading…/;
const SET_DEFAULTS_PATTERN = /Set defaults/;
const ONE_ONLY_PATTERN = /acme\/one$/;
const ONE_PLUS_TWO_PATTERN = /acme\/one \+2/;
const TWO_ONLY_PATTERN = /acme\/two$/;
const ONE_ANY_PATTERN = /acme\/one/;
const CONNECT_LABEL = GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel;

function makeProject(
  overrides: Partial<ProjectWithDetails> = {}
): ProjectWithDetails {
  return {
    id: "project-1",
    organizationId: "org-1",
    name: "Project",
    description: null,
    priority: Priority.High,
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
    teams: [{ id: "team-1", name: "Team One" }],
    ...overrides,
  };
}

function makeRepo(
  installationRepositoryId: string,
  fullName: string,
  flags: { isPrimary?: boolean; isDefaultSelected?: boolean } = {}
): TeamRepoWithTeamId {
  return {
    id: `row-${installationRepositoryId}`,
    teamId: "team-1",
    installationRepositoryId,
    isDefaultSelected: flags.isDefaultSelected ?? false,
    isPrimary: flags.isPrimary ?? false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    repository: {
      id: `gh-${installationRepositoryId}`,
      installationId: "inst",
      githubRepoId: installationRepositoryId,
      fullName,
      name: fullName.split("/")[1],
      owner: fullName.split("/")[0],
      private: false,
    },
  };
}

const handlers = {
  onUpdatePriority: vi.fn(),
  onUpdateAssignee: vi.fn(),
  onUpdateTargetDate: vi.fn(),
};

function renderProps(project: ProjectWithDetails) {
  return render(<OverviewProperties project={project} {...handlers} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.flags = {};
  mocks.githubConnected = true;
  mocks.members = [];
  mocks.pickUser = null;
  mocks.union = { repositories: [], isLoading: false, error: null };
});

describe("OverviewProperties priority", () => {
  it("renders the priority editor, keeps null unset and passes the clear through", () => {
    renderProps(makeProject({ priority: null }));
    expect(screen.getByText("editor priority=null")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear priority" }));
    expect(handlers.onUpdatePriority).toHaveBeenCalledWith(null);
  });

  it("hands a set priority to the editor unchanged", () => {
    renderProps(makeProject({ priority: Priority.High }));
    expect(screen.getByText(`editor priority=${Priority.High}`)).toBeVisible();
  });
});

describe("OverviewProperties assignee and due date", () => {
  it("shows the unassigned label and passes null as the popover value", () => {
    renderProps(makeProject());
    expect(
      screen.getByRole("button", { name: UNASSIGNED_ASSIGNEE_LABEL })
    ).toBeVisible();
    expect(mocks.userPopoverProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        value: null,
        placeholder: UNASSIGNED_ASSIGNEE_LABEL,
      })
    );
  });

  it("shows the assignee name and maps them onto the popover value", () => {
    renderProps(
      makeProject({
        assignee: {
          id: "user-9",
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          avatarUrl: "https://img.example/ada.png",
        },
      })
    );
    expect(screen.getByRole("button", { name: ADA_PATTERN })).toBeVisible();
    expect(mocks.userPopoverProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        value: {
          id: "user-9",
          name: "Ada Lovelace",
          avatarUrl: "https://img.example/ada.png",
        },
      })
    );
  });

  it("omits the avatar url from the popover value when the assignee has none", () => {
    renderProps(
      makeProject({
        assignee: {
          id: "user-9",
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          avatarUrl: null,
        },
      })
    );
    expect(mocks.userPopoverProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        value: { id: "user-9", name: "Ada Lovelace", avatarUrl: undefined },
      })
    );
  });

  it("passes team members to the popover and reads them for the project teams", () => {
    mocks.members = [{ id: "m1", name: "Member One" }];
    renderProps(
      makeProject({
        teams: [
          { id: "team-1", name: "Team One" },
          { id: "team-2", name: "Team Two" },
        ],
      })
    );
    expect(mocks.memberArgs).toHaveBeenLastCalledWith({
      teamIds: ["team-1", "team-2"],
    });
    expect(mocks.userPopoverProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ users: mocks.members })
    );
  });

  it("reports the picked user id and null for a cleared assignee", () => {
    mocks.pickUser = { id: "user-3", name: "Pat" };
    renderProps(makeProject());
    fireEvent.click(screen.getByRole("button", { name: "Choose user" }));
    expect(handlers.onUpdateAssignee).toHaveBeenLastCalledWith("user-3");
    mocks.pickUser = null;
    fireEvent.click(screen.getByRole("button", { name: "Choose user" }));
    expect(handlers.onUpdateAssignee).toHaveBeenLastCalledWith(null);
  });

  it("reports null when the picked user has an empty id", () => {
    mocks.pickUser = { id: "", name: "Nobody" };
    renderProps(makeProject());
    fireEvent.click(screen.getByRole("button", { name: "Choose user" }));
    expect(handlers.onUpdateAssignee).toHaveBeenLastCalledWith(null);
  });

  it("prompts to set a date when none is stored", () => {
    renderProps(makeProject({ targetDate: null }));
    expect(screen.getByRole("button", { name: "Set date" })).toBeVisible();
    expect(mocks.datePopoverProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ value: null })
    );
  });

  it("formats a stored target date and hands the date to the picker", () => {
    renderProps(makeProject({ targetDate: new Date(2025, 5, 15) }));
    expect(screen.getByText("Jun 15, 2025")).toBeVisible();
    expect(screen.queryByText("Set date")).toBeNull();
  });

  it("reports the chosen date and a cleared date", () => {
    renderProps(makeProject());
    fireEvent.click(screen.getByRole("button", { name: "Choose date" }));
    expect(handlers.onUpdateTargetDate).toHaveBeenLastCalledWith(
      new Date(2030, 0, 2)
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
    expect(handlers.onUpdateTargetDate).toHaveBeenLastCalledWith(null);
  });
});

describe("OverviewProperties repos cell", () => {
  it("links to the profile settings panel when GitHub is not connected", () => {
    mocks.githubConnected = false;
    renderProps(makeProject());
    const link = screen.getByRole("link", { name: CONNECT_LABEL });
    expect(link).toHaveAttribute(
      "href",
      `/org-x${buildSettingsPanelRoute({ panel: SettingsPanelId.Profile })}`
    );
    expect(mocks.unionArgs).toHaveBeenLastCalledWith({
      teamIds: ["team-1"],
      enabled: false,
    });
  });

  it("shows the loading summary while team repositories load", () => {
    mocks.union = { repositories: [], isLoading: true, error: null };
    renderProps(makeProject());
    expect(screen.getByRole("button", { name: LOADING_PATTERN })).toBeVisible();
    expect(mocks.unionArgs).toHaveBeenLastCalledWith({
      teamIds: ["team-1"],
      enabled: true,
    });
  });

  it("asks to set defaults when a multi-team project has no override", () => {
    mocks.union = {
      repositories: [makeRepo("r1", "acme/one", { isPrimary: true })],
      isLoading: false,
      error: null,
    };
    renderProps(
      makeProject({
        teams: [
          { id: "team-1", name: "Team One" },
          { id: "team-2", name: "Team Two" },
        ],
      })
    );
    expect(
      screen.getByRole("button", { name: SET_DEFAULTS_PATTERN })
    ).toBeVisible();
  });

  it("asks to set defaults when a single team has no primary repository", () => {
    mocks.union = {
      repositories: [makeRepo("r1", "acme/one")],
      isLoading: false,
      error: null,
    };
    renderProps(makeProject());
    expect(
      screen.getByRole("button", { name: SET_DEFAULTS_PATTERN })
    ).toBeVisible();
  });

  it("names the primary repository alone when it is the only default", () => {
    mocks.union = {
      repositories: [
        makeRepo("r1", "acme/one", { isPrimary: true }),
        makeRepo("r2", "acme/two"),
      ],
      isLoading: false,
      error: null,
    };
    renderProps(makeProject());
    expect(
      screen.getByRole("button", { name: ONE_ONLY_PATTERN })
    ).toBeVisible();
  });

  it("appends the count of extra default repositories to the primary name", () => {
    mocks.union = {
      repositories: [
        makeRepo("r1", "acme/one", { isPrimary: true }),
        makeRepo("r2", "acme/two", { isDefaultSelected: true }),
        makeRepo("r3", "acme/three", { isDefaultSelected: true }),
      ],
      isLoading: false,
      error: null,
    };
    renderProps(makeProject());
    expect(
      screen.getByRole("button", { name: ONE_PLUS_TWO_PATTERN })
    ).toBeVisible();
  });

  it("summarizes a stored override over the inherited team defaults", () => {
    mocks.union = {
      repositories: [
        makeRepo("r1", "acme/one", { isPrimary: true }),
        makeRepo("r2", "acme/two"),
      ],
      isLoading: false,
      error: null,
    };
    renderProps(
      makeProject({
        settings: {
          repositoryOverrides: {
            selectedRepoIds: ["r2"],
            primaryRepoId: "r2",
          },
        },
      })
    );
    expect(
      screen.getByRole("button", { name: TWO_ONLY_PATTERN })
    ).toBeVisible();
  });

  it("gives the picker the stored override and the project when the cell opens", () => {
    mocks.union = {
      repositories: [makeRepo("r1", "acme/one", { isPrimary: true })],
      isLoading: false,
      error: null,
    };
    const settings = {
      other: "kept",
      repositoryOverrides: { selectedRepoIds: ["r1"], primaryRepoId: "r1" },
    };
    renderProps(makeProject({ settings }));
    expect(screen.queryByText("picker for project-1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ONE_ANY_PATTERN }));
    expect(screen.getByText("picker for project-1")).toBeVisible();
    expect(mocks.pickerProps).toHaveBeenLastCalledWith({
      projectId: "project-1",
      teams: [{ id: "team-1", name: "Team One" }],
      currentOverride: settings.repositoryOverrides,
      currentSettings: settings,
    });
  });

  it("passes no override to the picker when the stored one is invalid", () => {
    mocks.union = {
      repositories: [makeRepo("r1", "acme/one", { isPrimary: true })],
      isLoading: false,
      error: null,
    };
    renderProps(
      makeProject({
        settings: {
          repositoryOverrides: { selectedRepoIds: ["r1"], primaryRepoId: "zz" },
        },
      })
    );
    fireEvent.click(screen.getByRole("button", { name: ONE_ANY_PATTERN }));
    expect(mocks.pickerProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentOverride: undefined })
    );
  });
});
