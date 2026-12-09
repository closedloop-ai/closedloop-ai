import { GitHubCredentialKind } from "@repo/api/src/types/github";
import { vi } from "vitest";

export const NOW = new Date("2026-08-03T12:00:00.000Z");
export const WATERMARK = new Date("2026-08-01T00:00:00.000Z");

export const INPUT = {
  organizationId: "org-1",
  repositoryFullName: "acme/widgets",
  watermark: WATERMARK,
  cursor: null,
  consecutiveFailureCount: 0,
};

export type SyncStateUpdate = {
  where: unknown;
  data: Record<string, unknown>;
};

export type ReconcileDbState = {
  syncStateUpdates: SyncStateUpdate[];
  selfHealRows: Array<{ number: number }>;
  selfHealWhere: Record<string, unknown> | null;
  debounceCalls: Record<string, unknown>[];
  detailRowNumbers: number[] | null;
  coverageGapRows: Array<{
    id: string;
    branchArtifactId: string;
    number: number;
  }>;
  coverageGapQueries: string[];
  unverifiedRows: Array<{ number: number }>;
  unverifiedArgs: Record<string, unknown> | null;
};

export const dbState: ReconcileDbState = {
  syncStateUpdates: [],
  selfHealRows: [],
  selfHealWhere: null,
  debounceCalls: [],
  detailRowNumbers: null,
  coverageGapRows: [],
  coverageGapQueries: [],
  unverifiedRows: [],
  unverifiedArgs: null,
};

export function resetReconcileDbState(): void {
  dbState.syncStateUpdates = [];
  dbState.selfHealRows = [];
  dbState.selfHealWhere = null;
  dbState.debounceCalls = [];
  dbState.detailRowNumbers = null;
  dbState.coverageGapRows = [];
  dbState.coverageGapQueries = [];
  dbState.unverifiedRows = [];
  dbState.unverifiedArgs = null;
}

export function makeDb(state: ReconcileDbState = dbState) {
  return {
    pullRequestDetail: {
      findMany: vi.fn((args: { where: Record<string, unknown> }) => {
        if (JSON.stringify(args.where).includes('"githubUpdatedAt"')) {
          state.unverifiedArgs = args;
          return Promise.resolve(state.unverifiedRows);
        }
        const numberFilter = args.where.number as { in?: number[] } | undefined;
        if (numberFilter?.in) {
          const tracked = state.detailRowNumbers;
          return Promise.resolve(
            numberFilter.in
              .filter((number) => tracked === null || tracked.includes(number))
              .map((number) => ({
                id: `detail-${number}`,
                number,
                branchArtifact: { branch: { branchName: `feature-${number}` } },
              }))
          );
        }
        state.selfHealWhere = args.where;
        return Promise.resolve(state.selfHealRows);
      }),
      updateMany: vi.fn((args: { where: Record<string, unknown> }) => {
        state.debounceCalls.push(args.where);
        return Promise.resolve({ count: state.selfHealRows.length });
      }),
    },
    $queryRaw: vi.fn((query: { sql?: string; strings?: string[] }) => {
      state.coverageGapQueries.push(
        query.sql ?? query.strings?.join("?") ?? ""
      );
      return Promise.resolve(state.coverageGapRows);
    }),
    gitHubRepoSyncState: {
      updateMany: vi.fn((args: SyncStateUpdate) => {
        state.syncStateUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
}

export function makeClient(kind: GitHubCredentialKind) {
  return {
    octokit: {},
    kind,
    actingAs:
      kind === GitHubCredentialKind.Installation
        ? { installationId: "inst-1" }
        : { githubUserId: "gh-1", login: "octocat" },
    credentialOwnerId:
      kind === GitHubCredentialKind.Installation ? null : "user-uuid-1",
    rateLimitTier: null,
    recordRateLimit: vi.fn(() => Promise.resolve()),
    recordRepoAccess: vi.fn(() => Promise.resolve()),
  };
}

export function readModelPr(overrides: {
  number: number;
  updatedAt: string;
  state?: string;
}) {
  return {
    githubId: `pr-${overrides.number}`,
    number: overrides.number,
    title: `PR ${overrides.number}`,
    htmlUrl: `https://github.com/acme/widgets/pull/${overrides.number}`,
    headBranch: `feature-${overrides.number}`,
    baseBranch: "main",
    headSha: `sha-${overrides.number}`,
    state: overrides.state ?? "OPEN",
    isDraft: false,
    additions: 10,
    deletions: 2,
    changedFiles: 1,
    reviewDecision: null,
    checksStatus: null,
    statusCheckRollup: null,
    openedAt: "2026-07-01T00:00:00Z",
    closedAt: null,
    mergedAt: null,
    mergeCommitSha: null,
    updatedAt: overrides.updatedAt,
    author: "octocat",
    source: "provider",
  };
}
