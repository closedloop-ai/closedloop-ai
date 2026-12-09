import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display";
import {
  columnHitTargetAgentSessionDetailFixture,
  createAgentSessionDetailFixture,
  emptyAgentsAgentSessionDetailFixture,
  errorChainAgentSessionDetailFixture,
  idleJumpTargetsAgentSessionDetailFixture,
  longContentAgentSessionDetailFixture,
  metadataOnlyEvidenceAgentSessionDetailFixture,
  metadataOnlyTruncatedAgentSessionDetailFixture,
  noErrorAgentSessionDetailFixture,
  nullDateAgentSessionDetailFixture,
  truncatedEventsAgentSessionDetailFixture,
  truncatedEventsWithTranscriptAgentSessionDetailFixture,
  truncatedTilingAgentSessionDetailFixture,
  unknownStateAgentSessionDetailFixture,
} from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { reportedSessionBranchNames } from "@repo/app/agents/components/detail/session-linked-branches-fixture";
import {
  manySessionDocumentEndpoints,
  sessionDocumentEndpoints,
} from "@repo/app/agents/components/detail/session-linked-documents-fixture";
import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
  SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, within } from "storybook/test";
import {
  runningSessionDetailFixture,
  SESSION_DETAIL_ID,
  sessionDetailApiRoutes,
  sessionDetailFixture,
  sessionDetailRoutes,
  sessionLongCommentsFixture,
} from "./fixtures/session-detail-fixtures";
import { liveDocumentLinksParameters } from "./fixtures/session-detail-linked-artifact-fixtures";
import {
  foldedUsageSessionFixture,
  inertOtherRepositoriesSessionFixture,
  lateActivityDurationSessionFixture,
  launchSessionFixture,
  linkedOtherRepositoriesSessionFixture,
  longCacheSessionFixture,
  longOtherRepositoriesSessionFixture,
  measuredAutonomySessionFixture,
  measuredDurationSessionFixture,
  measuredWorkSessionFixture,
  missingNumeratorRatioSessionFixture,
  missingUsageSessionFixture,
  mixedOtherRepositoriesSessionFixture,
  noCostRatioSessionFixture,
  partiallyRecordedTokensSessionFixture,
  prefixAutonomySessionFixture,
  prefixSteeringSessionFixture,
  recordedZerosSessionFixture,
  runningDurationSessionFixture,
  runtimeSessionFixture,
  smallRatioSessionFixture,
  unavailableDurationSessionFixture,
  unrecordedAutonomySessionFixture,
  unrecordedSteeringSessionFixture,
  unresolvedRepositorySessionFixture,
  usageEvidenceSessionFixture,
  zeroAutonomySessionFixture,
  zeroCacheTokensSessionFixture,
  zeroNumeratorRatioSessionFixture,
  zeroSteeringSessionFixture,
} from "./fixtures/session-detail-parity-fixtures";
import {
  sessionDetailRowFixtures,
  sessionPullRequestRowFixtures,
} from "./fixtures/session-detail-row-fixtures";
import {
  expectSessionDetailRow,
  expectSessionDetailRowAbsent,
  expectSessionDocumentLinks,
  reportedCostPair,
} from "./fixtures/session-detail-row-story-plays";
import {
  liveBranchLinksParameters,
  liveSessionDetailsParameters,
  liveSessionParameters,
  SessionRoutePage,
  sessionRead,
} from "./fixtures/session-detail-story-harness";
import {
  SESSION_PROJECT_CLEAR_OPTION,
  SESSION_PROJECT_TRIGGER_NAME,
  sessionDetailsWithProjectsParameters,
} from "./fixtures/session-project-fixtures";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  withLiveRoute,
} from "./live-route";

// No controls: these route screens use fixed API fixtures, not a prop surface.
const meta = {
  title: "Surfaces/Artifacts/Sessions/Session Detail",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => <SessionRoutePage />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: {
      path: `/${LIVE_ORG_SLUG}/sessions/${SESSION_DETAIL_ID}`,
      params: { id: SESSION_DETAIL_ID },
    },
    appCore: {
      apiRoutes: sessionDetailApiRoutes,
      queryData: ACTIVITY_QUERY_DATA,
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

const COMMENTS_TOGGLE_RE = /comments rail$/;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "heading",
        { level: 1, name: sessionDetailFixture.name ?? "" },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    await expectActiveNavItem(canvasElement, "Sessions");
    const tablist = canvas.getByRole("tablist", {
      name: "Artifact detail sections",
    });
    await expect(
      within(tablist)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Session", "Details", "Activity"]);

    const session = canvas.getByRole("tab", { name: "Session" });
    await expect(session).toHaveAttribute("aria-selected", "true");

    await userEvent.click(session);
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Activity" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(
      await canvas.findByRole("list", { name: "Activity" })
    ).toBeVisible();

    await userEvent.click(session);
    await expect(session).toHaveAttribute("aria-selected", "true");
    const pageHeader = canvas
      .getByRole("button", { name: COMMENTS_TOGGLE_RE })
      .closest("header");
    await expect(pageHeader).not.toBeNull();
    await expect(
      within(pageHeader as HTMLElement).getByRole("link", { name: "Sessions" })
    ).toBeInTheDocument();
  },
};

export const Loading: Story = {
  parameters: sessionRead(() => new Promise(() => undefined)),
};

export const EmptyAgents: Story = {
  parameters: sessionRead(() => ({
    ...emptyAgentsAgentSessionDetailFixture,
    id: SESSION_DETAIL_ID,
  })),
};

export const EmptyTimeline: Story = {
  parameters: liveSessionParameters(
    createAgentSessionDetailFixture({
      activityBuckets: [],
      events: [],
      markers: [],
      name: "Nothing to plot",
      turnItems: [],
    })
  ),
  play: async ({ canvas }) => {
    const heading = await canvas.findByRole("heading", {
      name: "Session Timeline",
    });
    await expect(heading.closest("section[aria-labelledby]")).not.toBeNull();
  },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: sessionRead(() => null, 500),
};

export const ErrorChain: Story = {
  parameters: liveSessionParameters(
    errorChainAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const NotFound: Story = {
  parameters: sessionRead(() => null, 404),
};

export const DetailsTab: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailFixture),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Details", selected: true },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    const name = await canvas.findByRole("group", { name: "Name" });
    await expect(name).toHaveTextContent(sessionDetailFixture.name ?? "");
    await expect(
      canvas.getAllByText(sessionDetailFixture.name ?? "").length
    ).toBeGreaterThanOrEqual(2);
    await expect(
      canvas.getByRole("heading", { level: 2, name: "Session details" })
    ).toBeVisible();
    await expect(
      canvas.queryByRole("heading", { level: 2, name: "Custom fields" })
    ).toBeNull();
  },
};

export const ActivityTab: Story = {
  parameters: liveSessionParameters(
    sessionDetailFixture,
    ArtifactDetailTab.Activity
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Activity", selected: true },
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
    const activity = await canvas.findByRole("list", { name: "Activity" });
    await expect(activity).toBeVisible();
    await expect(
      within(activity).getAllByText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted]
      ).length
    ).toBeGreaterThan(0);
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};

export const DetailsTabDark: Story = {
  ...DetailsTab,
  play: undefined,
  globals: { theme: "dark" },
};

export const Running: Story = {
  parameters: {
    appCore: { apiRoutes: sessionDetailRoutes(runningSessionDetailFixture) },
  },
};

export const EventsTruncated: Story = {
  parameters: sessionRead(() => ({
    ...truncatedEventsAgentSessionDetailFixture,
    id: SESSION_DETAIL_ID,
  })),
};

export const UnrecognizedState: Story = {
  parameters: sessionRead(() => ({
    ...unknownStateAgentSessionDetailFixture,
    id: SESSION_DETAIL_ID,
  })),
};

export const LongContent: Story = {
  parameters: sessionRead(() => ({
    ...longContentAgentSessionDetailFixture,
    id: SESSION_DETAIL_ID,
  })),
};

export const NoError: Story = {
  parameters: liveSessionParameters(
    noErrorAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const NullDate: Story = {
  parameters: liveSessionParameters(
    nullDateAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const TilingTruncated: Story = {
  parameters: liveSessionParameters(
    truncatedTilingAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const TruncatedWithWholeTranscript: Story = {
  parameters: liveSessionParameters(
    truncatedEventsWithTranscriptAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const TimelineJumpFeedback: Story = {
  parameters: liveSessionParameters(
    idleJumpTargetsAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole("heading", { name: "Session Timeline" });
    await expect(
      canvasElement.querySelectorAll('[aria-disabled="true"]').length
    ).toBeGreaterThan(0);
  },
};

export const TimelineColumnHitTarget: Story = {
  parameters: liveSessionParameters(
    columnHitTargetAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    []
  ),
};

export const MetadataOnly: Story = {
  parameters: liveSessionParameters(
    metadataOnlyEvidenceAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    [
      SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
      SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
    ]
  ),
};

export const MetadataOnlyTruncated: Story = {
  parameters: liveSessionParameters(
    metadataOnlyTruncatedAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    [
      SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
      SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
    ]
  ),
};

export const SynthesizedTimeline: Story = {
  parameters: liveSessionParameters(
    sessionDetailFixture,
    ArtifactDetailTab.Sessions,
    [SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY]
  ),
};

export const SynthesizedTimelineTruncated: Story = {
  parameters: liveSessionParameters(
    truncatedEventsWithTranscriptAgentSessionDetailFixture,
    ArtifactDetailTab.Sessions,
    [SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY]
  ),
};

export const DetailsUsageEvidence: Story = {
  parameters: liveSessionDetailsParameters(usageEvidenceSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsDelegatedUsage: Story = {
  parameters: liveSessionDetailsParameters(foldedUsageSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsRepositoryUnresolved: Story = {
  parameters: liveSessionDetailsParameters(unresolvedRepositorySessionFixture),
};

export const DetailsRecordedZeros: Story = {
  parameters: liveSessionDetailsParameters(recordedZerosSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsMissingUsage: Story = {
  parameters: liveSessionDetailsParameters(missingUsageSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsRuntime: Story = {
  parameters: liveSessionDetailsParameters(runtimeSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsLaunchAttribution: Story = {
  parameters: liveSessionDetailsParameters(launchSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsLongCache: Story = {
  parameters: liveSessionDetailsParameters(longCacheSessionFixture, [
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  ]),
};

export const DetailsLongCacheNarrow: Story = {
  ...DetailsLongCache,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};
export const DetailsUsageEvidenceDark: Story = {
  ...DetailsUsageEvidence,
  globals: { theme: "dark" },
};
export const CommentsNarrow: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

export const CommentsLongBodies: Story = {
  parameters: {
    appCore: {
      apiRoutes: sessionDetailRoutes(
        sessionDetailFixture,
        sessionLongCommentsFixture
      ),
    },
  },
};

export const CommentsLongBodiesNarrow: Story = {
  ...CommentsLongBodies,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

export const LiveDetailsProjectClearable: Story = {
  parameters: sessionDetailsWithProjectsParameters,
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole(
      "combobox",
      { name: SESSION_PROJECT_TRIGGER_NAME },
      { timeout: 10_000 }
    );
    await userEvent.click(trigger);
    await expect(
      await screen.findByRole("option", { name: SESSION_PROJECT_CLEAR_OPTION })
    ).toBeVisible();
  },
};

export const DetailsDurationMeasured: Story = {
  parameters: liveSessionDetailsParameters(measuredDurationSessionFixture),
};

export const DetailsDurationLateActivity: Story = {
  parameters: liveSessionDetailsParameters(lateActivityDurationSessionFixture),
};

export const DetailsDurationRunning: Story = {
  parameters: liveSessionDetailsParameters(runningDurationSessionFixture),
};

export const DetailsDurationUnavailable: Story = {
  parameters: liveSessionDetailsParameters(unavailableDurationSessionFixture),
};

export const DetailsOtherRepositoriesLinked: Story = {
  parameters: liveSessionDetailsParameters(
    linkedOtherRepositoriesSessionFixture
  ),
};

export const DetailsOtherRepositoriesInert: Story = {
  parameters: liveSessionDetailsParameters(
    inertOtherRepositoriesSessionFixture
  ),
};

export const DetailsOtherRepositoriesLongNames: Story = {
  parameters: liveSessionDetailsParameters(longOtherRepositoriesSessionFixture),
};

export const DetailsOtherRepositoriesMixed: Story = {
  parameters: liveSessionDetailsParameters(
    mixedOtherRepositoriesSessionFixture
  ),
};

export const DetailsSingleBranch: Story = {
  parameters: liveBranchLinksParameters(["feat/nav-seams"]),
};

export const DetailsSeveralBranches: Story = {
  parameters: liveBranchLinksParameters(reportedSessionBranchNames),
};

export const DetailsManyBranches: Story = {
  parameters: liveBranchLinksParameters(
    Array.from(
      { length: 20 },
      (_, index) => `worktree-iss-${8400 + index}-long-synthetic-branch-name`
    )
  ),
};

export const DetailsNoBranchLinks: Story = {
  parameters: liveBranchLinksParameters([]),
};

export const DetailsAutonomyMeasured: Story = {
  parameters: liveSessionDetailsParameters(measuredAutonomySessionFixture),
};

export const DetailsAutonomyUnrecorded: Story = {
  parameters: liveSessionDetailsParameters(unrecordedAutonomySessionFixture),
};

export const DetailsAutonomyZero: Story = {
  parameters: liveSessionDetailsParameters(zeroAutonomySessionFixture),
};

export const DetailsAutonomyPrefix: Story = {
  parameters: liveSessionDetailsParameters(prefixAutonomySessionFixture),
};

export const DetailsTokensPartiallyRecorded: Story = {
  parameters: liveSessionDetailsParameters(
    partiallyRecordedTokensSessionFixture
  ),
};

export const DetailsTokensZeroCache: Story = {
  parameters: liveSessionDetailsParameters(zeroCacheTokensSessionFixture),
};

export const DetailsWorkMeasured: Story = {
  parameters: liveSessionDetailsParameters(measuredWorkSessionFixture),
};

export const DetailsWorkUnrecordedSteering: Story = {
  parameters: liveSessionDetailsParameters(unrecordedSteeringSessionFixture),
};

export const DetailsWorkZeroSteering: Story = {
  parameters: liveSessionDetailsParameters(zeroSteeringSessionFixture),
};

export const DetailsWorkPrefixSteering: Story = {
  parameters: liveSessionDetailsParameters(prefixSteeringSessionFixture),
};

export const DetailsRatioComputed: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailFixture),
};

export const DetailsRatioSmallButReal: Story = {
  parameters: liveSessionDetailsParameters(smallRatioSessionFixture),
};

export const DetailsRatioNoCost: Story = {
  parameters: liveSessionDetailsParameters(noCostRatioSessionFixture),
};

export const DetailsRatioZeroNumerator: Story = {
  parameters: liveSessionDetailsParameters(zeroNumeratorRatioSessionFixture),
};

export const DetailsRatioMissingNumerator: Story = {
  parameters: liveSessionDetailsParameters(missingNumeratorRatioSessionFixture),
};

export const DetailsCacheWriteReported: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.cacheReported
  ),
  play: expectSessionDetailRow(
    "Cache Write",
    "396,000 (5m TTL) | 84,000 (1h TTL)"
  ),
};

export const DetailsCacheWriteUnreported: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.cacheUnreported
  ),
  play: expectSessionDetailRowAbsent("Cache Write"),
};

export const DetailsCacheWriteZero: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailRowFixtures.cacheZero),
  play: expectSessionDetailRowAbsent("Cache Write"),
};

export const DetailsCacheWriteOneSided: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.cacheOneSided
  ),
  play: expectSessionDetailRow("Cache Write", "0 (5m TTL) | 480,000 (1h TTL)"),
};

export const DetailsCacheWriteMultiModel: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.cacheMultiModel
  ),
  play: expectSessionDetailRow(
    "Cache Write",
    "57,960,000 (5m TTL) | 15,680,000 (1h TTL)"
  ),
};

export const DetailsSyncSynced: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailRowFixtures.syncSynced),
  play: expectSessionDetailRow("Sync", "Synced"),
};

export const DetailsSyncFailedPermanent: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncFailedPermanent
  ),
  play: expectSessionDetailRow("Sync", "Sync failed"),
};

export const DetailsSyncRetrying: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncRetrying
  ),
  play: expectSessionDetailRow("Sync", "Sync failed, retrying"),
};

export const DetailsSyncUploadPaused: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncUploadPaused
  ),
  play: expectSessionDetailRow("Sync", "Upload paused"),
};

export const DetailsSyncInFlight: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncInFlight
  ),
  play: expectSessionDetailRow("Sync", "Syncing"),
};

export const DetailsSyncNeverExpected: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncNeverExpected
  ),
  play: expectSessionDetailRow("Sync", "No transcript"),
};

export const DetailsSyncFreshnessOnly: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.syncFreshnessOnly
  ),
  play: expectSessionDetailRow("Sync", "Last synced"),
};

export const DetailsSyncAbsent: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailRowFixtures.syncAbsent),
  play: expectSessionDetailRowAbsent("Sync"),
};

export const DetailsCostReported: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.costReported
  ),
  play: expectSessionDetailRow("Estimated cost", reportedCostPair),
};

export const DetailsCostExplained: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.costReported,
    [SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY]
  ),
  play: expectSessionDetailRow("Estimated cost", reportedCostPair),
};

export const DetailsCostUnreported: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.costUnreported
  ),
  play: expectSessionDetailRow("Estimated cost", "$1,438.84"),
};

export const DetailsCostZero: Story = {
  parameters: liveSessionDetailsParameters(sessionDetailRowFixtures.costZero),
  play: expectSessionDetailRow("Estimated cost", "$0.00"),
};

export const DetailsCodexLaunch: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.codexLaunch
  ),
  play: expectSessionDetailRow("Agent role", "review-soul"),
};

export const DetailsClaudeLaunch: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.claudeLaunch
  ),
  play: expectSessionDetailRow("First attributed skill", "cl-produce"),
};

export const DetailsUnknownLaunch: Story = {
  parameters: liveSessionDetailsParameters(
    sessionDetailRowFixtures.unknownLaunch
  ),
  play: expectSessionDetailRow("Thread", "Unknown"),
};

export const DetailsAssociatedDocuments: Story = {
  parameters: liveDocumentLinksParameters(),
  play: expectSessionDocumentLinks(sessionDocumentEndpoints),
};

export const DetailsManyDocuments: Story = {
  parameters: liveDocumentLinksParameters(manySessionDocumentEndpoints),
  play: expectSessionDocumentLinks(manySessionDocumentEndpoints),
};

export const DetailsNoDocuments: Story = {
  parameters: liveDocumentLinksParameters([]),
};

export const DetailsPullRequestUnverified: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.unverified
  ),
};

export const DetailsPullRequestLegacyStatus: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.legacyStatus
  ),
};

export const DetailsPullRequestNoSubject: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.noSubject
  ),
};

export const DetailsPullRequestLongSubject: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.longSubject
  ),
};

export const DetailsPullRequestInvalidNumber: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.invalidNumber
  ),
};

export const DetailsPullRequestUnresolvedRepository: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.unresolvedRepository
  ),
};

export const DetailsNoAuthoredPullRequests: Story = {
  parameters: liveSessionDetailsParameters(
    sessionPullRequestRowFixtures.noneAuthored
  ),
};
