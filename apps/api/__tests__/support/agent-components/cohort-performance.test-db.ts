import { GitHubPRState } from "@repo/api/src/types/github";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { vi } from "vitest";
import type { computeCohortPerformance } from "@/app/agent-components/cohort-performance";

export const ORG = "org-1";

export const FOREIGN_ORG = "org-foreign";

export type MergedPr = { repo: string | null; number: number | null };

export type CohortTestPrDetail = {
  number: number | null;
  prState: GitHubPRState;
  mergedAt: Date;
  isCurrent: boolean;
  lastVerifiedAt?: Date;
  repositoryFullName: string | null;
  repository: { fullName: string } | null;
};

export type CohortTestRow = {
  artifactId: string;
  linesAdded: number | null;
  linesRemoved: number | null;
  locSource: string | null;
  repositoryFullName: string | null;
  estimatedCost: number | null;
  inputTokens: bigint;
  outputTokens: bigint;
  sessionStartedAt: Date;
  artifact: {
    sourceLinks: Array<{
      metadata: Record<string, unknown>;
      targetId: string;
      target: {
        branch: {
          repository: { fullName: string } | null;
          currentPullRequestDetail: CohortTestPrDetail;
        };
        pullRequestDetails: CohortTestPrDetail[];
      };
    }>;
  };
};

export type FakeSessionQuery = {
  where: {
    artifactId?: { in?: string[]; notIn?: string[] };
    artifact?: { organizationId?: string };
    sessionStartedAt?: { gte?: Date; lte?: Date };
  };
  orderBy?: unknown;
  take?: number;
};

export type FakeBaselineSum = {
  linesAdded: number | null;
  linesRemoved: number | null;
  estimatedCost: number | null;
  inputTokens: bigint | null;
  outputTokens: bigint | null;
};

export type FakeBaselineCostCoverage = {
  rowCount: number;
  pricedRows: number;
  minimumEstimatedCost?: number | null;
};

export type FakeAggregateQuery = {
  where?: { OR?: unknown };
  _sum?: Record<string, boolean>;
  _count?: Record<string, boolean>;
  _min?: Record<string, boolean>;
};

export type FakeDbOptions = {
  cohortRows: CohortTestRow[];
  baselineRows?: CohortTestRow[];
  baselineSum?: FakeBaselineSum;
  baselineCostCoverage?: FakeBaselineCostCoverage;
  racingUnpricedCount?: number;
  fallbackGroups?: { loc: number | null }[];
  unkeyableFallbackSum?: { loc: number | null };
  organizationId?: string;
  foreignBaselineRows?: CohortTestRow[];
  sessionQueries?: FakeSessionQuery[];
  cohortChunkReads?: string[][];
  rejectCohortChunkAfter?: number;
  countQueries?: FakeCountQuery[];
  aggregateQueries?: FakeAggregateQuery[];
};

export type FakeCountQuery = {
  where: {
    artifact?: { organizationId?: string };
    artifactId?: { notIn?: string[] };
    sessionStartedAt?: { gte?: Date; lte?: Date };
    OR?: readonly unknown[];
  };
};

export function row(opts: {
  id: string;
  loc?: number | null;
  locRemoved?: number | null;
  locSource?: string | null;
  repositoryFullName?: string | null;
  cost?: number | null;
  tokens?: number;
  startedAt?: number;
  mergedPrs?: MergedPr[];
}): CohortTestRow {
  const tokens = opts.tokens ?? 0;
  return {
    artifactId: opts.id,
    linesAdded: opts.loc === null ? null : (opts.loc ?? 0),
    linesRemoved: fixtureLinesRemoved(opts.loc, opts.locRemoved),
    locSource: opts.locSource ?? null,
    repositoryFullName: opts.repositoryFullName ?? null,
    estimatedCost: opts.cost === undefined ? 0 : opts.cost,
    inputTokens: BigInt(Math.floor(tokens / 2)),
    outputTokens: BigInt(tokens - Math.floor(tokens / 2)),
    sessionStartedAt: new Date(opts.startedAt ?? 1000),
    artifact: {
      sourceLinks: (opts.mergedPrs ?? []).map((pr, i) => ({
        metadata:
          pr.repo && pr.number != null
            ? {
                linkKind: SessionArtifactLinkKind.SessionPr,
                repositoryFullName: pr.repo,
                prNumber: pr.number,
                relationTypes: [SessionPrRelationType.Created],
              }
            : { linkKind: SessionArtifactLinkKind.SessionPr },
        targetId: `${opts.id}-branch-${i}`,
        target: {
          branch: {
            repository: pr.repo ? { fullName: pr.repo } : null,
            currentPullRequestDetail: {
              number: pr.number,
              prState: GitHubPRState.Merged,
              mergedAt: new Date(2000),
              isCurrent: true,
              lastVerifiedAt: new Date(2100),
              repositoryFullName: pr.repo,
              repository: pr.repo ? { fullName: pr.repo } : null,
            },
          },
          pullRequestDetails: [],
        },
      })),
    },
  };
}

export function cohortPrLink(
  metadata: Record<string, unknown>,
  options: { isCurrent?: boolean; lastVerifiedAt?: Date } = {}
): CohortTestRow["artifact"]["sourceLinks"][number] {
  const detail: CohortTestPrDetail = {
    number: 7,
    prState: GitHubPRState.Merged,
    mergedAt: new Date(2000),
    isCurrent: options.isCurrent ?? true,
    lastVerifiedAt:
      "lastVerifiedAt" in options ? options.lastVerifiedAt : new Date(2100),
    repositoryFullName: "acme/repo",
    repository: { fullName: "acme/repo" },
  };
  return {
    metadata,
    targetId: "branch-reused",
    target: {
      branch: {
        repository: { fullName: "acme/repo" },
        currentPullRequestDetail: detail,
      },
      pullRequestDetails: [detail],
    },
  };
}

export function makeFakeDb(opts: FakeDbOptions) {
  const ownerOrg = opts.organizationId ?? ORG;
  let cohortChunkCount = 0;
  return {
    sessionDetail: {
      findMany: vi.fn((args: FakeSessionQuery) => {
        opts.sessionQueries?.push(args);
        const orgFilter = args.where.artifact?.organizationId;
        if (args.where.artifactId?.notIn) {
          return Promise.resolve(
            rowsVisibleToOrgFilter(orgFilter, [
              { organizationId: ownerOrg, rows: opts.baselineRows ?? [] },
              {
                organizationId: FOREIGN_ORG,
                rows: opts.foreignBaselineRows ?? [],
              },
            ])
          );
        }
        const chunkReads = opts.cohortChunkReads;
        if (chunkReads) {
          chunkReads.push(args.where.artifactId?.in ?? []);
        }
        if (opts.rejectCohortChunkAfter !== undefined) {
          cohortChunkCount += 1;
          if (cohortChunkCount > opts.rejectCohortChunkAfter) {
            return Promise.reject(new Error("cohort chunk read failed"));
          }
        }
        return Promise.resolve(
          rowsVisibleToOrgFilter(orgFilter, [
            { organizationId: ownerOrg, rows: opts.cohortRows },
          ]).filter((seeded) =>
            args.where.artifactId?.in?.includes(seeded.artifactId)
          )
        );
      }),
      aggregate: vi.fn((args: FakeAggregateQuery) => {
        opts.aggregateQueries?.push(args);
        const sum = opts.baselineSum ?? {
          linesAdded: null,
          linesRemoved: null,
          estimatedCost: null,
          inputTokens: null,
          outputTokens: null,
        };
        const where = args.where ?? {};
        if (where.OR) {
          return Promise.resolve({
            _sum: {
              linesAdded: sum.linesAdded,
              linesRemoved: sum.linesRemoved,
            },
          });
        }
        const coverage = opts.baselineCostCoverage ?? {
          rowCount: 0,
          pricedRows: 0,
        };
        return Promise.resolve({
          _sum: {
            estimatedCost: sum.estimatedCost,
            inputTokens: sum.inputTokens,
            outputTokens: sum.outputTokens,
          },
          _count: {
            _all: coverage.rowCount,
            estimatedCost: coverage.pricedRows,
          },
          _min: { estimatedCost: coverage.minimumEstimatedCost ?? null },
        });
      }),
      count: vi.fn((args: FakeCountQuery) => {
        opts.countQueries?.push(args);
        return Promise.resolve(opts.racingUnpricedCount ?? 0);
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([
      {
        unkeyableLoc: (opts.unkeyableFallbackSum ?? { loc: 0n }).loc,
        keyedLocs: (opts.fallbackGroups ?? []).map((group) => group.loc),
      },
    ]),
  } as unknown as Parameters<typeof computeCohortPerformance>[0];
}

function rowsVisibleToOrgFilter(
  orgFilter: string | undefined,
  groups: readonly { organizationId: string; rows: CohortTestRow[] }[]
): CohortTestRow[] {
  return groups.flatMap((group) =>
    orgFilter === undefined || orgFilter === group.organizationId
      ? group.rows
      : []
  );
}

function fixtureLinesRemoved(
  loc: number | null | undefined,
  locRemoved: number | null | undefined
): number | null {
  if (locRemoved !== undefined) {
    return locRemoved;
  }
  return loc === null ? null : 0;
}
