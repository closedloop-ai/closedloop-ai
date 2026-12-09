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
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { branchService } from "@/app/branches/branch-service";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "./db-helpers";

export const SHARED_REPO_FULL_NAME = "acme/app";
export const SHARED_BRANCH_NAME = "feature/shared";
export const SHARED_EXTERNAL_SESSION_ID = "shared-external-session";

const SESSION_STARTED_AT = "2026-06-10T10:00:00.000Z";
const SESSION_UPDATED_AT = "2026-06-10T11:00:00.000Z";

export type SeededOrg = {
  organizationId: string;
  userId: string;
  projectId: string;
  computeTargetId: string;
  repositoryId: string;
  branchArtifactId: string;
  sessionArtifactId: string;
};

export type TwoOrgFixture = {
  orgA: SeededOrg;
  orgB: SeededOrg;
};

async function seedRepo(
  organizationId: string,
  label: string
): Promise<string> {
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: randomUUID(),
        accountId: `acct-${label}`,
        accountLogin: "acme",
        accountType: "Organization",
        status: GitHubInstallationStatus.ACTIVE,
        senderLogin: "sender",
        senderId: `sender-${label}`,
        repositories: {
          create: {
            ...persistedGitHubRepositoryAuthority({
              githubRepoId: `repo-${label}`,
              fullName: SHARED_REPO_FULL_NAME,
            }),
            name: "app",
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
    throw new Error("two-org-fixture: failed to seed repository");
  }
  return repo.id;
}

async function seedBranch(
  organizationId: string,
  repositoryId: string,
  projectId: string
): Promise<string> {
  const result = await branchService.upsertBranchArtifact({
    organizationId,
    repositoryId,
    repositoryFullName: SHARED_REPO_FULL_NAME,
    branchName: SHARED_BRANCH_NAME,
    projectId,
  });
  if (!result.ok) {
    throw new Error("two-org-fixture: failed to seed branch");
  }
  const branch = await withDb((db) =>
    db.branchDetail.findFirstOrThrow({
      where: {
        organizationId,
        repositoryFullName: normalizeRepoFullName(SHARED_REPO_FULL_NAME),
        branchName: SHARED_BRANCH_NAME,
      },
      select: { artifactId: true },
    })
  );
  await withDb((db) =>
    db.branchDetail.update({
      where: { artifactId: branch.artifactId },
      data: {
        firstPushedAt: new Date(SESSION_STARTED_AT),
        pushSource: BranchPushSource.Session,
      },
    })
  );
  return branch.artifactId;
}

async function seedSession(
  context: {
    organizationId: string;
    userId: string;
    computeTargetId: string;
  },
  batchId: string
): Promise<string> {
  const session: SyncedAgentSession = {
    externalSessionId: SHARED_EXTERNAL_SESSION_ID,
    status: "active",
    harness: "codex",
    cwd: "/tmp/two-org-fixture",
    startedAt: SESSION_STARTED_AT,
    updatedAt: SESSION_UPDATED_AT,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    tokenEvents: [
      {
        externalEventId: "evt-1",
        model: "claude-opus-4",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
        estimatedCostUsd: 0.5,
        createdAt: SESSION_STARTED_AT,
      },
    ],
  };
  const payload: DesktopAgentSessionsPayload = {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId,
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
  await agentSessionsService.upsertSessions(context, payload);
  const row = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: context.computeTargetId,
          externalSessionId: SHARED_EXTERNAL_SESSION_ID,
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
  branchArtifactId: string
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionArtifactId,
        targetId: branchArtifactId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
      },
    })
  );
}

async function seedOneOrg(label: string, batchId: string): Promise<SeededOrg> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `two-org-${label}`,
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  const repositoryId = await seedRepo(organizationId, label);
  const branchArtifactId = await seedBranch(
    organizationId,
    repositoryId,
    projectId
  );
  const sessionArtifactId = await seedSession(
    {
      organizationId,
      userId: user.id,
      computeTargetId: computeTarget.id,
    },
    batchId
  );
  await linkSessionToBranch(
    organizationId,
    sessionArtifactId,
    branchArtifactId
  );
  return {
    organizationId,
    userId: user.id,
    projectId,
    computeTargetId: computeTarget.id,
    repositoryId,
    branchArtifactId,
    sessionArtifactId,
  };
}

export async function seedTwoOrgFixture(): Promise<TwoOrgFixture> {
  const orgA = await seedOneOrg("a", "11111111-1111-4111-8111-111111111111");
  const orgB = await seedOneOrg("b", "22222222-2222-4222-8222-222222222222");
  await drainUntilQuiescent();
  return { orgA, orgB };
}
