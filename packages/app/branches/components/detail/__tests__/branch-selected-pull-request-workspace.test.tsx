import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeBranchDetail } from "../../../__tests__/branch-fixtures";
import {
  BRANCH_NO_PULL_REQUEST_OPENED,
  BRANCH_OUTCOME_BREAKDOWN_TITLE,
  BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED,
} from "../../../lib/branch-outcome-copy";
import { BRANCHES_RETRY_LABEL } from "../../branches-empty-state";
import {
  BRANCH_FILES_EVIDENCE_UNAVAILABLE,
  BRANCH_FILES_NO_PULL_REQUEST,
} from "../branch-files-changed-panel";
import { BRANCH_CARD_LABEL } from "../branch-lifecycle-cards";
import { BranchSelectedPullRequestWorkspace } from "../branch-selected-pull-request-workspace";

vi.mock(
  "../../../hooks/use-branch-selected-pull-request-files",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../hooks/use-branch-selected-pull-request-files")
    >()),
    useBranchSelectedPullRequestFiles: () => ({
      data: undefined,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    }),
  })
);

vi.mock("../../../hooks/use-branches", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../hooks/use-branches")>()),
  useBranchComments: () => ({
    data: undefined,
    isError: false,
    isLoading: false,
  }),
}));

const refetchSelectedDetail = vi.hoisted(() => vi.fn());
const selectedDetailRead = vi.hoisted(() => ({
  current: { isError: true, isPending: false },
}));

vi.mock("../../../hooks/use-branch-selected-pull-request-detail", () => ({
  useBranchSelectedPullRequestDetail: () => ({
    data: undefined,
    isError: selectedDetailRead.current.isError,
    isFetching: false,
    isPending: selectedDetailRead.current.isPending,
    isSuccess: false,
    refetch: refetchSelectedDetail,
  }),
}));

beforeEach(() => {
  selectedDetailRead.current = { isError: true, isPending: false };
});

describe("BranchSelectedPullRequestWorkspace", () => {
  it("keeps Branch-owned cost visible without rendering the wrong PR when an explicit read fails", () => {
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
          selection={{
            repositoryFullName: "octo/repo",
            pullRequestNumber: 43,
          }}
        />
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByText("Pull request details unavailable")
    ).toBeInTheDocument();
    expect(screen.getByText("Cost breakdown")).toBeInTheDocument();
    expect(screen.queryByText("Current description")).not.toBeInTheDocument();
    expect(screen.queryByText("Files changed")).not.toBeInTheDocument();
  });

  it("offers a retry of the failed selected-PR read", () => {
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
          selection={{
            repositoryFullName: "octo/repo",
            pullRequestNumber: 43,
          }}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.click(screen.getByRole("button", { name: BRANCHES_RETRY_LABEL }));
    expect(refetchSelectedDetail).toHaveBeenCalledOnce();
  });
});

describe("BranchSelectedPullRequestWorkspace lifecycle layout (ISS-14926)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-10T13:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the lifecycle layout by default, with no feature flag enabled", () => {
    render(
      <BranchSelectedPullRequestWorkspace
        branchId="branch-1"
        detail={noPullRequestDetail()}
      />,
      { wrapper: AppCoreStoryProviders }
    );

    expect(
      screen.getByRole("region", { name: BRANCH_STATE_REGION })
    ).toBeInTheDocument();
    expect(screen.getByText(BRANCH_CARD_LABEL.SpendSoFar)).toBeInTheDocument();
  });

  it("keeps the selected pull request's evidence region around the layout", () => {
    renderWorkspace(detail());

    const evidence = screen.getByRole("region", {
      name: "Branch and pull request #42 evidence",
    });
    expect(
      within(evidence).getByRole("region", { name: BRANCH_STATE_REGION })
    ).toBeInTheDocument();
  });

  it("AC-7: an in-progress branch keeps the outcome breakdown mounted, collapsed until opened", () => {
    renderWorkspace(detail());

    const toggle = screen.getByRole("button", {
      name: BRANCH_OUTCOME_BREAKDOWN_TITLE,
    });
    const breakdown = screen.getByText(
      BRANCH_METRIC_DICTIONARY[BranchMetricId.LeadTime].label
    );
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(breakdown).not.toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(breakdown).toBeVisible();
  });

  it("AC-1, AC-3: the tab leads with the state header and the four cards in order", () => {
    renderWorkspace(noPullRequestDetail());

    const state = screen.getByRole("region", { name: BRANCH_STATE_REGION });
    const labels = [
      BRANCH_CARD_LABEL.SpendSoFar,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ].map((label) => screen.getByText(label));
    expect(
      state.compareDocumentPosition(
        screen.getByText(BRANCH_CARD_LABEL.SpendSoFar)
      )
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const [index, label] of labels.entries()) {
      const next = labels[index + 1];
      if (next) {
        expect(label.compareDocumentPosition(next)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING
        );
      }
    }
  });

  it("AC-1, AC-6: a quiet branch with nothing running reads Stale, with the potentially-wasted cost card", () => {
    vi.setSystemTime(new Date("2026-06-20T12:00:00.000Z"));
    renderWorkspace(noPullRequestDetail());

    const state = within(
      screen.getByRole("region", { name: BRANCH_STATE_REGION })
    );
    expect(state.getByText("Stale")).toBeInTheDocument();
    expect(
      screen.getByText(BRANCH_CARD_LABEL.PotentiallyWasted)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_CARD_LABEL.SpendSoFar)
    ).not.toBeInTheDocument();
  });

  it("AC-2: with no pull request, absence is stated once and the pull-request panels collapse", () => {
    renderWorkspace(noPullRequestDetail());

    expect(screen.getAllByText(BRANCH_NO_PULL_REQUEST_OPENED)).toHaveLength(1);
    expect(screen.getByText("Cost breakdown")).toBeInTheDocument();
    expect(screen.queryByText("Files changed")).not.toBeInTheDocument();
    expect(screen.queryByText("Checks & review")).not.toBeInTheDocument();
  });

  it("AC-2: with the history read incomplete, the confirmed-absence sentence does not render", () => {
    renderWorkspace(
      noPullRequestDetail(
        BranchAssociatedPullRequestCompletenessState.Unavailable
      )
    );

    expect(
      screen.queryByText(BRANCH_NO_PULL_REQUEST_OPENED)
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: BRANCH_STATE_REGION })
    ).toBeInTheDocument();
  });

  it("AC-7: with a pull request, the pull request, its checks and its files stay reachable", () => {
    renderWorkspace(detail());

    expect(screen.getByText("Checks & review")).toBeInTheDocument();
    expect(screen.getByText("Files changed")).toBeInTheDocument();
    expect(screen.getByText("Cost breakdown")).toBeInTheDocument();
  });

  it.each([
    { isError: false, isPending: true },
    { isError: true, isPending: false },
  ])("keeps branch age while selected PR evidence is unsettled: %o", (read) => {
    selectedDetailRead.current = read;
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={{ ...detail(), status: BranchStatus.Merged }}
          selection={{ repositoryFullName: "octo/repo", pullRequestNumber: 43 }}
        />
      </AppCoreStoryProviders>
    );
    expect(screen.getByText(BRANCH_CARD_LABEL.BranchAge)).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_CARD_LABEL.LeadTime)
    ).not.toBeInTheDocument();
  });

  it("AC-5: a failed selected-PR read replaces only the pull-request group and keeps its retry", () => {
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
          selection={{
            repositoryFullName: "octo/repo",
            pullRequestNumber: 43,
          }}
        />
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByRole("region", { name: BRANCH_STATE_REGION })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Pull request details unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByText("Files changed")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: BRANCHES_RETRY_LABEL }));
    expect(refetchSelectedDetail).toHaveBeenCalled();
  });

  it("AC-5: a pull-request switch keeps the selector mounted and focused and the breakdown's open state", () => {
    const view = render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
        />
      </AppCoreStoryProviders>
    );
    fireEvent.click(
      screen.getByRole("button", { name: BRANCH_OUTCOME_BREAKDOWN_TITLE })
    );
    const selector = screen.getByRole("combobox", { name: "Pull request" });
    selector.focus();
    expect(selector).toHaveFocus();

    selectedDetailRead.current = { isError: false, isPending: true };
    view.rerender(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
          selection={{ repositoryFullName: "octo/repo", pullRequestNumber: 43 }}
        />
      </AppCoreStoryProviders>
    );
    expect(
      screen.getByRole("status", { name: "Loading selected pull request" })
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Pull request" })).toBe(
      selector
    );
    expect(selector).toHaveFocus();

    selectedDetailRead.current = { isError: false, isPending: false };
    view.rerender(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
        />
      </AppCoreStoryProviders>
    );
    expect(
      screen.getByRole("button", { name: BRANCH_OUTCOME_BREAKDOWN_TITLE })
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("AC-5: while a selected pull request loads, the header stays and the pull-request group shows the loading state", () => {
    selectedDetailRead.current = { isError: false, isPending: true };
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={detail()}
          selection={{
            repositoryFullName: "octo/repo",
            pullRequestNumber: 43,
          }}
        />
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByRole("region", { name: BRANCH_STATE_REGION })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading selected pull request" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Files changed")).not.toBeInTheDocument();
  });
});

describe("BranchSelectedPullRequestWorkspace single pull request caveat (ISS-14926 Q5)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-10T13:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("states the unconfirmed sentence for a single unobserved pull request, with the selector hidden", () => {
    renderWorkspace(
      singlePullRequestDetail({
        lifecycleObserved: false,
        completeness: BranchAssociatedPullRequestCompletenessState.Complete,
      })
    );

    expect(
      screen.queryByRole("combobox", { name: "Pull request" })
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByText(BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED)
    ).toHaveLength(1);
    expect(
      screen
        .getByText(BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED)
        .compareDocumentPosition(screen.getByText("Checks & review"))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("states the partial-history sentence for a single pull request whose history is incomplete", () => {
    renderWorkspace(
      singlePullRequestDetail({
        completeness: BranchAssociatedPullRequestCompletenessState.Incomplete,
      })
    );

    expect(screen.getAllByText(PARTIAL_HISTORY_SENTENCE)).toHaveLength(1);
  });

  it("states neither sentence for a single confirmed pull request with complete history", () => {
    renderWorkspace(
      singlePullRequestDetail({
        completeness: BranchAssociatedPullRequestCompletenessState.Complete,
      })
    );

    expect(screen.getByText("Checks & review")).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(PARTIAL_HISTORY_SENTENCE)
    ).not.toBeInTheDocument();
  });

  it("states the partial-history sentence once, through the selector, with several pull requests", () => {
    const multi = detail();
    renderWorkspace({
      ...multi,
      associatedPullRequests: multi.associatedPullRequests && {
        ...multi.associatedPullRequests,
        completeness: {
          ...multi.associatedPullRequests.completeness,
          state: BranchAssociatedPullRequestCompletenessState.Incomplete,
        },
      },
    });

    expect(
      screen.getByRole("combobox", { name: "Pull request" })
    ).toBeInTheDocument();
    expect(screen.getAllByText(PARTIAL_HISTORY_SENTENCE)).toHaveLength(1);
  });
});

describe("BranchSelectedPullRequestWorkspace single pull request with no default selection (ISS-14926 Q7)", () => {
  it("AC-5: shows the selector with its placeholder, and choosing the pull request selects it", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <AppCoreStoryProviders>
        <BranchSelectedPullRequestWorkspace
          branchId="branch-1"
          detail={unselectedSinglePullRequestDetail()}
          onSelectionChange={onSelectionChange}
        />
      </AppCoreStoryProviders>
    );

    const selector = screen.getByRole("combobox", { name: "Pull request" });
    expect(selector).toHaveTextContent("Select a pull request");
    expect(
      screen.queryByText(BRANCH_NO_PULL_REQUEST_OPENED)
    ).not.toBeInTheDocument();

    await user.click(selector);
    await user.click(
      screen.getByRole("option", { name: ONLY_PULL_REQUEST_OPTION_RE })
    );

    expect(onSelectionChange).toHaveBeenCalledWith({
      repositoryFullName: "octo/repo",
      pullRequestNumber: 42,
    });
  });

  it("AC-5: keeps the selector hidden for a single pull request the branch selects by default", () => {
    renderWorkspace(
      singlePullRequestDetail({
        completeness: BranchAssociatedPullRequestCompletenessState.Complete,
      })
    );

    expect(screen.getByText("Checks & review")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Pull request" })
    ).not.toBeInTheDocument();
  });
});

describe("BranchSelectedPullRequestWorkspace legacy pull request fields (ISS-15224)", () => {
  it("renders the pull request a producer sends without a selected pull request or collection", () => {
    renderWorkspace(legacyPullRequestDetail());

    expect(screen.getByText(LEGACY_PULL_REQUEST_BODY)).toBeInTheDocument();
    expect(screen.getByText("Files changed")).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_NO_PULL_REQUEST_OPENED)
    ).not.toBeInTheDocument();
  });

  it("does not claim no pull request was opened when the selected pull request is null", () => {
    renderWorkspace({
      ...legacyPullRequestDetail(),
      selectedPullRequest: null,
    });

    expect(screen.getByText(LEGACY_PULL_REQUEST_BODY)).toBeInTheDocument();
    expect(
      screen.getByText(BRANCH_FILES_EVIDENCE_UNAVAILABLE)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_FILES_NO_PULL_REQUEST)
    ).not.toBeInTheDocument();
  });
});

const ONLY_PULL_REQUEST_OPTION_RE = /#42 Only pull request/;

function unselectedSinglePullRequestDetail() {
  const only = pullRequest(42, "Only pull request");
  return makeBranchDetail({
    id: "branch-1",
    associatedPullRequests: {
      items: [only],
      selectedId: null,
      selectionReason: BranchAssociatedPullRequestSelectionReason.None,
      completeness: {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    selectedPullRequest: null,
  });
}

const PARTIAL_HISTORY_SENTENCE =
  "Some pull request history couldn't be verified. Choose from the pull requests shown here.";

function singlePullRequestDetail({
  completeness,
  lifecycleObserved,
}: {
  completeness: BranchAssociatedPullRequestCompletenessState;
  lifecycleObserved?: boolean;
}) {
  const only = {
    ...pullRequest(42, "Only pull request"),
    ...(lifecycleObserved === undefined ? {} : { lifecycleObserved }),
  };
  return makeBranchDetail({
    id: "branch-1",
    associatedPullRequests: {
      items: [only],
      selectedId: only.id,
      selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
      completeness: {
        state: completeness,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    selectedPullRequest: {
      ...only,
      body: "Only description",
      baseRefName: "main",
      authorLogin: "octocat",
      headRefOid: "a".repeat(40),
      mergeCommitSha: null,
      changedFiles: 1,
      additions: 1,
      deletions: 1,
    },
  });
}

const BRANCH_STATE_REGION = "Branch state";

function renderWorkspace(branchDetail: ReturnType<typeof makeBranchDetail>) {
  return render(
    <AppCoreStoryProviders>
      <BranchSelectedPullRequestWorkspace
        branchId="branch-1"
        detail={branchDetail}
      />
    </AppCoreStoryProviders>
  );
}

function noPullRequestDetail(
  completenessState: BranchAssociatedPullRequestCompletenessState = BranchAssociatedPullRequestCompletenessState.Complete
) {
  return makeBranchDetail({
    id: "branch-1",
    associatedPullRequests: {
      items: [],
      selectedId: null,
      selectionReason: BranchAssociatedPullRequestSelectionReason.None,
      completeness: {
        state: completenessState,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    selectedPullRequest: null,
  });
}

function detail() {
  const first = pullRequest(42, "Current selection");
  const second = pullRequest(43, "Unavailable selection");
  return makeBranchDetail({
    id: "branch-1",
    associatedPullRequests: {
      items: [first, second],
      selectedId: first.id,
      selectionReason: BranchAssociatedPullRequestSelectionReason.Active,
      completeness: {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    selectedPullRequest: {
      ...first,
      body: "Current description",
      baseRefName: "main",
      authorLogin: "octocat",
      headRefOid: "a".repeat(40),
      mergeCommitSha: null,
      changedFiles: 1,
      additions: 1,
      deletions: 1,
    },
  });
}

function pullRequest(number: number, title: string) {
  return {
    id: `octo/repo#${number}`,
    repositoryFullName: "octo/repo",
    number,
    title,
    url: `https://github.com/octo/repo/pull/${number}`,
    state: GitHubPRState.Open,
    isDraft: false,
    reviewDecision: null,
    openedAt: "2026-08-01T00:00:00.000Z",
    closedAt: null,
    mergedAt: null,
  };
}

const LEGACY_PULL_REQUEST_BODY = "Legacy description";

function legacyPullRequestDetail() {
  return makeBranchDetail({
    id: "branch-1",
    prBody: LEGACY_PULL_REQUEST_BODY,
    prNumber: 11,
    prState: GitHubPRState.Merged,
    prTitle: "Legacy pull request",
    prUrl: "https://github.com/octo/repo/pull/11",
  });
}
