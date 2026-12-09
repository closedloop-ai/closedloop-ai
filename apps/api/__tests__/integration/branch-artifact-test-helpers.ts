import type { PushEvent } from "@octokit/webhooks-types";
import { BranchPushSource } from "@repo/api/src/types/artifact";
import {
  IssueStatus,
  RepositoryRole,
  SnapshotSource,
} from "@repo/api/src/types/document";
import {
  ArtifactSubtype,
  ArtifactType,
  GitHubInstallationStatus,
  withDb,
} from "@repo/database";
import { GitHubAppInstallationLookupStatus } from "@repo/github/app-installation";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { stampBranchFirstPush } from "@/app/branches/branch-push-state";
import { branchReadService } from "@/app/branches/branch-read-service";
import { persistedGitHubRepositoryAuthority } from "../fixtures/repository-default-authority";
import {
  createCommittedTestOrganizationTracker,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

export type TestContext = {
  organizationId: string;
  userId: string;
  projectId: string;
  sourceArtifactId: string;
  repositoryId: string;
  repositoryFullName: string;
  githubRepoId: number;
  installationRecordId: string;
  installationId: string;
};

type CommittedBranchTest = (
  run: (context: TestContext) => Promise<void>
) => Promise<void>;

const NON_DIGITS = /\D/g;

/**
 * Seed the org + GitHub installation + repository + project + source feature
 * document the branch-artifact suites assert against.
 *
 * @param onSeeded applied after seeding, for per-file `vi.hoisted` mock wiring
 * that cannot be imported across module boundaries.
 */
export async function seedBranchTestContext(
  onSeeded?: (context: TestContext) => void
): Promise<TestContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const githubRepoId = Math.floor(Math.random() * 1_000_000_000);
  const suffix = organizationId.replaceAll("-", "").slice(0, 8);
  const repositoryFullName = `owner/repo-${suffix}`;
  const installationId = `100000${githubRepoId}`;
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId,
        accountId: `acct-${suffix}`,
        accountLogin: "owner",
        accountType: "Organization",
        senderLogin: "sender",
        senderId: "sender-id",
        status: GitHubInstallationStatus.ACTIVE,
        repositories: {
          create: {
            ...persistedGitHubRepositoryAuthority({
              githubRepoId: String(githubRepoId),
              fullName: repositoryFullName,
            }),
            name: `repo-${suffix}`,
            owner: "owner",
            private: false,
          },
        },
      },
      include: { repositories: true },
    })
  );
  const repository = installation.repositories[0];
  if (!repository) {
    throw new Error("Failed to seed repository");
  }

  const projectId = await createTestProject(organizationId, user.id);

  await withDb((db) =>
    db.team.create({
      data: {
        organizationId,
        name: `Team ${suffix}`,
        slug: `team-${suffix}`,
        repositories: {
          create: {
            installationRepositoryId: repository.id,
            isDefaultSelected: true,
            isPrimary: true,
          },
        },
        projects: {
          create: { projectId },
        },
      },
    })
  );

  const sourceArtifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        projectId,
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.FEATURE,
        name: "FEA-1116 integration fixture",
        slug: "FEA-1116",
        status: IssueStatus.Done,
        assigneeId: user.id,
        createdById: user.id,
        document: {
          create: {
            repositorySnapshot: {
              repositories: [
                {
                  fullName: repository.fullName,
                  role: RepositoryRole.Primary,
                  position: 0,
                  branch: "main",
                },
              ],
              source: SnapshotSource.ProjectDefaults,
            },
            versions: {
              create: {
                version: 1,
                content: "Branch artifact integration fixture",
                createdById: user.id,
              },
            },
          },
        },
      },
      select: { id: true },
    })
  );

  const context: TestContext = {
    organizationId,
    userId: user.id,
    projectId,
    sourceArtifactId: sourceArtifact.id,
    repositoryId: repository.id,
    repositoryFullName: repository.fullName,
    githubRepoId,
    installationRecordId: installation.id,
    installationId: installation.installationId,
  };
  onSeeded?.(context);
  return context;
}

export function createCommittedBranchTestRunner(
  setup: () => Promise<TestContext>,
  settle: () => Promise<void>
): CommittedBranchTest {
  const organizations = createCommittedTestOrganizationTracker();
  return async (run) => {
    const context = await setup();
    organizations.track(context.organizationId);
    try {
      await run(context);
    } finally {
      await settle();
      await organizations.cleanup();
    }
  };
}

export async function stampBranchSessionPushes(
  branchArtifactIds: readonly string[],
  pushedAt: Date
): Promise<void> {
  await withDb(async (db) => {
    for (const branchArtifactId of branchArtifactIds) {
      await stampBranchFirstPush(
        db,
        branchArtifactId,
        pushedAt,
        BranchPushSource.Session
      );
    }
  });
}

export function pushEvent(
  ctx: TestContext,
  input: {
    branchName: string;
    before: string;
    after: string;
    created?: boolean;
    deleted?: boolean;
    pushedAt?: string;
  }
): PushEvent {
  return {
    ref: `refs/heads/${input.branchName}`,
    before: input.before,
    after: input.after,
    repository: {
      id: ctx.githubRepoId,
      name: ctx.repositoryFullName.split("/")[1],
      full_name: ctx.repositoryFullName,
      owner: { login: ctx.repositoryFullName.split("/")[0] },
      private: false,
      default_branch: "main",
      pushed_at: input.pushedAt ?? "2026-05-15T00:00:00Z",
    },
    commits: [
      {
        id: input.after,
        message: "Update branch",
        timestamp: "2026-05-15T00:00:00Z",
        added: [],
        removed: [],
        modified: [],
      },
    ],
    installation: {
      id: Number(ctx.installationId.replace(NON_DIGITS, "") || 1),
    },
    created: input.created ?? false,
    deleted: input.deleted ?? false,
  } as unknown as PushEvent;
}

export async function findBranchArtifact(
  repositoryId: string,
  branchName: string
) {
  const branch = await withDb((db) =>
    db.branchDetail.findFirst({
      where: {
        repositoryId,
        branchName,
      },
      include: {
        artifact: true,
        currentPullRequestDetail: true,
      },
    })
  );
  if (!branch) {
    throw new Error(`Branch artifact not found for ${branchName}`);
  }
  return branch;
}

export function makeGrantedClaimDeps(installationId: string | number) {
  return {
    getInstallation: () =>
      Promise.resolve({
        status: GitHubAppInstallationLookupStatus.Found,
        installation: {
          id: Number(installationId),
          account: { id: 1, login: "owner", type: "Organization" },
          permissions: {},
          events: [],
          repositorySelection: "all",
        },
      }),
    resolveClerkCredential: () =>
      Promise.resolve({
        ok: true as const,
        credential: {
          token: "clerk-token",
          scopes: ["repo"],
          externalAccountId: "ea-1",
        },
      }),
    fetchAuthenticatedGitHubUser: () => Promise.resolve({ id: 1 }),
    fetchOrgMembershipState: () =>
      Promise.resolve({
        status: "confirmed" as const,
        state: "active",
        role: "admin",
      }),
  };
}

export const settledBranchReads = {
  async listBranches(
    ...args: Parameters<typeof branchReadService.listBranches>
  ) {
    await drainUntilQuiescent();
    return await branchReadService.listBranches(...args);
  },
  async getBranchDetail(
    ...args: Parameters<typeof branchReadService.getBranchDetail>
  ) {
    await drainUntilQuiescent();
    return await branchReadService.getBranchDetail(...args);
  },
};
