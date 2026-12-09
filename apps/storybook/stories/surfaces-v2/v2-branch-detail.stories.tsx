import { BranchCommentsState } from "@repo/api/src/types/branch";
import { BranchAssociatedPullRequestSelectionReason } from "@repo/api/src/types/branch-associated-pull-request";
import { BRANCH_CARD_LABEL } from "@repo/app/branches/components/detail/branch-lifecycle-cards";
import {
  BRANCH_OUTCOME_LIKELY_TO_LAND,
  BRANCH_OUTCOME_NOT_ENOUGH_INFO,
  BRANCH_OUTCOME_SESSION_RUNNING,
  BRANCH_OUTCOME_WONT_GO_STALE,
  BranchExpectedOutcomeKind,
} from "@repo/app/branches/components/detail/branch-lifecycle-outcome";
import {
  BranchLifecycleState,
  branchLifecycleDetail,
} from "@repo/app/branches/components/detail-design/branch-lifecycle-design-fixtures";
import {
  BRANCH_NO_PULL_REQUEST_OPENED,
  BRANCH_OUTCOME_EVIDENCE_ABSENT,
  BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED,
} from "@repo/app/branches/lib/branch-outcome-copy";
import { BRANCH_FILES_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import BranchDetailRoutePage from "@/app/(authenticated)/[orgSlug]/branches/[branchId]/page";
import { costAttributionResidueDetail } from "./fixtures/branch-cost-residue-fixture";
import {
  BRANCH_DETAIL_ID,
  branchCommentsFixture,
  branchDetailApiRoutes,
  branchDetailFixture,
  branchDetailRoutes,
  branchLifecycleLiveRoutes,
  longReviewBranchDetail,
} from "./fixtures/branch-detail-fixtures";
import {
  BranchFilesRecoveryScenario,
  branchFilesRecoveryRoutes,
} from "./fixtures/branch-files-recovery-fixtures";
import { partialBranchTimelineRoutes } from "./fixtures/branch-timeline-state-fixtures";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  withLiveRoute,
} from "./live-route";

// No controls: route screens use API fixtures; only recovery examples expose their approved scenario selector.
const BRANCH_PATH = `/${LIVE_ORG_SLUG}/branches/${BRANCH_DETAIL_ID}`;

const meta = {
  title: "Surfaces/Artifacts/Branches/Branch Detail",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: (_args: { recoveryScenario: BranchFilesRecoveryScenario }) => (
    <LivePage activePath="/branches">
      <BranchDetailRoutePage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: { path: BRANCH_PATH, params: { branchId: BRANCH_DETAIL_ID } },
    appCore: {
      apiRoutes: branchDetailApiRoutes,
      queryData: ACTIVITY_QUERY_DATA,
    },
  },
  args: { recoveryScenario: BranchFilesRecoveryScenario.NotConnected },
} satisfies Meta<{ recoveryScenario: BranchFilesRecoveryScenario }>;

export default meta;

type Story = StoryObj<typeof meta>;

const COMMENTS_TOGGLE_RE = /comments rail$/;

const COMMENTS_RAIL = { name: "Comments" } as const;

function withRead(
  path: string,
  respond: FixtureRoute["respond"],
  status?: number
) {
  return {
    appCore: {
      apiRoutes: [
        { method: "GET", path, respond, status },
        ...branchDetailApiRoutes,
      ] satisfies FixtureRoute[],
    },
  };
}

function tabRoute(tab: ArtifactDetailTab) {
  return {
    path: `${BRANCH_PATH}?tab=${tab}`,
    params: { branchId: BRANCH_DETAIL_ID },
  };
}

const SESSIONS_TAB_ROUTE = tabRoute(ArtifactDetailTab.Sessions);

function commentsIn(state: BranchCommentsState) {
  return {
    appCore: {
      apiRoutes: branchDetailRoutes(
        branchDetailFixture,
        branchCommentsFixture(state)
      ),
    },
  };
}

const recovery = {
  parameters: {
    appCoreFromArgs: ({ recoveryScenario }: Record<string, unknown>) => ({
      apiRoutes: branchFilesRecoveryRoutes(
        Object.values(BranchFilesRecoveryScenario).find(
          (scenario) => scenario === recoveryScenario
        ) ?? BranchFilesRecoveryScenario.NotConnected
      ),
    }),
  },
} satisfies Partial<Story>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      (
        await canvas.findAllByText(
          branchDetailFixture.branchName,
          {},
          { timeout: 10_000 }
        )
      ).length
    ).toBeGreaterThan(0);
    await expectActiveNavItem(canvasElement, "Branches");
    const tablist = canvas.getByRole("tablist", {
      name: "Artifact detail sections",
    });
    await expect(
      within(tablist)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Artifact", "Sessions", "Details", "Activity"]);

    const artifact = canvas.getByRole("tab", { name: "Artifact" });
    await expect(artifact).toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.getByRole("complementary", COMMENTS_RAIL)
    ).toBeInTheDocument();

    await userEvent.click(artifact);
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Sessions" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();

    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(
      await canvas.findByRole("list", { name: "Activity" })
    ).toBeVisible();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();

    await userEvent.click(canvas.getByRole("tab", { name: "Artifact" }));
    await expect(artifact).toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.getByRole("complementary", COMMENTS_RAIL)
    ).toBeInTheDocument();
    const pageHeader = canvas
      .getByRole("button", { name: COMMENTS_TOGGLE_RE })
      .closest("header");
    await expect(pageHeader).not.toBeNull();
    await expect(
      within(pageHeader as HTMLElement).getByRole("link", { name: "Branches" })
    ).toBeInTheDocument();
  },
};

export const Loading: Story = {
  parameters: withRead(
    `/branches/${BRANCH_DETAIL_ID}`,
    () => new Promise(() => undefined)
  ),
};

export const ErrorState: Story = {
  name: "Error",
  parameters: withRead(`/branches/${BRANCH_DETAIL_ID}`, () => null, 500),
};

export const NotFound: Story = {
  parameters: withRead(`/branches/${BRANCH_DETAIL_ID}`, () => null, 404),
};

export const DetailsTab: Story = {
  parameters: { liveRoute: tabRoute(ArtifactDetailTab.Details) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Details", selected: true },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("group", { name: "Name" })
    ).toHaveTextContent(branchDetailFixture.branchName);
    await expect(
      canvas.getAllByText(branchDetailFixture.branchName).length
    ).toBeGreaterThanOrEqual(2);
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const SessionsTab: Story = {
  parameters: { liveRoute: SESSIONS_TAB_ROUTE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Sessions", selected: true },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
  },
};

export const ActivityTab: Story = {
  parameters: { liveRoute: tabRoute(ArtifactDetailTab.Activity) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Activity", selected: true },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("list", { name: "Activity" })
    ).toBeVisible();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};

export const DetailsTabDark: Story = {
  parameters: { liveRoute: tabRoute(ArtifactDetailTab.Details) },
  globals: { theme: "dark" },
};

export const DetailsLongValuesReview: Story = {
  globals: { viewport: { value: "1512-900" } },
  parameters: {
    viewport: {
      options: {
        "1512-900": {
          name: "1512-900",
          styles: { width: "1512px", height: "900px" },
        },
        "360-720": {
          name: "360-720",
          styles: { width: "360px", height: "720px" },
        },
      },
    },
    liveRoute: {
      path: `${BRANCH_PATH}?tab=${ArtifactDetailTab.Details}`,
      params: { branchId: BRANCH_DETAIL_ID },
    },
    appCore: {
      enabledFlags: [],
      apiRoutes: branchDetailRoutes(longReviewBranchDetail),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const name = await canvas.findByRole("group", { name: "Name" });
    await expect(
      within(name).getByText(longReviewBranchDetail.branchName)
    ).toHaveAttribute("title", longReviewBranchDetail.branchName);
    const repository = canvas.getByRole("group", { name: "Repository" });
    await expect(
      within(repository).getByText(longReviewBranchDetail.repoFullName)
    ).toHaveAttribute("title", longReviewBranchDetail.repoFullName);
    await expect(
      within(canvas.getByRole("group", { name: "Status" })).getByText("Review")
    ).toBeVisible();
    await expect(
      canvas.getByRole("tab", { name: "Details", selected: true })
    ).toBeVisible();
  },
};

export const DetailsLongValuesReviewNarrow: Story = {
  ...DetailsLongValuesReview,
  globals: { viewport: { value: "360-720" } },
};

export const SessionsTabLoading: Story = {
  parameters: {
    liveRoute: SESSIONS_TAB_ROUTE,
    ...withRead(
      `/branches/${BRANCH_DETAIL_ID}/trace`,
      () => new Promise(() => undefined)
    ),
  },
};

export const SessionsTabTruncatedPartialCoverage: Story = {
  parameters: {
    liveRoute: SESSIONS_TAB_ROUTE,
    appCore: { apiRoutes: partialBranchTimelineRoutes },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        "Fixture: Implemented the selected-cycle detail panels and responsive layout."
      )
    ).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Unavailable: Fixture: Review Branch Details."
    );
  },
};

export const SessionsTabEmpty: Story = {
  parameters: {
    liveRoute: SESSIONS_TAB_ROUTE,
    appCore: {
      apiRoutes: branchDetailRoutes({
        ...branchDetailFixture,
        sessions: [],
        sessionIds: [],
      }),
    },
  },
};

export const CommentsLoading: Story = {
  parameters: commentsIn(BranchCommentsState.UnsyncedUnknown),
};

export const CommentsProviderError: Story = {
  parameters: commentsIn(BranchCommentsState.ProviderError),
};

export const CommentsSyncedEmpty: Story = {
  parameters: commentsIn(BranchCommentsState.SyncedEmpty),
};

export const CommentsStaleMixed: Story = {
  parameters: commentsIn(BranchCommentsState.StaleMixed),
};

export const CommentsOverLimit: Story = {
  parameters: commentsIn(BranchCommentsState.OverLimitTruncated),
};

export const CommentsForbiddenMismatch: Story = {
  parameters: commentsIn(BranchCommentsState.ForbiddenMismatch),
};

export const FilesLoading: Story = {
  parameters: withRead(
    `/branches/${BRANCH_DETAIL_ID}/selected-pull-request/files`,
    () => new Promise(() => undefined)
  ),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole(
        "status",
        { name: BRANCH_FILES_LOADING_LABEL },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    canvasElement
      .querySelector("[data-slot='section-loading']")
      ?.scrollIntoView?.({ block: "center" });
  },
};

export const FilesRecovery: Story = {
  ...recovery,
  parameters: { ...recovery.parameters, controls: { disable: false } },
  argTypes: {
    recoveryScenario: {
      control: { type: "select" },
      options: [
        "not-connected",
        "unauthorized",
        "insufficient-scope",
        "org-restricted",
        "repository-access",
        "rate-limited",
        "timed-out",
        "budget-exhausted",
        "budget-deferred",
        "contention",
        "pull-request-inaccessible",
        "revision-missing",
        "revision-inaccessible",
        "revision-stale",
        "malformed-request",
        "malformed-response",
        "provider-failure",
        "provider-unavailable",
        "transport",
        "unknown",
        "retry-pending",
        "refresh-pending",
      ],
    },
  },
};

export const FilesNotConnected: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.NotConnected },
};

export const FilesUnauthorized: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.Unauthorized },
};

export const FilesInsufficientScope: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.InsufficientScope },
};

export const FilesOrgRestricted: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.OrgRestricted },
};

export const FilesRepositoryAccess: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RepositoryAccess },
};

export const FilesRateLimited: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RateLimited },
};

export const FilesTimedOut: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.TimedOut },
};

export const FilesBudgetExhausted: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.BudgetExhausted },
};

export const FilesBudgetDeferred: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.BudgetDeferred },
};

export const FilesContention: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.Contention },
};

export const FilesPullRequestInaccessible: Story = {
  ...recovery,
  args: {
    recoveryScenario: BranchFilesRecoveryScenario.PullRequestInaccessible,
  },
};

export const FilesRevisionMissing: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RevisionMissing },
};

export const FilesRevisionInaccessible: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RevisionInaccessible },
};

export const FilesRevisionStale: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RevisionStale },
};

export const FilesMalformedRequest: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.MalformedRequest },
};

export const FilesMalformedResponse: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.MalformedResponse },
};

export const FilesProviderFailure: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.ProviderFailure },
};

export const FilesProviderUnavailable: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.ProviderUnavailable },
};

export const FilesTransport: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.Transport },
};

export const FilesUnknown: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.Unknown },
};

export const FilesRetryPending: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RetryPending },
  play: async ({ canvas }) => {
    const action = await canvas.findByRole("button", { name: "Retry" });
    await userEvent.click(action);
    await expect(action).toBeDisabled();
  },
};

export const FilesRefreshPending: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RefreshPending },
  play: async ({ canvas }) => {
    const action = await canvas.findByRole("button", {
      name: "Refresh branch details",
    });
    await userEvent.click(action);
    await expect(action).toBeDisabled();
  },
};

export const FilesRecoveryDark: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.RateLimited },
  globals: { theme: "dark" },
};
export const FilesRecoveryNarrow: Story = {
  ...recovery,
  args: { recoveryScenario: BranchFilesRecoveryScenario.OrgRestricted },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

export const CostAttributionResidue: Story = {
  parameters: {
    appCore: { apiRoutes: branchDetailRoutes(costAttributionResidueDetail()) },
  },
};

const RUNNING = /^Running$/;
const STALE = /^Stale$/;
const MERGED = /^Merged$/;
const IN_PROGRESS = /^In progress$/;
const CLOSED = /^Closed$/;
const LEAD_TIME = /^Lead time for change$/;
const ABANDONMENT = /^Abandonment Duration$/;
const COUNTDOWN = /goes stale in/;
const CLOSED_PULL_REQUEST_OPTION = /#10141/;
const MAIN_MODEL = "tokens · Opus 5.5";
const IN_PROGRESS_CARDS = [
  BRANCH_CARD_LABEL.SpendSoFar,
  BRANCH_CARD_LABEL.Tokens,
  BRANCH_CARD_LABEL.BranchAge,
  BRANCH_CARD_LABEL.LastActivity,
];
const STALE_CARDS = [
  BRANCH_CARD_LABEL.PotentiallyWasted,
  BRANCH_CARD_LABEL.Tokens,
  BRANCH_CARD_LABEL.BranchAge,
  BRANCH_CARD_LABEL.LastActivity,
];
const MERGED_CARDS = [
  BRANCH_CARD_LABEL.CompletedCost,
  BRANCH_CARD_LABEL.Tokens,
  BRANCH_CARD_LABEL.LeadTime,
  BRANCH_CARD_LABEL.LastActivity,
];

function lifecycleStory(
  state: BranchLifecycleState,
  play: NonNullable<Story["play"]>,
  variant?: Parameters<typeof branchLifecycleLiveRoutes>[1],
  selectedVariant?: Parameters<typeof branchLifecycleLiveRoutes>[2]
): Story {
  const branchId = branchLifecycleDetail(state).id;
  return {
    parameters: {
      liveRoute: {
        path: `/${LIVE_ORG_SLUG}/branches/${branchId}?tab=${ArtifactDetailTab.Artifact}`,
        params: { branchId },
      },
      appCore: {
        apiRoutes: branchLifecycleLiveRoutes(state, variant, selectedVariant),
      },
    },
    play,
  };
}

async function lifecycleStateHeader(canvasElement: HTMLElement) {
  const region = await within(canvasElement).findByRole(
    "region",
    { name: "Branch state" },
    { timeout: 10_000 }
  );
  return within(region);
}

function lifecycleOutcomeLine(canvasElement: HTMLElement): Element {
  const line = canvasElement.querySelector("[data-outcome]");
  if (!line) {
    throw new Error("The lifecycle outcome line did not render");
  }
  return line;
}

async function lifecycleCardOrder(
  canvasElement: HTMLElement,
  labels: readonly string[]
) {
  const canvas = within(canvasElement);
  const positions = labels.map((label) => canvas.getByText(label));
  const following = positions
    .slice(1)
    .map(
      (next, index) =>
        positions[index]?.compareDocumentPosition(next) ===
        Node.DOCUMENT_POSITION_FOLLOWING
    );
  await expect(following).toEqual(labels.slice(1).map(() => true));
}

function lifecyclePullRequestGroup(
  canvasElement: HTMLElement
): HTMLElement | null {
  return (
    within(canvasElement).queryByText("Checks & review")?.closest("section") ??
    null
  );
}

export const LifecycleInProgress = lifecycleStory(
  BranchLifecycleState.InProgress,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(RUNNING)).toBeVisible();
    await expect(lifecycleOutcomeLine(canvasElement)).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · ${BRANCH_OUTCOME_WONT_GO_STALE}`
    );
    await lifecycleCardOrder(canvasElement, IN_PROGRESS_CARDS);
    const canvas = within(canvasElement);
    await expect(canvas.getByText(MAIN_MODEL)).toBeVisible();
    await expect(
      canvas.getAllByText(BRANCH_NO_PULL_REQUEST_OPENED, { exact: false })
    ).toHaveLength(1);
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
    await expect(lifecyclePullRequestGroup(canvasElement)).toBeNull();
  }
);

export const LifecycleStale = lifecycleStory(
  BranchLifecycleState.Stale,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(STALE)).toBeVisible();
    await expect(canvasElement.querySelector("[data-outcome]")).toBeNull();
    await lifecycleCardOrder(canvasElement, STALE_CARDS);
    await expect(
      within(canvasElement)
        .queryAllByText(LEAD_TIME)
        .every((heading) => heading.closest("[hidden]") !== null)
    ).toBe(true);
  }
);

export const LifecycleLikelyToLand = lifecycleStory(
  BranchLifecycleState.LikelyToLand,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(IN_PROGRESS)).toBeVisible();
    await expect(lifecycleOutcomeLine(canvasElement)).toHaveTextContent(
      BRANCH_OUTCOME_LIKELY_TO_LAND
    );
    await expect(lifecyclePullRequestGroup(canvasElement)).not.toBeNull();
  }
);

export const LifecycleAtRiskOfGoingStale = lifecycleStory(
  BranchLifecycleState.AtRiskOfGoingStale,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(IN_PROGRESS)).toBeVisible();
    const line = lifecycleOutcomeLine(canvasElement);
    await expect(line).toHaveAttribute(
      "data-outcome",
      BranchExpectedOutcomeKind.AtRisk
    );
    await expect(line).toHaveTextContent(COUNTDOWN);
    await lifecycleCardOrder(canvasElement, IN_PROGRESS_CARDS);
  }
);

export const LifecycleSessionRunningQuiet = lifecycleStory(
  BranchLifecycleState.SessionRunningQuiet,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(RUNNING)).toBeVisible();
    const line = lifecycleOutcomeLine(canvasElement);
    await expect(line).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · no activity in 4 days`
    );
    await expect(line).toHaveAttribute(
      "data-outcome",
      BranchExpectedOutcomeKind.AtRisk
    );
    await expect(within(canvasElement).queryByText(COUNTDOWN)).toBeNull();
  }
);

export const LifecycleNotEnoughInfo = lifecycleStory(
  BranchLifecycleState.NotEnoughInfo,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(IN_PROGRESS)).toBeVisible();
    await expect(lifecycleOutcomeLine(canvasElement)).toHaveTextContent(
      BRANCH_OUTCOME_NOT_ENOUGH_INFO
    );
  }
);

export const LifecycleMerged = lifecycleStory(
  BranchLifecycleState.Merged,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(MERGED)).toBeVisible();
    await lifecycleCardOrder(canvasElement, MERGED_CARDS);
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText(LEAD_TIME)).toHaveLength(1);
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
    await expect(lifecyclePullRequestGroup(canvasElement)).not.toBeNull();
  }
);

export const LifecyclePullRequestHistoryUnavailable = lifecycleStory(
  BranchLifecycleState.PullRequestHistoryUnavailable,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Pull request history isn't available yet.")
    ).toBeVisible();
    await expect(
      canvas.queryByText(BRANCH_NO_PULL_REQUEST_OPENED, { exact: false })
    ).toBeNull();
  }
);

export const LifecycleDraftPullRequest = lifecycleStory(
  BranchLifecycleState.Draft,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    await expect(lifecycleOutcomeLine(canvasElement)).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · draft PR`
    );
    const canvas = within(canvasElement);
    await expect(
      canvas
        .queryAllByText(LEAD_TIME)
        .every((heading) => heading.closest("[hidden]") !== null)
    ).toBe(true);
    await expect(canvas.queryByText(BRANCH_CARD_LABEL.LeadTime)).toBeNull();
    await expect(lifecyclePullRequestGroup(canvasElement)).not.toBeNull();
  }
);

export const LifecycleMergedEvidenceUnavailable = lifecycleStory(
  BranchLifecycleState.MergedEvidenceUnavailable,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    await lifecycleCardOrder(canvasElement, MERGED_CARDS);
    await expect(
      within(canvasElement).getByText(BRANCH_OUTCOME_EVIDENCE_ABSENT)
    ).toBeVisible();
  }
);

export const LifecycleClosedWithoutMerge = lifecycleStory(
  BranchLifecycleState.ClosedWithoutMerge,
  async ({ canvasElement }) => {
    const header = await lifecycleStateHeader(canvasElement);
    await expect(header.getByText(STALE)).toBeVisible();
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText(ABANDONMENT)).toHaveLength(1);
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
  }
);

export const LifecycleMultiplePullRequests = lifecycleStory(
  BranchLifecycleState.MultiplePullRequests,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText(LEAD_TIME)).toHaveLength(1);
    await userEvent.click(
      canvas.getByRole("combobox", { name: "Pull request" })
    );
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole("option", {
        name: CLOSED_PULL_REQUEST_OPTION,
      })
    );
    await expect(
      await canvas.findByText(BRANCH_CARD_LABEL.BranchAge, undefined, {
        timeout: 10_000,
      })
    ).toBeVisible();
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
    const group = lifecyclePullRequestGroup(canvasElement);
    if (!group) {
      throw new Error("The pull-request group did not render");
    }
    await expect(within(group).getByText(CLOSED)).toBeVisible();
    await expect(
      (await lifecycleStateHeader(canvasElement)).getByText(MERGED)
    ).toBeVisible();
    await expect(
      canvas.getByText(BRANCH_CARD_LABEL.CompletedCost)
    ).toBeVisible();
  }
);

export const LifecycleSinglePullRequestUnconfirmed = lifecycleStory(
  BranchLifecycleState.LikelyToLand,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED)
    ).toBeVisible();
    await expect(
      canvas.queryByRole("combobox", { name: "Pull request" })
    ).toBeNull();
    await expect(lifecyclePullRequestGroup(canvasElement)).not.toBeNull();
  },
  (detail) => ({
    ...detail,
    associatedPullRequests: detail.associatedPullRequests && {
      ...detail.associatedPullRequests,
      items: detail.associatedPullRequests.items.map((item) => ({
        ...item,
        lifecycleObserved: false,
      })),
    },
  })
);

export const LifecycleSinglePullRequestNotSelected = lifecycleStory(
  BranchLifecycleState.LikelyToLand,
  async ({ canvasElement }) => {
    await lifecycleStateHeader(canvasElement);
    const canvas = within(canvasElement);
    const selector = canvas.getByRole("combobox", { name: "Pull request" });
    await expect(selector).toHaveTextContent("Select a pull request");
    await expect(lifecyclePullRequestGroup(canvasElement)).toBeNull();
  },
  (detail) => ({
    ...detail,
    associatedPullRequests: detail.associatedPullRequests && {
      ...detail.associatedPullRequests,
      selectedId: null,
      selectionReason: BranchAssociatedPullRequestSelectionReason.None,
    },
    selectedPullRequest: null,
  }),
  (detail) => detail
);
