import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { BranchPushSource, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  type BranchSession,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  CROSS_SURFACE_ACTIVITY,
  CROSS_SURFACE_BOUNDED_END,
  CROSS_SURFACE_BOUNDED_START,
  CROSS_SURFACE_BRANCH_NAME,
  CROSS_SURFACE_MULTI_BRANCH_SESSION_ID,
  CROSS_SURFACE_REPO_FULL_NAME,
  CROSS_SURFACE_SECOND_BRANCH_NAME,
  CROSS_SURFACE_SESSIONS,
  CROSS_SURFACE_USER_A,
  computeExpectedActivityRollup,
  computeExpectedBoundedCostCompleteness,
  computeExpectedBranchRollup,
  computeExpectedCostCompleteness,
  computeExpectedMergedTrace,
  type ParityPerSessionUsage,
  parityCostEvidenceForEvent,
  paritySessionUsageSortKey,
} from "@repo/lib/branches/__tests__/cross-surface-parity-fixture";
import { rollupBranchActivity } from "@repo/lib/branches/activity-rollup";
import { afterEach, describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { branchReadService } from "@/app/branches/branch-read-service";
import { branchService } from "@/app/branches/branch-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

async function createComputeTarget(
  organizationId: string,
  userId: string,
  label: string
): Promise<string> {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: `cross-surface-${label}`,
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return target.id;
}

async function seedRepo(organizationId: string): Promise<string> {
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: randomUUID(),
        accountId: "acct-parity",
        accountLogin: "acme",
        accountType: "Organization",
        status: GitHubInstallationStatus.ACTIVE,
        senderLogin: "sender",
        senderId: "sender-parity",
        repositories: {
          create: {
            ...persistedGitHubRepositoryAuthority({
              githubRepoId: "repo-parity",
              fullName: CROSS_SURFACE_REPO_FULL_NAME,
            }),
            name: "parity",
            owner: "acme",
            private: false,
          },
        },
      },
      include: { repositories: true },
    })
  );
  const repo = installation.repositories[0];
  if (!repo) {
    throw new Error("cross-surface: failed to seed repository");
  }
  return repo.id;
}

async function seedBranch(
  organizationId: string,
  repositoryId: string,
  projectId: string,
  branchName: string = CROSS_SURFACE_BRANCH_NAME
): Promise<string> {
  const result = await branchService.upsertBranchArtifact({
    organizationId,
    repositoryId,
    repositoryFullName: CROSS_SURFACE_REPO_FULL_NAME,
    branchName,
    projectId,
  });
  if (!result.ok) {
    throw new Error("cross-surface: failed to seed branch");
  }
  const branch = await withDb((db) =>
    db.branchDetail.findFirstOrThrow({
      where: {
        organizationId,
        repositoryFullName: normalizeRepoFullName(CROSS_SURFACE_REPO_FULL_NAME),
        branchName,
      },
      select: { artifactId: true },
    })
  );
  await withDb((db) =>
    db.branchDetail.update({
      where: { artifactId: branch.artifactId },
      data: {
        firstPushedAt: new Date(CROSS_SURFACE_SESSIONS[0].startedAt),
        pushSource: BranchPushSource.Session,
      },
    })
  );
  return branch.artifactId;
}

async function seedSession(
  context: { organizationId: string; userId: string; computeTargetId: string },
  spec: (typeof CROSS_SURFACE_SESSIONS)[number]
): Promise<string> {
  const activity = CROSS_SURFACE_ACTIVITY[spec.externalSessionId];
  const session: SyncedAgentSession = {
    externalSessionId: spec.externalSessionId,
    status: "completed",
    harness: spec.harness,
    model: spec.model,
    cwd: "/tmp/cross-surface-parity",
    startedAt: spec.startedAt,
    updatedAt: spec.endedAt,
    endedAt: spec.endedAt,
    agents: [],
    events: [],
    tokenUsageByModel: [
      {
        model: spec.model,
        inputTokens: spec.usage.inputTokens,
        outputTokens: spec.usage.outputTokens,
        cacheReadTokens: spec.usage.cacheReadTokens,
        cacheWriteTokens: spec.usage.cacheWriteTokens,
        estimatedCostUsd: spec.usage.estimatedCostUsd,
      },
    ],
    ...(activity
      ? {
          activitySegmentRows: activity.segments.map((segment) => ({
            phase: segment.phase,
            startMs: segment.startMs,
            endMs: segment.endMs,
            confidence: segment.confidence,
            evidenceLayers: [],
            version: 1,
          })),
          tokenEvents: activity.tokenEvents.map((event, index) => {
            const evidence = parityCostEvidenceForEvent(
              spec.externalSessionId,
              index,
              event.costUsd
            );
            return {
              externalEventId: `${spec.externalSessionId}-event-${index}`,
              model: spec.model,
              inputTokens: event.inputTokens,
              outputTokens: event.outputTokens,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              ...(event.costUsd == null
                ? {}
                : { estimatedCostUsd: event.costUsd }),
              ...evidence,
              createdAt: event.createdAt,
            };
          }),
        }
      : {}),
  };
  const payload: DesktopAgentSessionsPayload = {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: 1,
    sessions: [session],
  };
  await agentSessionsService.upsertSessions(context, payload);
  const row = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: context.computeTargetId,
          externalSessionId: spec.externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  return row.artifactId;
}

async function linkSessionToBranch(
  organizationId: string,
  sessionArtifactId: string,
  branchArtifactId: string,
  branchName: string = CROSS_SURFACE_BRANCH_NAME
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionArtifactId,
        targetId: branchArtifactId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          branchName,
          branchRepositoryFullName: CROSS_SURFACE_REPO_FULL_NAME,
        },
      },
    })
  );
}

async function seedCloudScenario(): Promise<{
  organizationId: string;
  branchArtifactId: string;
  primaryProjectId: string;
}> {
  const organizationId = await createTestOrganization();
  const userA = await createTestUser(organizationId);
  const userB = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, userA.id);
  const secondProjectId = await createTestProject(organizationId, userA.id, {
    name: "Cross-surface second project",
  });
  const repositoryId = await seedRepo(organizationId);
  const branchArtifactId = await seedBranch(
    organizationId,
    repositoryId,
    projectId
  );
  const targetA = await createComputeTarget(organizationId, userA.id, "a");
  const targetB = await createComputeTarget(organizationId, userB.id, "b");

  const secondBranchArtifactId = await seedBranch(
    organizationId,
    repositoryId,
    secondProjectId,
    CROSS_SURFACE_SECOND_BRANCH_NAME
  );

  for (const spec of CROSS_SURFACE_SESSIONS) {
    const isUserA = spec.userId === CROSS_SURFACE_USER_A;
    const sessionArtifactId = await seedSession(
      {
        organizationId,
        userId: isUserA ? userA.id : userB.id,
        computeTargetId: isUserA ? targetA : targetB,
      },
      spec
    );
    await linkSessionToBranch(
      organizationId,
      sessionArtifactId,
      branchArtifactId
    );
    if (spec.externalSessionId === CROSS_SURFACE_MULTI_BRANCH_SESSION_ID) {
      await linkSessionToBranch(
        organizationId,
        sessionArtifactId,
        secondBranchArtifactId,
        CROSS_SURFACE_SECOND_BRANCH_NAME
      );
    }
  }
  return { organizationId, branchArtifactId, primaryProjectId: projectId };
}

describeIfDb("cross-surface branch parity — cloud (PRD-522 R6)", () => {
  it("cloud branch read matches the shared surface-invariant expectation", async () => {
    await committedOrganizations.run(async () => {
      const expected = computeExpectedBranchRollup();
      const { organizationId, branchArtifactId, primaryProjectId } =
        await seedCloudScenario();

      await drainUntilQuiescent();
      const detail = await branchReadService.getBranchDetail(
        organizationId,
        branchArtifactId
      );
      expect(detail).not.toBeNull();
      if (!detail) {
        return;
      }

      expect(detail.sessionIds.length).toBe(expected.sessionCount);
      expect(detail.sessions.length).toBe(expected.sessionCount);

      const sum = (pick: (s: BranchSession) => number) =>
        detail.sessions.reduce((acc, s) => acc + pick(s), 0);
      expect(sum((s) => s.inputTokens)).toBe(expected.inputTokens);
      expect(sum((s) => s.outputTokens)).toBe(expected.outputTokens);
      expect(sum((s) => s.cacheReadTokens)).toBe(expected.cacheReadTokens);
      expect(sum((s) => s.cacheWriteTokens)).toBe(expected.cacheWriteTokens);

      expect(detail.estimatedCostUsd).toBe(
        expected.perSession.reduce(
          (total, session) => total + session.estimatedCostUsd,
          0
        )
      );
      expect(detail.attributedCostUsd).toBe(expected.estimatedCostUsd);

      const actualPerSession: ParityPerSessionUsage[] = detail.sessions.map(
        (s) => ({
          inputTokens: s.inputTokens,
          outputTokens: s.outputTokens,
          cacheReadTokens: s.cacheReadTokens,
          cacheWriteTokens: s.cacheWriteTokens,
          estimatedCostUsd: s.estimatedCostUsd ?? 0,
        })
      );
      expect(actualPerSession.map(paritySessionUsageSortKey).sort()).toEqual(
        expected.perSession.map(paritySessionUsageSortKey).sort()
      );

      const trace = await branchReadService.getBranchTrace(
        organizationId,
        branchArtifactId,
        { limit: 100, offset: 0 }
      );
      expect(trace).not.toBeNull();
      const normalizedTrace = (trace?.items ?? []).map((item) => ({
        type: item.type,
        tMs: Date.parse((item as { t?: string }).t ?? ""),
        gapMs: (item as { gapMs?: number }).gapMs ?? null,
      }));
      expect(normalizedTrace).toEqual(computeExpectedMergedTrace());

      expect(rollupBranchActivity(detail)).toEqual(
        computeExpectedActivityRollup()
      );

      const projectFilteredList = await branchReadService.listBranches(
        organizationId,
        {
          limit: 100,
          offset: 0,
          projectId: [primaryProjectId],
        }
      );
      expect(projectFilteredList.items.map((item) => item.id)).toEqual([
        branchArtifactId,
      ]);
      expect(projectFilteredList.items[0]?.attributedCostUsd).toBe(
        expected.estimatedCostUsd
      );
      expect(
        Object.values(projectFilteredList.sessionBranchCount ?? {}).sort()
      ).toEqual([1, 1, 2]);

      const usage = await branchReadService.getBranchUsage(organizationId, {
        limit: 100,
        offset: 0,
      });
      expect(usage.costCompleteness).toEqual(computeExpectedCostCompleteness());
      const boundedUsage = await branchReadService.getBranchUsage(
        organizationId,
        {
          limit: 100,
          offset: 0,
          startDate: new Date(CROSS_SURFACE_BOUNDED_START),
          endDate: new Date(CROSS_SURFACE_BOUNDED_END),
        }
      );
      const expectedBounded = computeExpectedBoundedCostCompleteness();
      expect(boundedUsage.costCompleteness).toEqual(expectedBounded);
      expect(boundedUsage.totalEstimatedCost).toBe(
        "subtotalUsd" in expectedBounded ? expectedBounded.subtotalUsd : 0
      );
    });
  });
});

function createTestOrganization(): Promise<string> {
  return committedOrganizations.create();
}
