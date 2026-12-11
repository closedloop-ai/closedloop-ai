import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import type { SyncedArtifactRef } from "@repo/api/src/types/session-artifact-link";
import { vi } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { branchBatchObserver } from "./branch-batch-observer";
import { routeExistingBranchRows } from "./existing-branch-rows-double";
import {
  buildDefaultAgentSessionEventMocks,
  buildDefaultAgentSessionMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  SESSION_STARTED_AT,
  withPersistedSessionArtifactId,
} from "./service.test-harness";

export type BranchIngestMocks = {
  linkRow: ReturnType<typeof vi.fn>;
  pushRow: ReturnType<typeof vi.fn>;
  artifactCreateMany: ReturnType<typeof vi.fn>;
  branchCreateMany: ReturnType<typeof vi.fn>;
  artifactLinkUpsert: ReturnType<typeof vi.fn>;
  artifactLinkFindFirst: ReturnType<typeof vi.fn>;
  installationFindFirst: ReturnType<typeof vi.fn>;
  repoFindMany: ReturnType<typeof vi.fn>;
  publicRepoFindMany: ReturnType<typeof vi.fn>;
  authorityQueryRaw: ReturnType<typeof vi.fn>;
  authorityExecuteRaw: ReturnType<typeof vi.fn>;
  branchFindFirst: ReturnType<typeof vi.fn>;
  branchFindMany: ReturnType<typeof vi.fn>;
  branchDetailUpdateMany: ReturnType<typeof vi.fn>;
  artifactCreate: ReturnType<typeof vi.fn>;
  sessionDetailUpdate: ReturnType<typeof vi.fn>;
  commitDetailFindMany: ReturnType<typeof vi.fn>;
  commitDetailCreate: ReturnType<typeof vi.fn>;
  commitDetailCreateMany: ReturnType<typeof vi.fn>;
  commitDetailUpdate: ReturnType<typeof vi.fn>;
};

export function installBranchIngestDb(overrides: {
  existingLink?: unknown;
  repos?: TestRepositoryAuthority[];
  pullRequestRepositories?: TestRepositoryAuthority[];
  observedRepositories?: TestRepositoryAuthority[];
  publicRepositories?: Array<{
    id: string;
    githubRepoId: string;
    fullName: string;
    defaultBranchName?: string;
  }>;
  branches?: Array<{
    artifactId: string;
    repositoryId: string;
    branchName: string;
    repositoryFullName?: string;
  }>;
  installation?: { id: string } | null;
  artifactProjects?: Array<{ id: string; projectId: string }>;
  storedSessionUpdatedAt?: Date;
}): BranchIngestMocks {
  const artifactLinkUpsert = vi.fn().mockResolvedValue({});
  const artifactLinkFindFirst = vi
    .fn()
    .mockResolvedValue(overrides.existingLink ?? null);
  const installationFindFirst = vi
    .fn()
    .mockResolvedValue(
      overrides.installation === undefined
        ? { id: "install-1" }
        : overrides.installation
    );
  const repos = (
    overrides.repos ?? [{ id: "repo-1", fullName: "acme/web" }]
  ).map((repo) => repositoryWithAvailableDefault(repo));
  const repoFindMany = vi.fn().mockResolvedValue(repos);
  const publicRepositories = (overrides.publicRepositories ?? []).map((repo) =>
    repositoryWithAvailableDefault(repo)
  );
  const publicRepoFindMany = vi.fn().mockResolvedValue(publicRepositories);
  const pullRequestRepositories = (overrides.pullRequestRepositories ?? []).map(
    (repository) => repositoryWithAvailableDefault(repository)
  );
  const observedRepositories = (overrides.observedRepositories ?? []).map(
    (repository) => repositoryWithAvailableDefault(repository)
  );
  const authorityQueryRaw = vi
    .fn()
    .mockImplementation((query: { sql?: string }) => {
      if (query.sql?.includes("github_installation_repositories")) {
        return Promise.resolve(
          overrides.installation === null
            ? []
            : repos.filter(
                (repository) => repository.installationStatus !== "INACTIVE"
              )
        );
      }
      if (query.sql?.includes("public_repositories")) {
        return Promise.resolve(publicRepositories);
      }
      if (query.sql?.includes("pull_request_detail")) {
        return Promise.resolve(pullRequestRepositories);
      }
      if (query.sql?.includes("github_observed_repository")) {
        return Promise.resolve(observedRepositories);
      }
      return Promise.resolve([]);
    });
  const {
    linkRow,
    pushRow,
    executeRaw: authorityExecuteRaw,
  } = branchBatchObserver();
  const artifactCreateMany = vi.fn().mockResolvedValue({ count: 1 });
  const branchCreateMany = vi.fn().mockResolvedValue({ count: 1 });
  const repoFullNameById = new Map(repos.map((r) => [r.id, r.fullName]));
  const storedRepoFullName = (b: {
    repositoryId: string;
    repositoryFullName?: string;
  }): string =>
    b.repositoryFullName ??
    repoFullNameById.get(b.repositoryId) ??
    repos[0]?.fullName ??
    "";
  const branches = overrides.branches ?? [];
  const branchFindFirst = vi
    .fn()
    .mockImplementation((args: { where?: { branchName?: string } }) => {
      const branchName = args?.where?.branchName;
      const match = branches.find((b) => b.branchName === branchName);
      return Promise.resolve(match ? { artifactId: match.artifactId } : null);
    });
  const branchFindMany = vi.fn().mockImplementation(
    (args: {
      where?: {
        organizationId?: string;
        OR?: Array<{ repositoryFullName: string; branchName: string }>;
      };
    }) => {
      const where = args?.where ?? {};
      if (where.organizationId === undefined) {
        throw new Error("batched branch read must be org-scoped");
      }
      const pairs = where.OR ?? [];
      const rows: Array<{
        artifactId: string;
        repositoryFullName: string;
        branchName: string;
      }> = [];
      for (const pair of pairs) {
        if (
          typeof pair.repositoryFullName !== "string" ||
          typeof pair.branchName !== "string"
        ) {
          throw new Error(
            "each batched branch pair must scope both repositoryFullName and branchName"
          );
        }
        const match = branches.find(
          (b) =>
            storedRepoFullName(b) === pair.repositoryFullName &&
            b.branchName === pair.branchName
        );
        if (match) {
          rows.push({
            artifactId: match.artifactId,
            repositoryFullName: storedRepoFullName(match),
            branchName: match.branchName,
          });
        }
      }
      return Promise.resolve(rows);
    }
  );
  const artifactCreate = vi.fn().mockResolvedValue({ id: "created-branch-1" });
  const branchDetailUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const sessionDetailUpdate = vi.fn().mockResolvedValue({});

  const commitRows: Record<string, unknown>[] = [];
  let commitSeq = 0;
  const commitDetailFindMany = vi.fn().mockImplementation(
    (args: {
      where?: {
        organizationId?: string;
        repositoryFullName?: string;
        sha?: { startsWith?: string };
        OR?: { sha: { startsWith: string } }[];
      };
    }) => {
      const where = args?.where ?? {};
      const prefixes =
        where.OR?.map((clause) => clause.sha.startsWith) ??
        (where.sha?.startsWith === undefined
          ? undefined
          : [where.sha.startsWith]);
      return Promise.resolve(
        commitRows.filter(
          (r) =>
            r.organizationId === where.organizationId &&
            r.repositoryFullName === where.repositoryFullName &&
            (prefixes === undefined ||
              prefixes.some((prefix) => String(r.sha).startsWith(prefix)))
        )
      );
    }
  );
  const commitDetailCreate = vi
    .fn()
    .mockImplementation((args: { data: Record<string, unknown> }) => {
      const row = { ...args.data, id: `commit-${++commitSeq}` };
      commitRows.push(row);
      return Promise.resolve(row);
    });
  const commitDetailCreateMany = vi
    .fn()
    .mockImplementation(
      (args: { data: Record<string, unknown>[]; skipDuplicates?: boolean }) => {
        for (const data of args.data) {
          const duplicate = commitRows.some(
            (r) =>
              r.organizationId === data.organizationId &&
              r.repositoryFullName === data.repositoryFullName &&
              r.sha === data.sha
          );
          if (args.skipDuplicates && duplicate) {
            continue;
          }
          commitRows.push({ ...data, id: `commit-${++commitSeq}` });
        }
        return Promise.resolve({ count: args.data.length });
      }
    );
  const commitDetailUpdate = vi
    .fn()
    .mockImplementation(
      (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = commitRows.find((r) => r.id === args.where.id);
        if (row) {
          Object.assign(row, args.data);
        }
        return Promise.resolve(row);
      }
    );

  installDb({
    $queryRaw: routeExistingBranchRows(branchFindMany, authorityQueryRaw),
    $executeRaw: authorityExecuteRaw,
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
      update: vi.fn().mockResolvedValue({ id: "target-1" }),
    },
    slugCounter: buildSlugCounterMock(),
    sessionDetail: buildDefaultAgentSessionMocks({
      findUnique: vi.fn().mockResolvedValue(
        withPersistedSessionArtifactId({
          metadata: null,
          sessionStartedAt: SESSION_STARTED_AT,
          sessionUpdatedAt:
            overrides.storedSessionUpdatedAt ?? SESSION_STARTED_AT,
          sessionEndedAt: null,
        })
      ),
      update: sessionDetailUpdate,
    }),
    artifact: {
      create: artifactCreate,
      createMany: artifactCreateMany,
      findMany: vi.fn().mockResolvedValue(overrides.artifactProjects ?? []),
    },
    artifactLink: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findFirst: artifactLinkFindFirst,
      findMany: vi.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          overrides.existingLink
            ? (where.targetId?.in ?? []).map((targetId: string) => ({
                targetId,
                ...(overrides.existingLink as object),
              }))
            : []
        )
      ),
      upsert: artifactLinkUpsert,
    },
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionOperationEvidence: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    gitHubInstallation: { findFirst: installationFindFirst },
    gitHubInstallationRepository: { findMany: repoFindMany },
    publicRepository: {
      findMany: publicRepoFindMany,
    },
    branchDetail: {
      createMany: branchCreateMany,
      findFirst: branchFindFirst,
      findMany: branchFindMany,
      updateMany: branchDetailUpdateMany,
    },
    commitDetail: {
      findMany: commitDetailFindMany,
      create: commitDetailCreate,
      createMany: commitDetailCreateMany,
      update: commitDetailUpdate,
    },
  });

  return {
    linkRow,
    pushRow,
    artifactCreateMany,
    branchCreateMany,
    artifactLinkUpsert,
    artifactLinkFindFirst,
    installationFindFirst,
    repoFindMany,
    publicRepoFindMany,
    authorityQueryRaw,
    authorityExecuteRaw,
    branchFindFirst,
    branchFindMany,
    branchDetailUpdateMany,
    artifactCreate,
    sessionDetailUpdate,
    commitDetailFindMany,
    commitDetailCreate,
    commitDetailCreateMany,
    commitDetailUpdate,
  };
}

export function syncBranchRefs(
  artifactRefs: SyncedArtifactRef[],
  attribution?: SyncedAgentSession["attribution"]
) {
  return agentSessionsService.upsertSessions(
    {
      organizationId: "org-1",
      userId: "user-1",
      computeTargetId: "target-1",
    },
    {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "branch-batch",
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: 1,
      sessions: [
        buildSyncedSession({
          artifactRefs,
          ...(attribution ? { attribution } : {}),
        }),
      ],
    }
  );
}

export type TestRepositoryAuthority = {
  id: string;
  fullName: string;
  githubRepoId?: string;
  defaultBranchName?: string | null;
  installationStatus?: "ACTIVE" | "INACTIVE";
  [key: string]: unknown;
};

export function repositoryWithAvailableDefault<
  T extends TestRepositoryAuthority,
>(repository: T) {
  return {
    defaultBranchName: "main",
    defaultBranchAvailability: RepositoryDefaultAvailability.Available,
    defaultBranchCompleteness: RepositoryDefaultCompleteness.Complete,
    defaultBranchReason: null,
    defaultBranchSource: RepositoryDefaultSource.RepositoryRest,
    defaultBranchMechanism: GitHubFetchMechanism.Rest,
    defaultBranchTrigger: GitHubFetchTrigger.Backfill,
    defaultBranchCredentialType: GitHubFetchCredentialType.GitHubApp,
    defaultBranchCredentialOwnerId: null,
    defaultBranchObservationKey: "test-observation",
    defaultBranchObservedAt: new Date("2026-08-11T00:00:00.000Z"),
    defaultBranchEventAt: null,
    ...repository,
    githubRepoId: repository.githubRepoId ?? repository.id,
  };
}
