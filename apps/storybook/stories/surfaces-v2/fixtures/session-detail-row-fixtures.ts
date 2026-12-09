import type {
  AgentSessionDetail,
  SessionPR,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import { SessionPrLifecycleStatus } from "@repo/api/src/types/agent-session";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";

const splitUsage: SyncedAgentSessionTokenUsage = {
  cacheReadTokens: 902_000,
  cacheWrite1hTokens: 84_000,
  cacheWrite5mTokens: 396_000,
  cacheWriteTokens: 480_000,
  estimatedCostUsd: 4.82,
  inputTokens: 128_400,
  model: "claude-sonnet-4-5",
  outputTokens: 24_800,
};

export const sessionDetailRowFixtures = {
  cacheReported: createAgentSessionDetailFixture({
    cacheWrite: 480_000,
    tokenUsageByModel: [splitUsage],
  }),
  cacheUnreported: createAgentSessionDetailFixture(),
  cacheZero: createAgentSessionDetailFixture({
    cacheWrite: 0,
    tokenUsageByModel: [
      {
        ...splitUsage,
        cacheWrite1hTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWriteTokens: 0,
      },
    ],
  }),
  cacheOneSided: createAgentSessionDetailFixture({
    cacheWrite: 480_000,
    tokenUsageByModel: [
      {
        ...splitUsage,
        cacheWrite1hTokens: 480_000,
        cacheWrite5mTokens: null,
      },
    ],
  }),
  cacheMultiModel: createAgentSessionDetailFixture({
    cacheWrite: 73_640_000,
    tokenUsageByModel: [
      {
        ...splitUsage,
        cacheWrite1hTokens: 12_480_000,
        cacheWrite5mTokens: 48_360_000,
        cacheWriteTokens: 60_840_000,
      },
      {
        cacheReadTokens: 1_100_000,
        cacheWrite1hTokens: 3_200_000,
        cacheWrite5mTokens: 9_600_000,
        cacheWriteTokens: 12_800_000,
        inputTokens: 402_000,
        model: "claude-opus-4-1",
        outputTokens: 96_000,
      },
    ],
  }),
  syncSynced: createAgentSessionDetailFixture({
    transcriptDisposition: TranscriptDisposition.Synced,
  }),
  syncFailedPermanent: createAgentSessionDetailFixture({
    transcriptDisposition: TranscriptDisposition.FailedPermanent,
  }),
  syncRetrying: createAgentSessionDetailFixture({
    transcriptDisposition: TranscriptDisposition.FailedTransient,
  }),
  syncUploadPaused: createAgentSessionDetailFixture({
    transcriptDisposition: TranscriptDisposition.FailedTransient,
    transcriptDispositionReason: TranscriptSkipReason.EnvironmentUnavailable,
  }),
  syncInFlight: createAgentSessionDetailFixture({
    transcriptDisposition: TranscriptDisposition.Syncing,
  }),
  syncNeverExpected: createAgentSessionDetailFixture({
    dataSyncLevel: DataSyncLevel.Metadata,
    transcriptDisposition: TranscriptDisposition.Syncing,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Missing,
        uploadedAt: null,
        permanentFailureReason: null,
      },
    ],
  }),
  syncFreshnessOnly: createAgentSessionDetailFixture(),
  syncAbsent: createAgentSessionDetailFixture({ lastSyncedAt: undefined }),
  costReported: createAgentSessionDetailFixture({
    estimatedCost: 1438.84,
    authoritativeCostUsd: 1502.1,
  }),
  costUnreported: createAgentSessionDetailFixture({
    estimatedCost: 1438.84,
    authoritativeCostUsd: null,
  }),
  costZero: createAgentSessionDetailFixture({
    estimatedCost: 1438.84,
    authoritativeCostUsd: 0,
  }),
  codexLaunch: createAgentSessionDetailFixture({
    metadata: {
      harnessLaunchAttribution: {
        agentNickname: "Mencius",
        agentRole: "review-soul",
        depth: 1,
        threadSource: "subagent",
      },
    },
  }),
  claudeLaunch: createAgentSessionDetailFixture({
    metadata: {
      harnessLaunchAttribution: {
        firstAttributedRecordIndex: 251,
        firstAttributedSkill: "cl-produce",
        observedRecordCount: 381,
        observedSkillCount: 3,
        promptSource: "sdk",
        threadSource: "unstated",
      },
    },
  }),
  unknownLaunch: createAgentSessionDetailFixture({
    metadata: { harnessLaunchAttribution: { threadSource: "scheduled" } },
  }),
} satisfies Record<string, AgentSessionDetail>;

const pullRequest = {
  num: 4231,
  status: SessionPrLifecycleStatus.Merged,
  title: "Make session-detail linked-artifact and PR pills read as real links",
};

export const sessionPullRequestRowFixtures = {
  unverified: pullRequestSession({ status: SessionPrLifecycleStatus.Unknown }),
  legacyStatus: pullRequestSession({ status: "changes requested" }),
  noSubject: pullRequestSession({ title: "PR #4231" }),
  longSubject: pullRequestSession({
    title:
      "Reconcile the session-detail Properties pane pill treatment with the Branch delivered rows, publish the link token, and bring every inert chip onto one disclosure behavior",
  }),
  invalidNumber: pullRequestSession({ num: 0 }),
  unresolvedRepository: createAgentSessionDetailFixture({
    repo: null,
    repositoryFullName: null,
    cwd: "/",
    prs: [pullRequest],
  }),
  noneAuthored: createAgentSessionDetailFixture({
    prs: [],
    mergedAuthoredPrLinesChanged: 0,
  }),
};

function pullRequestSession(overrides: Partial<SessionPR>) {
  return createAgentSessionDetailFixture({
    prs: [{ ...pullRequest, ...overrides }],
  });
}
