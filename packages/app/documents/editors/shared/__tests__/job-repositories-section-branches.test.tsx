import type { GitHubBranch } from "@repo/api/src/types/github";
import {
  RepoSource,
  type UseResolvedJobReposResult,
} from "@repo/app/documents/editors/shared/job-repositories/use-resolved-job-repos";
import { JobRepositoriesSection } from "@repo/app/documents/editors/shared/job-repositories-section";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type BranchLookup = {
  branchByRepoId: Record<string, string>;
  branchesByRepoId: Record<string, GitHubBranch[] | undefined>;
};

const mocks = vi.hoisted(() => ({ useDefaultBranches: vi.fn() }));
vi.mock("@repo/app/github/hooks/use-default-branches", () => ({
  useDefaultBranches: mocks.useDefaultBranches,
}));

const PICK_PRIMARY_MESSAGE_REGEX =
  /pick a primary repository before launching this job/i;
const INCLUDE_REPO_A_REGEX = /include org\/repo-a/i;
const PROJECT_OVERRIDE_REGEX = /project override/i;
const TEAM_DEFAULTS_REGEX = /from team defaults/i;
const INCLUDE_REPO_B_REGEX = /include org\/repo-b/i;
const PRIMARY_REPO_A_REGEX = /set org\/repo-a as primary/i;
const PRIMARY_REPO_B_REGEX = /set org\/repo-b as primary/i;
const ADDED_MANUALLY_REGEX = /added manually/i;
const BRANCH_FOR_REPO_A_REGEX = /branch for org\/repo-a/i;
const LOADING_PLACEHOLDER_REGEX = /loading…/i;
const SELECT_BRANCH_PLACEHOLDER_REGEX = /select a branch/i;
const DEFAULT_SUFFIX_REGEX = /main \(default\)/i;
const HOTFIX_OPTION_REGEX = /^hotfix$/i;

const LOOKUP: BranchLookup = {
  branchByRepoId: { "repo-a": "main", "repo-b": "develop" },
  branchesByRepoId: {
    "repo-a": [branch("main", true), branch("feature/x", false)],
    "repo-b": [branch("develop", true)],
  },
};

describe("JobRepositoriesSection selection and branch options", () => {
  beforeEach(() => {
    mocks.useDefaultBranches.mockImplementation(
      ({ repoIds }: { repoIds: string[] }): BranchLookup => ({
        branchByRepoId: pick(LOOKUP.branchByRepoId, repoIds),
        branchesByRepoId: pick(LOOKUP.branchesByRepoId, repoIds),
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("with no seed, blocks the selection until a primary is picked and labels manual picks", () => {
    const onChange = vi.fn();
    const onIncompleteChange = vi.fn();
    renderSection({ onChange, onIncompleteChange });

    expect(screen.getByText(PICK_PRIMARY_MESSAGE_REGEX)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(onIncompleteChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByLabelText(INCLUDE_REPO_B_REGEX));
    expect(screen.getByText(ADDED_MANUALLY_REGEX)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(null);

    fireEvent.click(screen.getByLabelText(PRIMARY_REPO_A_REGEX));
    expect(screen.queryByText(PICK_PRIMARY_MESSAGE_REGEX)).toBeNull();
    expect(screen.getByLabelText(INCLUDE_REPO_B_REGEX)).toBeChecked();
    expect(onIncompleteChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenLastCalledWith({
      primary: { id: "repo-a", fullName: "org/repo-a", branch: "main" },
      additional: [{ fullName: "org/repo-b", branch: "develop" }],
    });
  });

  it("selects a repo as primary in one click when it was not yet included", () => {
    const onChange = vi.fn();
    renderSection({ onChange });

    fireEvent.click(screen.getByLabelText(PRIMARY_REPO_A_REGEX));

    expect(screen.getByLabelText(INCLUDE_REPO_A_REGEX)).toBeChecked();
    expect(screen.getByText(ADDED_MANUALLY_REGEX)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      primary: { id: "repo-a", fullName: "org/repo-a", branch: "main" },
      additional: [],
    });
  });

  it("moves the primary to an already-selected repo without changing its source label", () => {
    const onChange = vi.fn();
    renderSection({
      onChange,
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.ProjectOverride,
        },
        additional: [
          {
            id: "repo-b",
            fullName: "org/repo-b",
            source: RepoSource.TeamDefault,
          },
        ],
      },
    });

    fireEvent.click(screen.getByLabelText(PRIMARY_REPO_B_REGEX));

    expect(screen.queryByText(ADDED_MANUALLY_REGEX)).toBeNull();
    expect(screen.getByText(PROJECT_OVERRIDE_REGEX)).toBeInTheDocument();
    expect(screen.getByText(TEAM_DEFAULTS_REGEX)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({
      primary: { id: "repo-b", fullName: "org/repo-b", branch: "develop" },
      additional: [{ fullName: "org/repo-a", branch: "main" }],
    });
  });

  it("emits a null selection without the primary prompt when a primary is not required", () => {
    const onChange = vi.fn();
    const onIncompleteChange = vi.fn();
    renderSection({ onChange, onIncompleteChange, requirePrimary: false });

    expect(screen.queryByText(PICK_PRIMARY_MESSAGE_REGEX)).toBeNull();
    expect(onIncompleteChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("disables the row controls when the parent disables the section", () => {
    renderSection({
      disabled: true,
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.TeamDefault,
        },
      },
    });

    expect(screen.getByLabelText(INCLUDE_REPO_B_REGEX)).toBeDisabled();
    expect(screen.getByLabelText(PRIMARY_REPO_B_REGEX)).toBeDisabled();
    expect(screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX)).toBeDisabled();
  });

  it("shows a disabled Loading placeholder while a selected repo's branches are in flight", () => {
    mocks.useDefaultBranches.mockReturnValue({
      branchByRepoId: {},
      branchesByRepoId: {},
    } satisfies BranchLookup);
    const onChange = vi.fn();
    renderSection({
      onChange,
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.TeamDefault,
        },
      },
    });

    const trigger = screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX);
    expect(trigger).toBeDisabled();
    expect(screen.getByText(LOADING_PLACEHOLDER_REGEX)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps the picker disabled while branches load even when a default branch is already known", () => {
    mocks.useDefaultBranches.mockReturnValue({
      branchByRepoId: { "repo-a": "main" },
      branchesByRepoId: {},
    } satisfies BranchLookup);
    renderSection({
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.TeamDefault,
        },
      },
    });

    expect(screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX)).toBeDisabled();
    expect(screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX)).toHaveTextContent(
      "main"
    );
  });

  it("shows a disabled Select-a-branch placeholder when the repo has no branches", () => {
    mocks.useDefaultBranches.mockReturnValue({
      branchByRepoId: {},
      branchesByRepoId: { "repo-a": [] },
    } satisfies BranchLookup);
    renderSection({
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.TeamDefault,
        },
      },
    });

    expect(screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX)).toBeDisabled();
    expect(
      screen.getByText(SELECT_BRANCH_PLACEHOLDER_REGEX)
    ).toBeInTheDocument();
  });

  it("lists the effective branch first when the GitHub list lacks it, and marks only defaults", () => {
    mocks.useDefaultBranches.mockReturnValue({
      branchByRepoId: { "repo-a": "hotfix" },
      branchesByRepoId: {
        "repo-a": [branch("main", true), branch("feature/x", false)],
      },
    } satisfies BranchLookup);
    renderSection({
      resolved: {
        primary: {
          id: "repo-a",
          fullName: "org/repo-a",
          source: RepoSource.TeamDefault,
        },
      },
    });

    fireEvent.click(screen.getByLabelText(BRANCH_FOR_REPO_A_REGEX));
    const names = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual(["hotfix", "main (default)", "feature/x"]);
    expect(
      screen.getByRole("option", { name: HOTFIX_OPTION_REGEX })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: DEFAULT_SUFFIX_REGEX })
    ).toBeInTheDocument();
  });
});

function pick<T>(source: Record<string, T>, ids: string[]): Record<string, T> {
  return Object.fromEntries(
    ids.filter((id) => id in source).map((id) => [id, source[id] as T])
  );
}

function makeRepo(id: string, fullName: string) {
  return {
    id: `team-repo-${id}`,
    teamId: "team-1",
    installationRepositoryId: id,
    isDefaultSelected: false,
    isPrimary: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    repository: {
      id,
      installationId: "install-1",
      githubRepoId: id,
      name: fullName.split("/")[1] ?? "",
      owner: fullName.split("/")[0] ?? "",
      fullName,
      private: false,
    },
  };
}

function renderSection({
  onChange = vi.fn(),
  onIncompleteChange,
  requirePrimary,
  disabled,
  resolved = {},
}: {
  onChange?: (selection: unknown) => void;
  onIncompleteChange?: (incomplete: boolean) => void;
  requirePrimary?: boolean;
  disabled?: boolean;
  resolved?: Partial<UseResolvedJobReposResult>;
}) {
  const full: UseResolvedJobReposResult = {
    primary: null,
    additional: [],
    pool: [makeRepo("repo-a", "org/repo-a"), makeRepo("repo-b", "org/repo-b")],
    isLoading: false,
    poolError: null,
    ...resolved,
  };
  return render(
    <JobRepositoriesSection
      collapseWhenSingleRepo={false}
      disabled={disabled}
      onChange={onChange}
      onIncompleteChange={onIncompleteChange}
      requirePrimary={requirePrimary}
      resolved={full}
    />
  );
}

function branch(name: string, isDefault: boolean): GitHubBranch {
  return { name, committedDate: "2026-10-01T00:00:00Z", isDefault };
}
