import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { monitoredActivityTargetUrl } from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { createFoldedUsageSessionFixture } from "@repo/app/agents/components/detail/session-metric-population-fixture";

export const foldedUsageSessionFixture = createFoldedUsageSessionFixture({
  endedAt: null,
  name: "Session with delegated subagent work",
  status: SESSION_STATUS.ACTIVE,
});

export const unresolvedRepositorySessionFixture =
  createAgentSessionDetailFixture({
    cwd: "/",
    name: "Session with no resolved remote",
    repo: null,
    repositoryFullName: null,
    status: SESSION_STATUS.ACTIVE,
  });

export const usageEvidenceSessionFixture = createAgentSessionDetailFixture({
  tokensIn: 1_234_567,
  tokensOut: 890_123,
  cache: 456_789,
  cacheWrite: 0,
  estimatedCost: 6229.94,
  evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
});

export const recordedZerosSessionFixture = createAgentSessionDetailFixture({
  cacheWrite: 0,
  turns: 0,
  steeringEpisodes: 0,
});

export const missingUsageSessionFixture = createAgentSessionDetailFixture({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  tokensIn: null,
  tokensOut: null,
  cache: null,
  cacheWrite: null,
  estimatedCost: null,
  cost: null,
  tokenUsageByModel: [],
  toolCallsTotal: null,
  turns: null,
  steeringEpisodes: null,
  turnItems: undefined,
});

export const runtimeSessionFixture = createAgentSessionDetailFixture({
  metadata: {
    modelContextWindow: 200_000,
    codexLastTokenUsage: [
      {
        timestamp: "2026-06-10T12:20:00.000Z",
        model: "gpt-5.5",
        lastTokenUsage: {
          input: 4000,
          output: 800,
          cacheRead: 1000,
          cacheWrite: 200,
        },
      },
    ],
    codexRateLimits: {
      primary: { used_percent: 42, window_minutes: 300 },
      secondary: { used_percent: 18, window_minutes: 10_080 },
    },
  },
});

export const launchSessionFixture = createAgentSessionDetailFixture({
  metadata: {
    harnessLaunchAttribution: {
      threadSource: "future-source",
      depth: 2,
      agentRole: "reviewer",
      agentNickname: "Mira",
      firstAttributedSkill: "cl-produce",
      observedSkillCount: 3,
      firstAttributedRecordIndex: 251,
      observedRecordCount: 381,
      promptSource: "sdk",
    },
  },
});

export const longCacheSessionFixture: AgentSessionDetail =
  createAgentSessionDetailFixture({
    cacheWrite: 11_111_111_100,
    tokenUsageByModel: [
      {
        model: "claude-sonnet-4-5",
        inputTokens: 12_000,
        outputTokens: 3200,
        cacheReadTokens: 900,
        cacheWriteTokens: 11_111_111_100,
        cacheWrite5mTokens: 1_234_567_890,
        cacheWrite1hTokens: 9_876_543_210,
        estimatedCostUsd: 6229.94,
      },
    ],
    estimatedCost: 6229.94,
  });

export const measuredDurationSessionFixture = createAgentSessionDetailFixture({
  status: SESSION_STATUS.INACTIVE,
  startedAt: new Date("2026-07-30T10:00:00.000Z"),
  endedAt: new Date("2026-07-30T14:54:00.000Z"),
});

export const lateActivityDurationSessionFixture =
  createAgentSessionDetailFixture({
    status: SESSION_STATUS.INACTIVE,
    startedAt: new Date("2026-07-28T14:58:31.028Z"),
    endedAt: new Date("2026-07-29T22:02:53.365Z"),
    lastActivityAt: new Date("2026-08-04T16:58:31.028Z"),
  });

export const runningDurationSessionFixture = createAgentSessionDetailFixture({
  status: SESSION_STATUS.ACTIVE,
  startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  endedAt: null,
});

export const unavailableDurationSessionFixture =
  createAgentSessionDetailFixture({
    status: SESSION_STATUS.INACTIVE,
    startedAt: new Date("2026-07-30T10:00:00.000Z"),
    endedAt: null,
  });

export const linkedOtherRepositoriesSessionFixture =
  createAgentSessionDetailFixture({
    untrackedRepositoryTargets: [
      otherRepositoryPullRequest("prisma/prisma-engines", 5860),
      otherRepositoryPullRequest("prisma/prisma-engines", 5861),
    ],
  });

export const inertOtherRepositoriesSessionFixture =
  createAgentSessionDetailFixture({
    untrackedRepositoryTargets: [
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: "..",
        prNumber: 7,
      },
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: "acme/other",
        prNumber: 8,
      },
    ],
  });

export const longOtherRepositoriesSessionFixture =
  createAgentSessionDetailFixture({
    untrackedRepositoryTargets: [
      otherRepositoryBranch(
        "acme-platform-infrastructure/terraform-aws-organization-baseline-modules",
        "worktree-iss-9182-untracked-repository-long-synthetic-branch-name"
      ),
      otherRepositoryPullRequest(
        "acme-platform-infrastructure/terraform-aws-organization-baseline-modules",
        12_345
      ),
    ],
  });

export const mixedOtherRepositoriesSessionFixture =
  createAgentSessionDetailFixture({
    untrackedRepositoryTargets: [
      otherRepositoryBranch("acme/vendored", "fix/upstream"),
      otherRepositoryPullRequest("prisma/prisma-engines", 5860),
      otherRepositoryBranch("prisma/prisma-engines", "main"),
    ],
  });

function otherRepositoryPullRequest(
  repositoryFullName: string,
  prNumber: number
) {
  const target = {
    kind: ArtifactRefTargetKind.PullRequest,
    repositoryFullName,
    prNumber,
  } as const;
  return { ...target, url: monitoredActivityTargetUrl(target) };
}

function otherRepositoryBranch(repositoryFullName: string, branchName: string) {
  const target = {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName,
    branchName,
  } as const;
  return { ...target, url: monitoredActivityTargetUrl(target) };
}

export const measuredAutonomySessionFixture = createAgentSessionDetailFixture({
  autonomy: 92,
});
export const unrecordedAutonomySessionFixture = createAgentSessionDetailFixture(
  { autonomy: null }
);
export const zeroAutonomySessionFixture = createAgentSessionDetailFixture({
  autonomy: 0,
});
export const prefixAutonomySessionFixture = createAgentSessionDetailFixture({
  autonomy: 41,
  autonomyTruncated: true,
});

export const partiallyRecordedTokensSessionFixture =
  createAgentSessionDetailFixture({
    inputTokens: 128_400,
    outputTokens: 24_800,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    tokensIn: 128_400,
    tokensOut: 24_800,
    cache: null,
    cacheWrite: null,
  });
export const zeroCacheTokensSessionFixture = createAgentSessionDetailFixture({
  inputTokens: 128_400,
  outputTokens: 24_800,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  tokensIn: 128_400,
  tokensOut: 24_800,
  cache: 0,
  cacheWrite: 0,
});

export const measuredWorkSessionFixture = createAgentSessionDetailFixture({
  turns: 42,
  toolCallsTotal: 310,
  steeringEpisodes: 6,
});
export const unrecordedSteeringSessionFixture = createAgentSessionDetailFixture(
  { turns: 42, toolCallsTotal: 310, steeringEpisodes: null }
);
export const zeroSteeringSessionFixture = createAgentSessionDetailFixture({
  turns: 42,
  toolCallsTotal: 310,
  steeringEpisodes: 0,
});
export const prefixSteeringSessionFixture = createAgentSessionDetailFixture({
  turns: 42,
  toolCallsTotal: 310,
  steeringEpisodes: 6,
  steeringEpisodesTruncated: true,
});

export const smallRatioSessionFixture = createAgentSessionDetailFixture({
  mergedAuthoredPrLinesChanged: 4,
  estimatedCost: 500,
});
export const noCostRatioSessionFixture = createAgentSessionDetailFixture({
  mergedAuthoredPrLinesChanged: 132,
  estimatedCost: 0,
});
export const zeroNumeratorRatioSessionFixture = createAgentSessionDetailFixture(
  {
    mergedAuthoredPrLinesChanged: 0,
    estimatedCost: 4.82,
  }
);
export const missingNumeratorRatioSessionFixture =
  createAgentSessionDetailFixture({
    mergedAuthoredPrLinesChanged: null,
    estimatedCost: 4.82,
  });
