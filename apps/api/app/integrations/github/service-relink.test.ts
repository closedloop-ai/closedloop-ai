import type * as GitHubModule from "@repo/github";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getMockWithDb,
  mockWithDbCall,
  mockWithDbTx,
} from "../../../__tests__/utils/db-helpers";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (parts: unknown[]) => ({ strings: [], values: parts }),
  },
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
  },
  GitHubInstallationStatus: {
    PENDING_CLAIM: "PENDING_CLAIM",
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    UNINSTALLED: "UNINSTALLED",
  },
}));

vi.mock("@repo/github", async (importOriginal) => {
  const actual = await importOriginal<typeof GitHubModule>();
  return {
    deleteInstallation: vi.fn(),
    getRepositoryBranches: vi.fn(),
    getRepositoryPullRequestsWithMetadata: vi.fn(),
    GitHubProviderResultStatus: actual.GitHubProviderResultStatus,
  };
});

vi.mock("@repo/github/installation-auth", () => ({
  getInstallationOctokit: vi.fn(),
}));

vi.mock("@repo/github/keys", () => ({
  keys: vi.fn(() => ({
    GITHUB_APP_CLIENT_ID: "test-client-id",
    GITHUB_APP_CLIENT_SECRET: "test-client-secret",
  })),
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));

vi.mock("@repo/observability/error", () => ({
  parseError: vi.fn((err: unknown) => String(err)),
}));

vi.mock("@/app/integrations/github/public-repositories/service", () => ({
  publicRepositoryService: { getBranches: vi.fn() },
}));

import { GitHubInstallationStatus } from "@repo/database";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { githubService } from "@/app/integrations/github/service";
import {
  RepositoryArtifactRelinkFailureReason,
  RepositoryArtifactRelinkFailureStage,
  RepositoryArtifactRelinkMetricName,
  RepositoryArtifactRelinkReason,
  RepositoryArtifactRelinkStatus,
} from "@/app/integrations/github/service/repository-relink-telemetry";

const mockEmitTelemetryMetric = emitTelemetryMetric as ReturnType<typeof vi.fn>;

const ORG_ID = "org-1";
const INSTALLATION_ID = "install-1";

describe("githubService.relinkBranchViewRepositoryCredential", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns no-active-repository taxonomy when the active row is unavailable", async () => {
    const mockDb = {
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    mockWithDbCall(mockDb);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: "missing-active-repo",
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.NoActiveRepositories],
    });
    expect(getMockWithDb().tx).not.toHaveBeenCalled();
  });

  it("distinguishes an unreachable installation from an unavailable repository row", async () => {
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue({
          id: "active-repo-1",
          githubRepoId: "r-1",
          fullName: "org/repo",
          installationId: INSTALLATION_ID,
        }),
      },
    });
    mockWithDbTx({
      gitHubInstallation: { findFirst: vi.fn().mockResolvedValue(null) },
      gitHubInstallationRepository: { findMany: vi.fn() },
    });

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: "active-repo-1",
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.NoActiveInstallation],
      activeRepositoryCount: 1,
    });
  });

  it("returns completed counts for eligible stale branch and PR rows", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    const relinkTx = {
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "stale-repo-1",
            githubRepoId: "r-1",
            fullName: "org/old-repo",
          },
        ]),
      },
      branchDetail: {
        findMany: vi.fn().mockImplementation(({ where }) =>
          where.repositoryId === activeRepository.id
            ? Promise.resolve([])
            : Promise.resolve([
                {
                  artifactId: "branch-artifact-1",
                  branchName: "feature/relink",
                  currentPullRequestDetailId: "pr-1",
                },
              ])
        ),
        update: vi.fn().mockResolvedValue({}),
      },
      pullRequestDetail: {
        findFirst: vi.fn().mockResolvedValue({ id: "pr-1" }),
        findMany: vi
          .fn()
          .mockImplementation(({ where }) =>
            where.repositoryId === activeRepository.id
              ? Promise.resolve([])
              : Promise.resolve([{ id: "pr-1", isCurrent: true, number: 42 }])
          ),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    mockWithDbTx(relinkTx);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Completed,
      branchRelinkedCount: 1,
      pullRequestRelinkedCount: 1,
    });
    expect(relinkTx.branchDetail.update).toHaveBeenCalledWith({
      where: { artifactId: "branch-artifact-1" },
      data: {
        currentPullRequestDetailId: "pr-1",
        repositoryId: "active-repo-1",
      },
      select: { artifactId: true },
    });
    expect(relinkTx.pullRequestDetail.update).toHaveBeenCalledWith({
      where: { id: "pr-1" },
      data: { isCurrent: true, repositoryId: "active-repo-1" },
      select: { id: true },
    });
    expect(relinkTx.pullRequestDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          repositoryId: activeRepository.id,
          number: { in: [42] },
        }),
      })
    );
    expect(relinkTx.branchDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          repositoryId: activeRepository.id,
          branchName: { in: ["feature/relink"] },
        }),
      })
    );
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: RepositoryArtifactRelinkMetricName.Completed,
        status: RepositoryArtifactRelinkStatus.Completed,
        branchRelinkedCount: 1,
        pullRequestRelinkedCount: 1,
      })
    );
  });

  it("reports skipped/guarded_write_failed when the relink row vanished, never a count it did not write", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    const relinkTx = {
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "stale-repo-1",
            githubRepoId: "r-1",
            fullName: "org/old-repo",
          },
        ]),
      },
      branchDetail: {
        findMany: vi.fn().mockImplementation(({ where }) =>
          where.repositoryId === activeRepository.id
            ? Promise.resolve([])
            : Promise.resolve([
                {
                  artifactId: "branch-artifact-1",
                  branchName: "feature/relink",
                  currentPullRequestDetailId: "pr-1",
                },
              ])
        ),
        update: vi
          .fn()
          .mockRejectedValue(
            Object.assign(
              new Error("synthetic P2025 for branchDetail.update"),
              { code: "P2025" }
            )
          ),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      pullRequestDetail: {
        findFirst: vi.fn().mockResolvedValue({ id: "pr-1" }),
        findMany: vi
          .fn()
          .mockImplementation(({ where }) =>
            where.repositoryId === activeRepository.id
              ? Promise.resolve([])
              : Promise.resolve([{ id: "pr-1", isCurrent: true, number: 42 }])
          ),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    mockWithDbTx(relinkTx);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.GuardedWriteFailed],
      branchRelinkedCount: 0,
      pullRequestRelinkedCount: 0,
    });
    expect(mockEmitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: RepositoryArtifactRelinkMetricName.Completed,
      })
    );
  });

  it("reports skipped/guarded_write_failed when the relink PR-detail row vanished", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    const relinkTx = {
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "stale-repo-1",
            githubRepoId: "r-1",
            fullName: "org/old-repo",
          },
        ]),
      },
      branchDetail: {
        findMany: vi.fn().mockImplementation(({ where }) =>
          where.repositoryId === activeRepository.id
            ? Promise.resolve([])
            : Promise.resolve([
                {
                  artifactId: "branch-artifact-1",
                  branchName: "feature/relink",
                  currentPullRequestDetailId: "pr-1",
                },
              ])
        ),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      pullRequestDetail: {
        findFirst: vi.fn().mockResolvedValue({ id: "pr-1" }),
        findMany: vi
          .fn()
          .mockImplementation(({ where }) =>
            where.repositoryId === activeRepository.id
              ? Promise.resolve([])
              : Promise.resolve([{ id: "pr-1", isCurrent: true, number: 42 }])
          ),
        update: vi
          .fn()
          .mockRejectedValue(
            Object.assign(
              new Error("synthetic P2025 for pullRequestDetail.update"),
              { code: "P2025" }
            )
          ),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    mockWithDbTx(relinkTx);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.GuardedWriteFailed],
      branchRelinkedCount: 0,
      pullRequestRelinkedCount: 0,
    });
    expect(relinkTx.branchDetail.update).not.toHaveBeenCalled();
    expect(mockEmitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: RepositoryArtifactRelinkMetricName.Completed,
      })
    );
  });

  it("returns skipped on an idempotent second sweep with no stale rows", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    mockWithDbTx({
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.None],
      branchRelinkedCount: 0,
      pullRequestRelinkedCount: 0,
    });
  });

  it("returns relink result when sync-preflight metric emission throws", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    mockWithDbTx({
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });
    mockEmitTelemetryMetric
      .mockImplementationOnce(() => {
        throw new Error("telemetry unavailable");
      })
      .mockImplementationOnce(() => undefined);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Skipped,
      reasons: [RepositoryArtifactRelinkReason.None],
    });
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith({
      metric: RepositoryArtifactRelinkMetricName.Failed,
      count: 1,
      stage: RepositoryArtifactRelinkFailureStage.SyncPreflightRelink,
      reason: RepositoryArtifactRelinkFailureReason.TelemetryEmitFailed,
    });
  });

  it("returns branch collision taxonomy without unsafe overwrite", async () => {
    const activeRepository = {
      id: "active-repo-1",
      githubRepoId: "r-1",
      fullName: "org/repo",
      installationId: INSTALLATION_ID,
    };
    mockWithDbCall({
      gitHubInstallationRepository: {
        findFirst: vi.fn().mockResolvedValue(activeRepository),
      },
    });
    const relinkTx = {
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({
          organizationId: ORG_ID,
          status: GitHubInstallationStatus.ACTIVE,
        }),
      },
      gitHubInstallationRepository: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "stale-repo-1",
            githubRepoId: "r-1",
            fullName: "org/old-repo",
          },
        ]),
      },
      branchDetail: {
        findMany: vi.fn().mockImplementation(({ where }) =>
          where.repositoryId === activeRepository.id
            ? Promise.resolve([
                {
                  artifactId: "existing-branch-artifact",
                  branchName: "feature/relink",
                },
              ])
            : Promise.resolve([
                {
                  artifactId: "branch-artifact-1",
                  branchName: "feature/relink",
                  currentPullRequestDetailId: "pr-1",
                },
              ])
        ),
        update: vi.fn(),
      },
      pullRequestDetail: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    mockWithDbTx(relinkTx);

    const result = await githubService.relinkBranchViewRepositoryCredential({
      organizationId: ORG_ID,
      activeRepositoryId: activeRepository.id,
    });

    expect(result).toMatchObject({
      status: RepositoryArtifactRelinkStatus.Partial,
      reasons: [RepositoryArtifactRelinkReason.BranchNameCollision],
      branchCollisionSkippedCount: 1,
    });
    expect(relinkTx.branchDetail.update).not.toHaveBeenCalled();
    expect(relinkTx.pullRequestDetail.update).not.toHaveBeenCalled();
  });
});
