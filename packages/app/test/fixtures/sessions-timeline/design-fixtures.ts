// gardener-support: test and story data, not shipped
import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  BranchTraceSessionHydrationState,
} from "@repo/api/src/types/branch-trace";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { completeMetrics } from "@repo/app/branches/components/branch-story-metric-fixtures";
import {
  BUILD_ITEMS,
  FOLLOW_UP_ITEMS,
  LAND_ITEMS,
  REVIEW_ITEMS,
  SESSIONS,
} from "./design-trace-items";

/**
 * ISS-12576: a full Sessions tab for the Branch, Document and Issue design
 * pages, so each shows everything the live tab can draw (Nerys, 2026-10-22).
 * Modelled on real closedloop-ai sessions from 2026-10-21/22: a build
 * session with subagents and a failed test run, a review on a second
 * machine, the merge-queue run and a short follow-up that overlaps it.
 *
 * Every element the merged trace carries appears at least once: a new, a
 * resumed and a CI session start, prompts and replies with running cost,
 * tool runs (one with a failure), subagents with their own cost, git (green),
 * info (blue) and error (red) events with tags, an idle gap and each
 * session's end. People are placeholders, as in the other design fixtures;
 * the work is this repository's own (placeholder-copy exception, Nerys
 * 2026-10-15).
 */

export const designSessionsDetail: BranchPageDetail = makeBranchDetail({
  id: "design-sessions-branch",
  branchName: "iss-12576-issue-detail-revision",
  repoFullName: "closedloop-ai/closedloop-ai",
  status: BranchStatus.Merged,
  prNumber: 9129,
  prTitle: "ISS-12576: Issue detail revision from the 21 Oct review",
  prState: GitHubPRState.Merged,
  prUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/9129",
  additions: 1184,
  deletions: 412,
  estimatedCostUsd: SESSIONS.reduce((sum, session) => sum + session.costUsd, 0),
  lastActivityAt: "2026-10-21T12:40:00.000Z",
  sessionIds: SESSIONS.map((session) => session.id),
  openedAt: "2026-10-21T10:41:00.000Z",
  closedAt: "2026-10-21T12:31:00.000Z",
  mergedAt: "2026-10-21T12:31:00.000Z",
  sessions: SESSIONS.map((session, index) =>
    makeBranchSession({
      sessionId: session.id,
      slug: session.slug,
      name: session.name,
      harness: session.harness,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      isPrimary: index === 0,
      estimatedCostUsd: session.costUsd,
      inputTokens: session.tokens.input,
      outputTokens: session.tokens.output,
      cacheReadTokens: session.tokens.cacheRead,
      cacheWriteTokens: session.tokens.cacheWrite,
      ownerUserName: session.owner,
    })
  ),
  canonicalMetrics: completeMetrics(),
});

export const designSessionsTrace: BranchTraceResult = {
  items: [...BUILD_ITEMS, ...REVIEW_ITEMS, ...LAND_ITEMS, ...FOLLOW_UP_ITEMS],
  sessions: SESSIONS.map((session) => ({
    identity: {
      artifactId: session.id,
      name: session.name,
      slug: session.slug,
      navigableRef: session.slug,
    },
    state: BranchTraceSessionHydrationState.Loaded,
  })),
  qualifyingSessionCount: SESSIONS.length,
  completeness: { state: BranchTraceCompletenessState.Complete },
  aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
};
