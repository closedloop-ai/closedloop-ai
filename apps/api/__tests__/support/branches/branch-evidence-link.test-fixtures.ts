import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  BRANCH_PUSH_METHOD_VALUES,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { vi } from "vitest";
import { type MockDb, now } from "./branch-read-service.test-helpers";

export function makeSessionLink(
  targetId: string,
  sessionId: string,
  cost: string,
  userId: string | null = null,
  metadata: Record<string, unknown> | null = null,
  branchParticipation: string | null = null,
  timing: { sessionStartedAt?: Date; sessionEndedAt?: Date | null } = {},
  billingMode: string | null = null
) {
  return {
    targetId,
    sourceId: sessionId,
    branchParticipation,
    branchParticipationMethod: null,
    branchParticipationObservedAt: null,
    metadata,
    source: {
      name: `Session ${sessionId}`,
      slug: `session-${sessionId}`,
      assigneeId: userId,
      session: {
        artifactId: sessionId,
        externalSessionId: sessionId,
        harness: "codex",
        sessionStartedAt: timing.sessionStartedAt ?? now,
        sessionEndedAt:
          "sessionEndedAt" in timing ? timing.sessionEndedAt : null,
        estimatedCost: { toString: () => cost },
        inputTokens: 10n,
        outputTokens: 20n,
        cacheReadTokens: 30n,
        cacheWriteTokens: 40n,
        turns: 1,
        toolUseCount: 0,
        billingMode,
      },
    },
  };
}

export function makeSuccessfulReviewSessionLink(targetId: string) {
  return makeSessionLink(
    targetId,
    "review-session",
    "1.00",
    "reviewer-user",
    {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchParticipation: BranchParticipationKind.Reviewed,
      branchLifecycleEvents: [
        {
          kind: BranchLifecycleBoundaryKind.ReviewFeedback,
          observedAt: new Date(50).toISOString(),
          evidenceId: "review-success",
        },
      ],
    },
    BranchParticipationKind.Reviewed
  );
}

export function makePushSessionLink(
  targetId: string,
  sessionId: string,
  userId: string,
  observedAt: Date
) {
  return {
    ...makeSessionLink(targetId, sessionId, "1.00", userId),
    branchParticipationMethod: BRANCH_PUSH_METHOD_VALUES[0],
    branchParticipationObservedAt: observedAt,
  };
}

type SessionCreatorReadArgs = {
  select?: { createdById?: boolean };
  where?: { type?: string; id?: { in?: readonly string[] } };
};

type SeededSessionLink = {
  sourceId: string;
  source: { assigneeId: string | null };
};

export function withSeededPushSessionCreators(mockDb: MockDb): MockDb {
  return {
    ...mockDb,
    artifact: {
      ...mockDb.artifact,
      findMany: vi.fn(async (args: SessionCreatorReadArgs) => {
        if (
          !(
            args?.select?.createdById &&
            args.where?.type === ArtifactType.Session
          )
        ) {
          return mockDb.artifact.findMany(args);
        }
        const ids = new Set(args.where?.id?.in ?? []);
        const links: SeededSessionLink[] =
          (await mockDb.artifactLink.findMany.getMockImplementation()?.()) ??
          [];
        return links
          .filter((link) => ids.has(link.sourceId))
          .map((link) => ({
            id: link.sourceId,
            createdById: link.source.assigneeId,
          }));
      }),
    },
  };
}
