import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ArtifactType: {
      BRANCH: "BRANCH",
      SESSION: "SESSION",
    },
    GitHubInstallationStatus: {
      ACTIVE: "ACTIVE",
    },
  });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return {
    ...actual,
    getSinglePullRequestWithProviderResult: vi.fn(),
  };
});

vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: vi.fn(),
}));

vi.mock("@repo/auth/server", () => ({
  clerkClient: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    warn: vi.fn(),
  },
}));

const persistPullRequestLifecycleActivityMock = vi.hoisted(() => vi.fn());

vi.mock("@/app/branches/pull-request-lifecycle-activity", async () => {
  const actual = await vi.importActual<
    typeof import("@/app/branches/pull-request-lifecycle-activity")
  >("@/app/branches/pull-request-lifecycle-activity");
  return {
    ...actual,
    persistPullRequestLifecycleActivityInTransaction:
      persistPullRequestLifecycleActivityMock,
  };
});

vi.mock("@/app/branches/pull-request-author-identity", () => ({
  ensurePullRequestAuthorIdentity: vi.fn(),
}));

import { GitHubActorType } from "@repo/api/src/types/github-actor";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  GitHubSyncResultReason,
} from "@repo/api/src/types/github-read-model";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  RepositoryDefaultReason,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { clerkClient } from "@repo/auth/server";
import {
  GitHubProviderResultStatus,
  GitHubUserTokenProviderResultStatus,
  getSinglePullRequestWithProviderResult,
} from "@repo/github";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { log } from "@repo/observability/log";
import {
  actorUserId,
  branchArtifactId,
  createMockDb,
  makeBranchTarget,
  makeProviderPullRequest,
  makePullRequestDetailRow,
  makeSessionPrLink,
  makeUserConnection,
  now,
  organizationId,
} from "@/__tests__/support/integrations/github/sync-service.test-fixtures";
import { mockWithDbAll } from "@/__tests__/utils/db-helpers";
import { ensurePullRequestAuthorIdentity } from "@/app/branches/pull-request-author-identity";
import {
  GitHubServerSyncReason,
  GitHubServerSyncStatus,
  githubServerSyncService,
} from "./sync-service";

const TOMBSTONED_REPOSITORY_WHERE = {
  removedAt: { not: null },
  githubRepoId: "gh-repo-1",
} as const;

const userTokenOctokit = { kind: "user-token-octokit" };
const mockGetUserTokenOctokit = getUserTokenOctokit as ReturnType<typeof vi.fn>;
const mockClerkClient = clerkClient as unknown as ReturnType<typeof vi.fn>;

describe("githubServerSyncService", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    wireClerkToken(["repo"]);
    mockDb = createMockDb();
    mockWithDbAll(mockDb);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchTarget());
    mockDb.artifactLink.findFirst.mockResolvedValue(makeSessionPrLink());
    mockDb.gitHubUserConnection.findUnique.mockResolvedValue(
      makeUserConnection()
    );
    mockDb.gitHubUserConnection.updateMany.mockResolvedValue({ count: 1 });
    mockDb.pullRequestDetail.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    mockDb.branchDetail.updateMany.mockResolvedValue({ count: 1 });
    persistPullRequestLifecycleActivityMock.mockResolvedValue(undefined);
    mockGetUserTokenOctokit.mockReturnValue(userTokenOctokit);
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: makeProviderPullRequest(),
    });
  });

  it("does not use user OAuth as overflow for App-covered repositories", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({ removedAt: null })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.NotApplicable,
      reason: GitHubServerSyncReason.NoTombstonedRepository,
    });
    expect(mockDb.gitHubUserConnection.findUnique).not.toHaveBeenCalled();
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
  });

  it("does not use user OAuth for inactive repositories that are not tombstoned", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({
        installationStatus: "SUSPENDED",
        removedAt: null,
      })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason: GitHubSyncResultReason.NoActiveRepository,
    });
    expect(mockDb.gitHubUserConnection.findUnique).not.toHaveBeenCalled();
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
  });

  it("denies cross-user user-token sync without an owned session PR reference", async () => {
    mockDb.artifactLink.findFirst.mockResolvedValue(null);

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason: GitHubSyncResultReason.NoEligibleSessionReference,
    });
    expect(mockDb.artifactLink.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            {
              OR: expect.arrayContaining([
                {
                  metadata: {
                    path: ["linkKind"],
                    equals: SessionArtifactLinkKind.SessionPr,
                  },
                },
                {
                  metadata: {
                    path: ["linkKinds"],
                    array_contains: [SessionArtifactLinkKind.SessionPrSet],
                  },
                },
              ]),
            },
            {
              OR: expect.arrayContaining([
                {
                  metadata: {
                    path: ["prRefs"],
                    array_contains: [
                      {
                        repositoryFullName: "closedloop-ai/closedloop-ai",
                        prNumber: 2294,
                      },
                    ],
                  },
                },
              ]),
            },
          ],
          source: expect.objectContaining({
            createdById: actorUserId,
          }),
        }),
      })
    );
    expect(mockDb.gitHubUserConnection.findUnique).not.toHaveBeenCalled();
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
    expect(mockDb.branchDetail.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fetchCredentialOwnerId: actorUserId,
          fetchCredentialType: GitHubFetchCredentialType.UserOAuth,
          fetchMechanism: GitHubFetchMechanism.Rest,
          fetchResultReason: GitHubSyncResultReason.NoEligibleSessionReference,
          fetchTrigger: GitHubFetchTrigger.UserAction,
        }),
      })
    );
  });

  it("accepts the requested identity from canonical multi-PR metadata", async () => {
    mockDb.artifactLink.findFirst.mockResolvedValue({
      metadata: {
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [SessionArtifactLinkKind.SessionPrSet],
        prRefs: [2294, 2295].map((prNumber) => ({
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber,
          relationTypes: [SessionPrRelationType.Created],
        })),
      },
    });
    mockDb.gitHubUserConnection.findUnique.mockResolvedValue(null);

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason: GitHubSyncResultReason.NoCredential,
    });
  });

  it.each([
    {
      name: "no linked account",
      wireClerk: () => wireClerkNoAccount(),
      reason: GitHubSyncResultReason.NoCredential,
    },
    {
      name: "an unreachable credential service",
      wireClerk: () => wireClerkFailure(503),
      reason: GitHubSyncResultReason.NoCredential,
    },
    {
      name: "a grant without repo",
      wireClerk: () => wireClerkToken(["read:user"]),
      reason: GitHubSyncResultReason.CredentialInsufficientScope,
    },
  ])("stops cleanly for $name", async ({ wireClerk, reason }) => {
    wireClerk();

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason,
    });
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          lastRefreshAttemptAt: now,
        }),
      })
    );
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fetchResultReason: reason }),
      })
    );
  });

  it("accepts an App-family token, which reports no scopes at all", async () => {
    mockDb.gitHubUserConnection.findUnique.mockResolvedValue(
      makeUserConnection({ scopes: [] })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    expect(getSinglePullRequestWithProviderResult).toHaveBeenCalled();
  });

  it.each([
    {
      providerStatus:
        GitHubUserTokenProviderResultStatus.CredentialUnauthorized,
      reason: GitHubSyncResultReason.CredentialRevoked,
    },
    {
      providerStatus:
        GitHubUserTokenProviderResultStatus.CredentialInsufficientScope,
      reason: GitHubSyncResultReason.CredentialInsufficientScope,
    },
  ])(
    "stamps $reason when GitHub rejects the live user token",
    async ({ providerStatus, reason }) => {
      vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
        status: providerStatus,
      });

      const result =
        await githubServerSyncService.refreshTombstonedBranchPullRequest({
          actorUserId,
          branchArtifactId,
          organizationId,
          now,
        });

      expect(result).toEqual({
        status: GitHubServerSyncStatus.Failed,
        reason,
      });
      expect(mockDb.pullRequestDetail.updateMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({
            repository: TOMBSTONED_REPOSITORY_WHERE,
          }),
        })
      );
      expect(mockDb.pullRequestDetail.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ fetchResultReason: reason }),
        })
      );
    }
  );

  it("refuses a same-named canonical row with a conflicting provider id", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({
        currentPullRequestDetailId: "pr-foreign",
        pullRequestDetails: [
          makePullRequestDetailRow({
            id: "pr-foreign",
            repositoryId: "repo-other",
            repository: {
              fullName: "closedloop-ai/closedloop-ai",
              githubRepoId: "gh-repo-other",
            },
          }),
        ],
      })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.NotApplicable,
      reason: GitHubServerSyncReason.NoCurrentPullRequest,
    });
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
  });

  it("answers not_applicable, never already_refreshing, for a PR on a live sibling repository", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({
        currentPullRequestDetailId: "pr-detail-live-sibling",
        pullRequestDetails: [
          makePullRequestDetailRow({
            id: "pr-detail-live-sibling",
            repositoryId: "repo-reinstalled",
            repository: {
              fullName: "closedloop-ai/closedloop-ai",
              githubRepoId: "gh-repo-1",
              removedAt: null,
            },
          }),
        ],
      })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.NotApplicable,
      reason: GitHubServerSyncReason.NoCurrentPullRequest,
    });
    expect(getSinglePullRequestWithProviderResult).not.toHaveBeenCalled();
    expect(mockDb.pullRequestDetail.updateMany).not.toHaveBeenCalled();
  });

  it("refreshes the live canonical PR when the pointer names an older merged row", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({
        currentPullRequestDetailId: "pr-detail-merged",
        pullRequestDetails: [
          makePullRequestDetailRow({
            id: "pr-detail-merged",
            number: 1000,
            prState: "MERGED",
            mergedAt: new Date("2026-07-01T00:00:00.000Z"),
          }),
          makePullRequestDetailRow({ id: "pr-detail-live", number: 2294 }),
        ],
      })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    expect(getSinglePullRequestWithProviderResult).toHaveBeenCalledWith(
      expect.anything(),
      "closedloop-ai",
      "closedloop-ai",
      2294,
      expect.anything()
    );
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ id: "pr-detail-live" }),
      })
    );
  });

  it("refreshes the owned PR of a branch whose pointer was never promoted", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchTarget({
        currentPullRequestDetailId: null,
        pullRequestDetails: [
          makePullRequestDetailRow({ id: "pr-detail-unpromoted" }),
        ],
      })
    );

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ id: "pr-detail-unpromoted" }),
      })
    );
    const branchUpdate = mockDb.branchDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(branchUpdate?.where).toMatchObject({
      artifactId: branchArtifactId,
      currentPullRequestDetailId: null,
    });
    const settleDetailWrite =
      mockDb.pullRequestDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(settleDetailWrite?.where).toMatchObject({
      id: "pr-detail-unpromoted",
      branchArtifact: {
        organizationId,
        branch: {
          is: {
            repository: TOMBSTONED_REPOSITORY_WHERE,
            currentPullRequestDetailId: null,
          },
        },
      },
    });
  });

  it("refreshes a tombstoned linked PR with user OAuth provenance", async () => {
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
      status: GitHubProviderResultStatus.Success,
      value: makeProviderPullRequest({
        authorProviderUserId: "123",
        authorActorType: GitHubActorType.User,
      }),
    });
    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    expect(mockGetUserTokenOctokit).toHaveBeenCalledWith("clerk-token");
    expect(getSinglePullRequestWithProviderResult).toHaveBeenCalledWith(
      userTokenOctokit,
      "closedloop-ai",
      "closedloop-ai",
      2294,
      {
        credentialType: GitHubFetchCredentialType.UserOAuth,
        credentialOwnerId: actorUserId,
        observationKey: expect.any(String),
        observedAt: now.toISOString(),
        trigger: GitHubFetchTrigger.UserAction,
      }
    );
    expect(mockDb.gitHubUserConnection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { lastUsedAt: now, scopes: ["repo"] },
        where: expect.objectContaining({
          id: "connection-1",
          organizationId,
          userId: actorUserId,
        }),
      })
    );
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          id: "pr-detail-1",
          branchArtifactId,
          repository: TOMBSTONED_REPOSITORY_WHERE,
          branchArtifact: expect.objectContaining({
            organizationId,
            branch: { is: { repository: TOMBSTONED_REPOSITORY_WHERE } },
          }),
        }),
      })
    );
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ lastRefreshAttemptAt: now }),
        data: expect.objectContaining({
          fetchCredentialOwnerId: actorUserId,
          fetchCredentialType: GitHubFetchCredentialType.UserOAuth,
          fetchMechanism: GitHubFetchMechanism.Rest,
          fetchResultReason: GitHubSyncResultReason.Success,
          fetchTrigger: GitHubFetchTrigger.UserAction,
          isDraft: false,
          additions: 33,
          deletions: 7,
          changedFiles: 4,
          lastVerifiedAt: now,
          prState: "MERGED",
          baseRefName: "main",
          authorLogin: "davetho",
          authorProviderUserId: "123",
          authorActorType: GitHubActorType.User,
        }),
      })
    );
    expect(ensurePullRequestAuthorIdentity).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        authorProviderUserId: "123",
        authorActorType: GitHubActorType.User,
      })
    );
    const currentDetailWrite =
      mockDb.pullRequestDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(currentDetailWrite?.data).not.toHaveProperty("isCurrent");
    expect(currentDetailWrite?.data).not.toHaveProperty("number");
    const branchUpdate = mockDb.branchDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(branchUpdate?.where).toMatchObject({
      artifactId: branchArtifactId,
      repository: TOMBSTONED_REPOSITORY_WHERE,
      currentPullRequestDetailId: "pr-detail-1",
    });
    expect(branchUpdate?.data).toMatchObject({
      fetchCredentialOwnerId: actorUserId,
      fetchResultReason: GitHubSyncResultReason.Success,
      headSha: "head-sha",
      headShaObservedAt: now,
    });
    expect(branchUpdate?.data).not.toHaveProperty("lastActivityAt");
    expect(persistPullRequestLifecycleActivityMock).toHaveBeenCalledWith(
      mockDb,
      {
        organizationId,
        branchArtifactId,
        pullRequestDetailId: "pr-detail-1",
        openedAt: new Date("2026-07-06T09:00:00.000Z"),
        mergedAt: new Date("2026-07-06T10:00:00.000Z"),
        closedAt: new Date("2026-07-06T10:00:00.000Z"),
      }
    );
  });

  it("omits an absent author and takes the base from the provider payload", async () => {
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
      status: GitHubProviderResultStatus.Success,
      value: makeProviderPullRequest({
        authorLogin: null,
        baseBranch: "release/24",
      }),
    });

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    const detailWrite =
      mockDb.pullRequestDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(detailWrite?.data).toMatchObject({ baseRefName: "release/24" });
    expect(detailWrite?.data).not.toHaveProperty("authorLogin");
  });

  it("rejects a refreshed PR when the stable GitHub id changed", async () => {
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
      status: GitHubProviderResultStatus.Success,
      value: makeProviderPullRequest({ githubId: "different-pr-id" }),
    });

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason: GitHubSyncResultReason.Unsupported,
    });
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fetchResultReason: GitHubSyncResultReason.Unsupported,
        }),
      })
    );
    expect(mockDb.branchDetail.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fetchResultReason: GitHubSyncResultReason.Unsupported,
        }),
      })
    );
  });

  it("does not bump branch activity for unchanged open PR refreshes", async () => {
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
      status: GitHubProviderResultStatus.Success,
      value: makeProviderPullRequest({
        closedAt: null,
        mergedAt: null,
        state: "OPEN",
      }),
    });

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Refreshed,
      reason: GitHubSyncResultReason.Success,
    });
    const branchUpdate = mockDb.branchDetail.updateMany.mock.calls.at(-1)?.[0];
    expect(branchUpdate?.data).toMatchObject({
      fetchCredentialOwnerId: actorUserId,
      fetchResultReason: GitHubSyncResultReason.Success,
      headSha: "head-sha",
      headShaObservedAt: now,
    });
    expect(branchUpdate?.data).not.toHaveProperty("lastActivityAt");
  });

  it("warns and returns retryable when GitHub is unavailable during refresh", async () => {
    mockDb.pullRequestDetail.findFirst.mockResolvedValue(
      storedPullRequestAuthority()
    );
    vi.mocked(getSinglePullRequestWithProviderResult).mockResolvedValueOnce({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Retryable,
      reason: GitHubServerSyncReason.ProviderUnavailable,
    });
    expect(log.warn).toHaveBeenCalledWith(
      "[github/sync] Tombstoned PR refresh failed",
      expect.objectContaining({
        reason: GitHubSyncResultReason.ProviderUnavailable,
        providerStatus: GitHubProviderResultStatus.ProviderUnavailable,
        branchArtifactId,
        organizationId,
      })
    );
    expect(mockDb.pullRequestDetail.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          headRepositoryDefaultBranchAvailability:
            RepositoryDefaultAvailability.Stale,
          headRepositoryDefaultBranchName: "trunk",
          headRepositoryDefaultBranchReason:
            RepositoryDefaultReason.ProviderError,
          headRepositoryDefaultBranchSource:
            RepositoryDefaultSource.PullRequestRest,
        }),
      })
    );
  });

  it("fails refresh when branch provenance settlement loses its guarded write", async () => {
    mockDb.branchDetail.updateMany.mockResolvedValueOnce({ count: 0 });

    const result =
      await githubServerSyncService.refreshTombstonedBranchPullRequest({
        actorUserId,
        branchArtifactId,
        organizationId,
        now,
      });

    expect(result).toEqual({
      status: GitHubServerSyncStatus.Failed,
      reason: GitHubServerSyncReason.GuardedWriteFailed,
    });
    expect(mockDb.branchDetail.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          repository: TOMBSTONED_REPOSITORY_WHERE,
        }),
      })
    );
    expect(log.warn).toHaveBeenCalledWith(
      "[github/sync] Tombstoned PR refresh failed",
      expect.objectContaining({
        reason: GitHubServerSyncReason.GuardedWriteFailed,
        branchArtifactId,
        organizationId,
      })
    );
  });
});

function storedPullRequestAuthority() {
  return {
    headRepositoryGithubId: "5826",
    headRepositoryFullName: "fork-owner/repo",
    headRepositoryDefaultBranchName: "trunk",
    headRepositoryDefaultBranchAvailability:
      RepositoryDefaultAvailability.Available,
    headRepositoryDefaultBranchCompleteness:
      RepositoryDefaultCompleteness.Complete,
    headRepositoryDefaultBranchReason: null,
    headRepositoryDefaultBranchSource: RepositoryDefaultSource.PullRequestRest,
    headRepositoryDefaultBranchMechanism: GitHubFetchMechanism.Rest,
    headRepositoryDefaultBranchTrigger: GitHubFetchTrigger.UserAction,
    headRepositoryDefaultBranchCredentialType:
      GitHubFetchCredentialType.UserOAuth,
    headRepositoryDefaultBranchCredentialOwnerId: actorUserId,
    headRepositoryDefaultBranchObservationKey: "previous-attempt",
    headRepositoryDefaultBranchObservedAt: new Date("2026-07-06T08:00:00.000Z"),
    headRepositoryDefaultBranchEventAt: null,
  };
}

function wireClerkToken(scopes: string[]) {
  mockClerkClient.mockResolvedValue({
    users: {
      getUserOauthAccessToken: vi.fn().mockResolvedValue({
        data: [{ token: "clerk-token", scopes, externalAccountId: "ea-1" }],
      }),
    },
  });
}

function wireClerkNoAccount() {
  mockClerkClient.mockResolvedValue({
    users: { getUserOauthAccessToken: vi.fn().mockResolvedValue({ data: [] }) },
  });
}

function wireClerkFailure(status: number) {
  mockClerkClient.mockResolvedValue({
    users: {
      getUserOauthAccessToken: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("clerk"), { status })),
    },
  });
}
