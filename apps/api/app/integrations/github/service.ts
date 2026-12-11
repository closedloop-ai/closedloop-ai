import type {
  GitHubInstallationStatus as ApiGitHubInstallationStatus,
  GetBranchesResponse,
  GitHubIntegrationStatus,
} from "@repo/api/src/types/github";
import { GitHubInstallationStatus as ApiGitHubInstallationStatusValue } from "@repo/api/src/types/github";
import { Result, Status } from "@repo/api/src/types/result";
import type {
  GitHubInstallation,
  GitHubInstallationRepository,
} from "@repo/database";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { deleteInstallation } from "@repo/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { projectsService } from "@/app/projects/service";
import type { GitHubReadCostRoute } from "@/lib/github/github-read-cost-log";
import { filterUnclaimedRepositoryWebhookObservations } from "@/lib/github/repository-default-observation-receipt";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import { resolveGitHubDataConnectionStatus } from "./data-connection-status";
import {
  type ClaimGitHubInstallationDeps,
  claimGitHubInstallation,
  type InstallationClaimResult,
} from "./service/installation-claim";
import type { VerifiedObservedRepository } from "./service/observed-repository-read";
import type {
  GetPullRequestsResponse,
  RepositoryPullRequestReadOptions,
} from "./service/pull-request-list-read";
import { runRepositoryArtifactRelink } from "./service/repository-artifact-relink";
import {
  readBranches,
  readInstallationRepositories,
  readObservedRepositories,
  readPullRequests,
} from "./service/repository-read";
import {
  createRepositoryArtifactRelinkResult,
  RepositoryArtifactRelinkFailureStage,
  RepositoryArtifactRelinkReason,
  type RepositoryArtifactRelinkResult,
} from "./service/repository-relink-telemetry";
import {
  bulkUpsertInstallationRepositories,
  findInstallationRepositoriesByIds,
  type RepositoryInput,
  tombstoneRepositoriesAbsentFrom,
} from "./service/repository-sync";

export type { RepositoryInput } from "./service/repository-sync";

export const githubService = {
  async getIntegrationStatus(
    organizationId: string,
    userId?: string | null
  ): Promise<GitHubIntegrationStatus> {
    const { githubDataConnection, installation } = await withDb(async (db) => {
      const installationResult = await db.gitHubInstallation.findFirst({
        where: {
          organizationId,
          status: {
            in: [
              GitHubInstallationStatus.ACTIVE,
              GitHubInstallationStatus.SUSPENDED,
            ],
          },
        },
        include: {
          repositories: { where: { removedAt: null } },
        },
      });
      const githubDataConnectionResult =
        await resolveGitHubDataConnectionStatus(db, {
          hasActiveInstallation:
            installationResult?.status === GitHubInstallationStatus.ACTIVE,
          organizationId,
          userId,
        });
      return {
        githubDataConnection: githubDataConnectionResult,
        installation: installationResult,
      };
    });

    if (!installation) {
      return {
        connected: false,
        githubDataConnection,
      };
    }

    return {
      connected: true,
      githubDataConnection,
      installation: {
        id: installation.id,
        installationId: installation.installationId,
        accountLogin: installation.accountLogin,
        accountType: installation.accountType,
        status: installation.status as ApiGitHubInstallationStatus,
        repositorySelection: installation.repositorySelection,
        repositoryCount: installation.repositories.length,
        claimedAt: installation.claimedAt?.toISOString() ?? null,
        createdAt: installation.createdAt.toISOString(),
      },
    };
  },

  upsertInstallation(
    installationId: string,
    data: {
      accountId: string;
      accountLogin: string;
      accountType: string;
      senderLogin: string;
      senderId: string;
      status?: GitHubInstallationStatus;
      permissions?: unknown;
      events?: unknown;
      repositorySelection?: string;
      organizationId?: string;
    }
  ): Promise<GitHubInstallation> {
    return withDb((db) =>
      db.gitHubInstallation.upsert({
        where: { installationId },
        create: {
          installationId,
          accountId: data.accountId,
          accountLogin: data.accountLogin,
          accountType: data.accountType,
          senderLogin: data.senderLogin,
          senderId: data.senderId,
          status: data.status ?? "PENDING_CLAIM",
          permissions: data.permissions ?? undefined,
          events: data.events ?? undefined,
          repositorySelection: data.repositorySelection,
          organizationId: data.organizationId,
        },
        update: {
          accountId: data.accountId,
          accountLogin: data.accountLogin,
          accountType: data.accountType,
          senderLogin: data.senderLogin,
          senderId: data.senderId,
          status: data.status,
          permissions: data.permissions ?? undefined,
          events: data.events ?? undefined,
          repositorySelection: data.repositorySelection,
          organizationId: data.organizationId,
        },
      })
    );
  },

  async updateInstallationStatus(
    installationId: string,
    status: GitHubInstallationStatus,
    metadata?: {
      suspendedAt?: Date | null;
      suspendedBy?: string | null;
      claimedAt?: Date | null;
      claimedByUserId?: string | null;
    }
  ): Promise<GitHubInstallation> {
    try {
      const installation = await withDb((db) =>
        db.gitHubInstallation.update({
          where: { id: installationId },
          data: {
            status,
            ...metadata,
          },
        })
      );

      log.info("[github] Updated installation status", {
        installationId,
        status,
        organizationId: installation.organizationId,
      });

      return installation;
    } catch (error) {
      log.error("[github] Failed to update installation status", {
        installationId,
        status,
        error: parseError(error),
      });
      throw error;
    }
  },

  async relinkBranchViewRepositoryCredential(input: {
    organizationId: string;
    activeRepositoryId: string;
  }): Promise<RepositoryArtifactRelinkResult> {
    const activeRepository = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          id: input.activeRepositoryId,
          removedAt: null,
          installation: {
            organizationId: input.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: {
          id: true,
          githubRepoId: true,
          fullName: true,
          installationId: true,
        },
      })
    );
    if (!activeRepository) {
      return createRepositoryArtifactRelinkResult({
        reasons: [RepositoryArtifactRelinkReason.NoActiveRepositories],
      });
    }

    return await runRepositoryArtifactRelink({
      installationId: activeRepository.installationId,
      repositories: [activeRepository],
      expectedOrganizationId: input.organizationId,
      failureStage: RepositoryArtifactRelinkFailureStage.SyncPreflightRelink,
    });
  },

  syncRepositories(
    installationId: string,
    repositories: RepositoryInput[]
  ): Promise<GitHubInstallationRepository[]> {
    return withDb
      .tx(async (tx) => {
        const incomingRepoIds = new Set(
          repositories.map((r) => r.githubRepoId)
        );

        await tombstoneRepositoriesAbsentFrom(
          tx,
          installationId,
          incomingRepoIds
        );

        if (repositories.length === 0) {
          return [];
        }

        const repositoriesToUpsert =
          await filterUnclaimedRepositoryWebhookObservations(
            tx,
            installationId,
            repositories
          );
        await bulkUpsertInstallationRepositories(
          tx,
          installationId,
          repositoriesToUpsert
        );

        const syncedRepositories =
          await tx.gitHubInstallationRepository.findMany({
            where: { installationId, removedAt: null },
          });
        return syncedRepositories;
      })
      .then(async (syncedRepositories) => {
        if (syncedRepositories.length > 0) {
          await runRepositoryArtifactRelink({
            installationId,
            repositories: syncedRepositories,
            failureStage: RepositoryArtifactRelinkFailureStage.SyncRepositories,
          });
        }
        return syncedRepositories;
      });
  },

  async addRepositories(
    installationId: string,
    repositories: RepositoryInput[]
  ): Promise<GitHubInstallationRepository[]> {
    if (repositories.length === 0) {
      log.info("[github] No repositories to add");
      return [];
    }

    const result = await withDb.tx(async (tx) => {
      const repositoriesToUpsert =
        await filterUnclaimedRepositoryWebhookObservations(
          tx,
          installationId,
          repositories
        );
      await bulkUpsertInstallationRepositories(
        tx,
        installationId,
        repositoriesToUpsert
      );

      const githubRepoIds = repositories.map((r) => r.githubRepoId);
      const addedRepositories = await findInstallationRepositoriesByIds(
        tx,
        installationId,
        githubRepoIds
      );
      return addedRepositories;
    });

    await runRepositoryArtifactRelink({
      installationId,
      repositories: result,
      failureStage: RepositoryArtifactRelinkFailureStage.AddRepositories,
    });

    log.info("[github] Added repositories", {
      installationId,
      count: result.length,
    });

    return result;
  },

  findInstallationById(id: string): Promise<GitHubInstallation | null> {
    return withDb((db) =>
      db.gitHubInstallation.findUnique({
        where: { id },
        include: {
          repositories: true,
        },
      })
    );
  },

  findInstallationByInstallationId(
    installationId: string
  ): Promise<GitHubInstallation | null> {
    return withDb((db) =>
      db.gitHubInstallation.findUnique({
        where: { installationId },
        include: {
          repositories: true,
        },
      })
    );
  },

  async findInstallationForRepoFullName(
    organizationId: string,
    fullName: string
  ): Promise<string | null> {
    const repository = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          fullName,
          removedAt: null,
          installation: {
            organizationId,
            status: ApiGitHubInstallationStatusValue.Active,
          },
        },
        select: {
          installation: {
            select: {
              installationId: true,
            },
          },
        },
      })
    );

    return repository?.installation.installationId ?? null;
  },

  async removeRepositories(
    installationId: string,
    githubRepoIds: string[]
  ): Promise<void> {
    if (githubRepoIds.length === 0) {
      log.info("[github] No repositories to remove");
      return;
    }

    await withDb((db) =>
      db.gitHubInstallationRepository.updateMany({
        where: {
          installationId,
          githubRepoId: { in: githubRepoIds },
          removedAt: null,
        },
        data: {
          removedAt: new Date(),
        },
      })
    );

    log.info("[github] Tombstoned repositories", {
      installationId,
      count: githubRepoIds.length,
      githubRepoIds,
    });
  },

  async disconnectInstallation(
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<void> {
    const installation = await withDb((db) =>
      db.gitHubInstallation.findFirst({
        where: { organizationId },
        select: { id: true, installationId: true },
      })
    );

    if (!installation) {
      log.info("[github] No installation found to disconnect", {
        organizationId,
      });
      return;
    }

    const markUninstalled = () =>
      withDb((db) =>
        db.gitHubInstallation.updateMany({
          where: { id: installation.id, organizationId },
          data: { status: GitHubInstallationStatus.UNINSTALLED },
        })
      );
    const leaseResult = await writeInShape(recordWrite, {
      unrecorded: markUninstalled,
      recorded: (record) =>
        withDb.tx(async (tx) => {
          const updated = await markUninstalled();
          if (updated.count === 1) {
            await record(tx, { changed: true });
          }
          return updated;
        }),
    });
    if (leaseResult.count !== 1) {
      log.warn("[github] Skipped disconnect because ownership changed", {
        installationId: installation.id,
        githubInstallationId: installation.installationId,
        organizationId,
      });
      return;
    }

    const result = await deleteInstallation(installation.installationId);

    if (!result.success) {
      log.warn(
        "[github] Failed to uninstall from GitHub, continuing with local disconnect",
        {
          installationId: installation.installationId,
          error: result.error,
        }
      );
    }

    log.info("[github] Disconnected and uninstalled", {
      installationId: installation.id,
      githubInstallationId: installation.installationId,
      organizationId,
      uninstalledFromGitHub: result.success,
    });
  },

  claimGitHubInstallation(
    input: { installationId: string; organizationId: string; userId: string },
    deps: Partial<ClaimGitHubInstallationDeps> = {}
  ): Promise<InstallationClaimResult> {
    return claimGitHubInstallation(input, {
      findInstallationByInstallationId: (installationId) =>
        this.findInstallationByInstallationId(installationId),
      syncRepositories: (installationRecordId, repositories) =>
        this.syncRepositories(installationRecordId, repositories),
      ...deps,
    });
  },

  confirmDifferentAccountReset(input: {
    organizationId: string;
    userId: string;
  }): Promise<Result<{ confirmed: true }>> {
    return withDb.tx<Result<{ confirmed: true }>>(async (tx) => {
      const prior = await tx.gitHubInstallation.findFirst({
        where: {
          organizationId: input.organizationId,
          status: GitHubInstallationStatus.UNINSTALLED,
        },
        select: {
          id: true,
          accountId: true,
          accountLogin: true,
          pendingNewInstallationId: true,
        },
      });
      if (!prior) {
        log.warn("[github/reset] No prior UNINSTALLED installation found", {
          organizationId: input.organizationId,
        });
        return Result.err(Status.BadRequest);
      }
      if (!prior.pendingNewInstallationId) {
        log.warn(
          "[github/reset] No pending new installation pinned on prior row",
          {
            organizationId: input.organizationId,
            priorInstallationId: prior.id,
          }
        );
        return Result.err(Status.BadRequest);
      }

      const newInstall = await tx.gitHubInstallation.findUnique({
        where: { installationId: prior.pendingNewInstallationId },
        select: {
          id: true,
          organizationId: true,
          accountId: true,
          accountLogin: true,
        },
      });
      if (!newInstall) {
        log.warn("[github/reset] Pinned new installation not found", {
          organizationId: input.organizationId,
          pendingNewInstallationId: prior.pendingNewInstallationId,
        });
        return Result.err(Status.BadRequest);
      }
      if (newInstall.accountId === prior.accountId) {
        log.warn(
          "[github/reset] Reset called with same-account install; reject",
          {
            organizationId: input.organizationId,
            accountId: prior.accountId,
          }
        );
        return Result.err(Status.BadRequest);
      }
      if (
        newInstall.organizationId &&
        newInstall.organizationId !== input.organizationId
      ) {
        log.warn(
          "[github/reset] New installation already claimed by another org",
          {
            organizationId: input.organizationId,
            newInstallationOrgId: newInstall.organizationId,
          }
        );
        return Result.err(Status.Forbidden);
      }

      const teamReposDeleted = await tx.teamRepository.deleteMany({
        where: { team: { organizationId: input.organizationId } },
      });

      await tx.gitHubInstallationRepository.updateMany({
        where: { installationId: prior.id, removedAt: null },
        data: { removedAt: new Date() },
      });

      await tx.gitHubInstallation.update({
        where: { id: prior.id },
        data: { organizationId: null, pendingNewInstallationId: null },
        select: { id: true },
      });

      await tx.gitHubInstallation.update({
        where: { id: newInstall.id },
        data: {
          organizationId: input.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
          claimedAt: new Date(),
          claimedByUserId: input.userId,
        },
        select: { id: true },
      });

      const projectsCleared =
        await projectsService.clearRepositorySettingsForOrganization(
          input.organizationId
        );

      log.info("[github/reset] Different-account reset completed", {
        organizationId: input.organizationId,
        userId: input.userId,
        priorAccountId: prior.accountId,
        priorAccountLogin: prior.accountLogin,
        newAccountId: newInstall.accountId,
        newAccountLogin: newInstall.accountLogin,
        priorInstallationId: prior.id,
        newInstallationId: newInstall.id,
        teamRepositoriesDeleted: teamReposDeleted.count,
        projectsWithOverridesCleared: projectsCleared,
      });

      return Result.ok({ confirmed: true as const });
    });
  },

  getRepositories(
    organizationId: string,
    orderBy?: Array<{
      lastPushedAt?: { sort: "asc" | "desc"; nulls?: "first" | "last" };
      name?: "asc" | "desc";
    }>
  ): Promise<GitHubInstallationRepository[]> {
    return readInstallationRepositories(organizationId, orderBy);
  },

  getObservedRepositories(
    organizationId: string
  ): Promise<VerifiedObservedRepository[]> {
    return readObservedRepositories(organizationId);
  },

  getBranches(
    repositoryId: string,
    organizationId: string,
    limit = 20,
    readerUserId?: string
  ): Promise<GetBranchesResponse> {
    return readBranches(repositoryId, organizationId, limit, readerUserId);
  },

  getPullRequests(
    repositoryId: string,
    organizationId: string,
    options?: RepositoryPullRequestReadOptions,
    costRoute?: GitHubReadCostRoute
  ): Promise<GetPullRequestsResponse> {
    return readPullRequests(repositoryId, organizationId, options, costRoute);
  },
};
