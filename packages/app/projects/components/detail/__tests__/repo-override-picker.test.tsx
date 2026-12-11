import type { JsonObject } from "@repo/api/src/types/common";
import type { RepositoryOverrides } from "@repo/api/src/types/project";
import type { TeamRepository } from "@repo/api/src/types/teams";
import { RepoOverridePicker } from "@repo/app/projects/components/detail/repo-override-picker";
import {
  TEAM_REPOSITORIES_LOAD_FAILURE,
  type TeamRepoWithTeamId,
} from "@repo/app/teams/hooks/use-team-repositories-union";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type UnionState = {
  repositories: TeamRepoWithTeamId[];
  isLoading: boolean;
  error: string | null;
};

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  unionArgs: vi.fn(),
  union: {
    repositories: [],
    isLoading: false,
    error: null,
  } as UnionState,
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useUpdateProject: () => ({ mutate: mocks.mutate }),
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

const EMPTY_COPY_PATTERN = /No repositories curated/;
const SAVE_LABEL = "Save defaults";
const ONE_TEAM = [{ id: "team-1", name: "Team One" }];
const TWO_TEAMS = [...ONE_TEAM, { id: "team-2", name: "Team Two" }];

function makeRepo(
  installationRepositoryId: string,
  fullName: string,
  flags: { isPrimary?: boolean; isDefaultSelected?: boolean } = {}
): TeamRepoWithTeamId {
  const row: TeamRepository = {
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
  return { ...row, teamId: "team-1" };
}

function setRepos(repositories: TeamRepoWithTeamId[]) {
  mocks.union = { repositories, isLoading: false, error: null };
}

function renderPicker(
  props: {
    teams?: { id: string; name: string }[];
    currentOverride?: RepositoryOverrides;
    currentSettings?: JsonObject;
    enabled?: boolean;
  } = {}
) {
  return render(
    <RepoOverridePicker
      currentOverride={props.currentOverride}
      currentSettings={props.currentSettings ?? {}}
      enabled={props.enabled}
      projectId="project-1"
      teams={props.teams ?? ONE_TEAM}
    />
  );
}

const checkbox = (name: string) =>
  screen.getByRole("checkbox", { name: `Default-select ${name}` });
const radio = (name: string) =>
  screen.getByRole("radio", { name: `Set ${name} as primary` });
const saveButton = () => screen.getByRole("button", { name: SAVE_LABEL });

beforeEach(() => {
  vi.clearAllMocks();
  setRepos([]);
});

describe("RepoOverridePicker states", () => {
  it("renders the loading line while the union is loading", () => {
    mocks.union = { repositories: [], isLoading: true, error: null };
    renderPicker();
    expect(screen.getByText("Loading team repositories...")).toBeVisible();
    expect(screen.queryByRole("button", { name: SAVE_LABEL })).toBeNull();
  });

  it("renders the load failure instead of the empty copy when the read failed", () => {
    mocks.union = {
      repositories: [],
      isLoading: false,
      error: TEAM_REPOSITORIES_LOAD_FAILURE,
    };
    renderPicker();
    expect(screen.getByText(TEAM_REPOSITORIES_LOAD_FAILURE)).toBeVisible();
    expect(screen.queryByText(EMPTY_COPY_PATTERN)).toBeNull();
  });

  it("renders singular empty copy for a single team", () => {
    renderPicker({ teams: ONE_TEAM });
    expect(
      screen.getByText(
        "No repositories curated on this project's team. Add repositories on the team configuration page first."
      )
    ).toBeVisible();
  });

  it("renders plural empty copy for several teams", () => {
    renderPicker({ teams: TWO_TEAMS });
    expect(
      screen.getByText(
        "No repositories curated on this project's teams. Add repositories on the team configuration page first."
      )
    ).toBeVisible();
  });

  it("passes team ids and the enabled flag to the union hook, defaulting to enabled", () => {
    renderPicker({ teams: TWO_TEAMS });
    expect(mocks.unionArgs).toHaveBeenLastCalledWith({
      teamIds: ["team-1", "team-2"],
      enabled: true,
    });
    renderPicker({ teams: ONE_TEAM, enabled: false });
    expect(mocks.unionArgs).toHaveBeenLastCalledWith({
      teamIds: ["team-1"],
      enabled: false,
    });
  });

  it("shows the multi-team hint only for several teams with no override", () => {
    setRepos([makeRepo("r1", "acme/one")]);
    const hint =
      "This project belongs to multiple teams. Set default repos to streamline job launches.";
    const { unmount } = renderPicker({ teams: TWO_TEAMS });
    expect(screen.getByText(hint)).toBeVisible();
    unmount();

    const withOverride = renderPicker({
      teams: TWO_TEAMS,
      currentOverride: { selectedRepoIds: ["r1"], primaryRepoId: "r1" },
    });
    expect(screen.queryByText(hint)).toBeNull();
    withOverride.unmount();

    renderPicker({ teams: ONE_TEAM });
    expect(screen.queryByText(hint)).toBeNull();
  });
});

describe("RepoOverridePicker selection", () => {
  const repos = () => [
    makeRepo("r1", "acme/one", { isPrimary: true }),
    makeRepo("r2", "acme/two", { isDefaultSelected: true }),
    makeRepo("r3", "acme/three"),
  ];

  it("seeds checkboxes and primary from the single-team inherited defaults", () => {
    setRepos(repos());
    renderPicker();
    expect(checkbox("acme/one")).toBeChecked();
    expect(checkbox("acme/two")).toBeChecked();
    expect(checkbox("acme/three")).not.toBeChecked();
    expect(radio("acme/one")).toBeChecked();
    expect(radio("acme/two")).not.toBeChecked();
  });

  it("enables Save for inherited defaults when no override is stored", () => {
    setRepos(repos());
    renderPicker();
    expect(saveButton()).toBeEnabled();
  });

  it("saves inherited defaults merged into the existing settings", () => {
    setRepos(repos());
    renderPicker({ currentSettings: { keep: "me" } });
    fireEvent.click(saveButton());
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({
      id: "project-1",
      settings: {
        keep: "me",
        repositoryOverrides: {
          selectedRepoIds: ["r1", "r2"],
          primaryRepoId: "r1",
        },
      },
    });
  });

  it("leaves nothing selected and Save disabled for a multi-team project with no override", () => {
    setRepos(repos());
    renderPicker({ teams: TWO_TEAMS });
    expect(checkbox("acme/one")).not.toBeChecked();
    expect(checkbox("acme/two")).not.toBeChecked();
    expect(radio("acme/one")).not.toBeChecked();
    expect(saveButton()).toBeDisabled();
  });

  it("disables Save when the stored override equals what is selected", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1", "r3"], primaryRepoId: "r3" },
    });
    expect(checkbox("acme/three")).toBeChecked();
    expect(radio("acme/three")).toBeChecked();
    expect(saveButton()).toBeDisabled();
  });

  it("ignores stored ids that left the team pool when comparing", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: {
        selectedRepoIds: ["r1", "removed"],
        primaryRepoId: "r1",
      },
    });
    expect(checkbox("acme/one")).toBeChecked();
    expect(saveButton()).toBeDisabled();
  });

  it("enables Save and saves in selection order after checking another repo", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1"], primaryRepoId: "r1" },
    });
    expect(saveButton()).toBeDisabled();
    fireEvent.click(checkbox("acme/two"));
    expect(checkbox("acme/two")).toBeChecked();
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(mocks.mutate).toHaveBeenCalledWith({
      id: "project-1",
      settings: {
        repositoryOverrides: {
          selectedRepoIds: ["r1", "r2"],
          primaryRepoId: "r1",
        },
      },
    });
  });

  it("enables Save when one repo is swapped for another of the same count", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1", "r2"], primaryRepoId: "r1" },
    });
    fireEvent.click(checkbox("acme/two"));
    fireEvent.click(checkbox("acme/three"));
    expect(saveButton()).toBeEnabled();
  });

  it("enables Save after unchecking a non-primary repo", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1", "r2"], primaryRepoId: "r1" },
    });
    fireEvent.click(checkbox("acme/two"));
    expect(checkbox("acme/two")).not.toBeChecked();
    expect(radio("acme/one")).toBeChecked();
    expect(saveButton()).toBeEnabled();
  });

  it("clears the primary and disables Save when the primary is unchecked", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1", "r2"], primaryRepoId: "r1" },
    });
    fireEvent.click(checkbox("acme/one"));
    expect(checkbox("acme/one")).not.toBeChecked();
    expect(radio("acme/one")).not.toBeChecked();
    expect(saveButton()).toBeDisabled();
  });

  it("adds an unselected repo to the selection when it becomes primary", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1"], primaryRepoId: "r1" },
    });
    fireEvent.click(radio("acme/three"));
    expect(checkbox("acme/three")).toBeChecked();
    expect(radio("acme/three")).toBeChecked();
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(mocks.mutate).toHaveBeenCalledWith({
      id: "project-1",
      settings: {
        repositoryOverrides: {
          selectedRepoIds: ["r1", "r3"],
          primaryRepoId: "r3",
        },
      },
    });
  });

  it("keeps the selection when an already selected repo becomes primary", () => {
    setRepos(repos());
    renderPicker({
      currentOverride: { selectedRepoIds: ["r1", "r2"], primaryRepoId: "r1" },
    });
    fireEvent.click(radio("acme/two"));
    expect(checkbox("acme/one")).toBeChecked();
    expect(checkbox("acme/two")).toBeChecked();
    expect(radio("acme/two")).toBeChecked();
    expect(saveButton()).toBeEnabled();
  });

  it("resyncs local state when the stored override changes", () => {
    setRepos(repos());
    const view = renderPicker({
      currentOverride: { selectedRepoIds: ["r1"], primaryRepoId: "r1" },
    });
    view.rerender(
      <RepoOverridePicker
        currentOverride={{ selectedRepoIds: ["r2", "r3"], primaryRepoId: "r3" }}
        currentSettings={{}}
        projectId="project-1"
        teams={ONE_TEAM}
      />
    );
    expect(checkbox("acme/one")).not.toBeChecked();
    expect(checkbox("acme/two")).toBeChecked();
    expect(radio("acme/three")).toBeChecked();
  });

  it("bolds only the primary repo name", () => {
    setRepos(repos());
    renderPicker();
    expect(screen.getByTitle("acme/one")).toHaveClass("font-semibold");
    expect(screen.getByTitle("acme/two")).not.toHaveClass("font-semibold");
  });
});
