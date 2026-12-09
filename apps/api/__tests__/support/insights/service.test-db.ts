import { GitHubPRState } from "@repo/api/src/types/github";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { expect, vi } from "vitest";
import {
  type ProjectedPrIdentityInput,
  projectedPrIdentity,
} from "@/app/insights/merged-pr-loc";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";
import { isRecord } from "@/lib/type-guards";

export const ORG = "org-1";

export type WhereRecord = unknown[];

export function collectKey(
  value: unknown,
  target: string,
  found: string[]
): void {
  if (!value || typeof value !== "object") {
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (key === target && typeof nested === "string") {
      found.push(nested);
    } else {
      collectKey(nested, target, found);
    }
  }
}

export function findOrgIds(value: unknown, found: string[]): void {
  collectKey(value, "organizationId", found);
}

export function hasOwnedPrArm(where: unknown, kind: "some" | "none"): boolean {
  if (!where || typeof where !== "object") {
    return false;
  }
  const arms = (where as { AND?: unknown }).AND;
  if (!Array.isArray(arms)) {
    return false;
  }
  return arms.some((arm) => {
    const details = (
      arm as {
        artifact?: { is?: { pullRequestDetails?: Record<string, unknown> } };
      }
    )?.artifact?.is?.pullRequestDetails;
    return Boolean(details && kind in details);
  });
}

export function hasEmptyInPredicate(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (
    "in" in value &&
    Array.isArray((value as { in?: unknown }).in) &&
    (value as { in: unknown[] }).in.length === 0
  ) {
    return true;
  }
  return Object.values(value).some((nested) => hasEmptyInPredicate(nested));
}

export type TokenUsageFixture = {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCost?: number;
};

export function sumBy<T>(
  rows: T[],
  pick: (row: T) => number | undefined
): number {
  return rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
}

export type FakeInsightsDb = {
  /** The fake Prisma client. Handed to the mocked `withDb` callback as `never`
   *  — it implements only the surface these tests exercise, not the real
   *  `PrismaClient`. Declared explicitly (not inferred) so this module's public
   *  type does not reference `@vitest/spy`'s internals, which is not portable
   *  across the package boundary (TS2742). */
  db: unknown;
  wheres: WhereRecord;
  rawQueries: unknown[];
  mergedFindArgs: Record<string, unknown>[];
};

export function makeFakeDb(fixtures: {
  mergedPrs?: unknown[];
  priorMergedPrs?: ProjectedPrIdentityInput[];
  closedPrs?: ProjectedPrIdentityInput[];
  pullRequestFacts?: {
    merged?: number;
    closedUnmerged?: number;
    priorMerged?: number;
    medianSize?: number | null;
    sized?: number;
  };
  checkStatusGroups?: unknown[];
  checkStatusGroupsFor?: (where: Record<string, unknown>) => unknown[];
  reviewQueueGroups?: unknown[];
  sessions?: unknown[];
  eventTypeGroups?: { eventType: string; _count: { _all: number } }[];
  toolUsageGroups?: { toolName: string; _count: { _all: number } }[];
  eventVolumeRows?: unknown[];
  sessionRollupRows?: unknown[];
  userBreakdownRows?: unknown[];
  sessionActivityRows?: unknown[];
  activityHeatmapRows?: unknown[];
  failTimeZoneHeatmap?: boolean;
  agentStatusBuckets?: unknown[];
  agentTypeBuckets?: unknown[];
  agentPipelineNodes?: unknown[];
  agentPipelineEdges?: unknown[];
  failTimeZoneActivity?: boolean;
  failTimeZoneToolRuns?: boolean;
  failTimeZoneEvents?: boolean;
  toolRunsByDayRows?: unknown[];
  reviewerLoadRows?: unknown[];
  tokenUsage?: unknown[];
  modelUsageRows?: unknown[];
  spendOutcomeRows?: { outcome: string; cost: number }[];
  counts?: (where: Record<string, unknown>) => number;
  costSum?: number;
  toolUseSum?: number;
  activeInstallation?: unknown | null;
  userGrant?: unknown | null;
  frustrationEnabled?: boolean;
  frustrationTrendRows?: unknown[];
  failFrustrationTrend?: boolean;
  earliest?: Date | null;
  orgMergedPullRequestLinks?: unknown[];
  mergedPrVerificationCensus?: {
    hasSessionLinkedMergedPrs: boolean;
    hasVerifiedMergedPrs: boolean;
  };
  branchListPopulationIds?: string[];
}): FakeInsightsDb {
  const earliest =
    fixtures.earliest === undefined ? new Date(0) : fixtures.earliest;
  const wheres: WhereRecord = [];
  const rawQueries: unknown[] = [];
  const mergedFindArgs: Record<string, unknown>[] = [];
  const record = <T>(args: { where?: unknown } | undefined, value: T): T => {
    if (args?.where) {
      wheres.push(args.where);
    }
    return value;
  };
  const mergedPrs = withAdmissionBranchCounts(fixtures.mergedPrs ?? []);
  const orgMergedPullRequestLinks =
    fixtures.orgMergedPullRequestLinks ??
    defaultOrgMergedPullRequestLinks(mergedPrs);
  const count = (args: { where: Record<string, unknown> }) => {
    wheres.push(args.where);
    return Promise.resolve(fixtures.counts?.(args.where) ?? 0);
  };
  const db = {
    pullRequestDetail: {
      findMany: (a: { where?: unknown }) => {
        mergedFindArgs.push(a as Record<string, unknown>);
        return Promise.resolve(filterRowsById(mergedPrs, a.where));
      },
      count,
      groupBy: (a: { where?: unknown }) =>
        Promise.resolve(record(a, fixtures.reviewQueueGroups ?? [])),
      aggregate: (a: { where?: unknown }) => {
        wheres.push(a.where);
        return Promise.resolve({ _min: { mergedAt: earliest } });
      },
    },
    organization: {
      findUnique: () =>
        Promise.resolve({
          settings: {
            calculateSessionFrustration: fixtures.frustrationEnabled === true,
          },
        }),
    },
    sessionDetail: {
      findMany: (a: { where?: unknown }) =>
        Promise.resolve(record(a, fixtures.sessions ?? [])),
      count,
      aggregate: (a: {
        where?: unknown;
        _sum?: Record<string, boolean>;
        _min?: Record<string, boolean>;
      }) => {
        wheres.push(a.where);
        if (a._min) {
          return Promise.resolve({ _min: { sessionStartedAt: earliest } });
        }
        if (a._sum?.estimatedCost) {
          return Promise.resolve({
            _sum: { estimatedCost: fixtures.costSum ?? 0 },
          });
        }
        return Promise.resolve({
          _sum: { toolUseCount: fixtures.toolUseSum ?? 0 },
        });
      },
    },
    branchDetail: {
      groupBy: (a: { where?: Record<string, unknown> }) =>
        Promise.resolve(
          record(
            a,
            fixtures.checkStatusGroupsFor?.(a.where ?? {}) ??
              fixtures.checkStatusGroups ??
              []
          )
        ),
      count,
    },
    artifactLink: {
      findMany: (a: { where?: unknown }) =>
        Promise.resolve(record(a, orgMergedPullRequestLinks)),
    },
    agentSessionTokenUsage: {
      aggregate: (a: { where?: unknown }) => {
        wheres.push(a.where);
        const rows = (fixtures.tokenUsage ?? []) as TokenUsageFixture[];
        return Promise.resolve({
          _sum: {
            inputTokens: sumBy(rows, (r) => r.inputTokens),
            outputTokens: sumBy(rows, (r) => r.outputTokens),
            cacheReadTokens: sumBy(rows, (r) => r.cacheReadTokens),
            cacheWriteTokens: sumBy(rows, (r) => r.cacheWriteTokens),
          },
        });
      },
    },
    agentSessionEvent: {
      count,
      groupBy: (a: { by?: string[]; where?: unknown }) =>
        Promise.resolve(
          record(
            a,
            a.by?.includes("toolName")
              ? (fixtures.toolUsageGroups ?? [])
              : (fixtures.eventTypeGroups ?? [])
          )
        ),
    },
    $queryRaw: (sql: unknown) => {
      rawQueries.push(sql);
      if (flattenRawSql(sql).text.includes(BRANCH_CANDIDATE_READ_MARKER)) {
        return Promise.resolve(
          (fixtures.branchListPopulationIds ?? []).map(candidateRawRowFor)
        );
      }
      const { text, values } = flattenRawSql(sql);
      if (text.includes("WITH counting AS MATERIALIZED")) {
        const asked = values.flatMap((value) =>
          Array.isArray(value) ? value.map(String) : []
        );
        const distinct = (rows: ProjectedPrIdentityInput[] | undefined) =>
          new Set((rows ?? []).map(projectedPrIdentity)).size;
        const facts = fixtures.pullRequestFacts ?? {};
        const row = (key: string, merged: number, closedUnmerged: number) => ({
          key,
          merged,
          sized: key === "current" ? (facts.sized ?? 0) : 0,
          median_size: key === "current" ? (facts.medianSize ?? null) : null,
          closed_unmerged: closedUnmerged,
          decided_identities: merged + closedUnmerged,
          conflicted: false,
        });
        return Promise.resolve([
          ...(asked.includes("current")
            ? [
                row(
                  "current",
                  facts.merged ?? distinct(mergedPrs.filter(hasPrIdentity)),
                  facts.closedUnmerged ?? distinct(fixtures.closedPrs)
                ),
              ]
            : []),
          ...(asked.includes("prior")
            ? [
                row(
                  "prior",
                  facts.priorMerged ?? distinct(fixtures.priorMergedPrs),
                  0
                ),
              ]
            : []),
        ]);
      }
      if (text.includes('AS "hasVerifiedMergedPrs"')) {
        const census = fixtures.mergedPrVerificationCensus ?? {
          hasSessionLinkedMergedPrs: true,
          hasVerifiedMergedPrs: true,
        };
        return Promise.resolve([census]);
      }
      if (text.includes("FROM pull_request_detail p")) {
        if (text.includes("SELECT p.id")) {
          return Promise.resolve(
            mergedPrs.flatMap((row) =>
              isRecord(row) && typeof row.id === "string"
                ? [{ id: row.id }]
                : []
            )
          );
        }
        if (!text.includes("SELECT DISTINCT") && text.includes("p.merged_at")) {
          return Promise.resolve([
            {
              n:
                fixtures.counts?.({
                  prState: GitHubPRState.Merged,
                  mergedAt: { lte: true },
                }) ?? 0,
            },
          ]);
        }
        const rows = text.includes("p.merged_at")
          ? (fixtures.priorMergedPrs ?? [])
          : (fixtures.closedPrs ?? []);
        return Promise.resolve([
          { n: new Set(rows.map(projectedPrIdentity)).size },
        ]);
      }
      if (text.includes("WITH agent_rows AS MATERIALIZED")) {
        return Promise.resolve([
          ...(fixtures.agentPipelineNodes ?? []).map((row, index) => {
            const node = row as Record<string, unknown>;
            return {
              rowType: "node",
              sortOrder: index + 1,
              subagentType: node.subagent_type,
              total: node.total,
              completed: node.completed,
              errors: node.errors,
              sessions: node.sessions,
              avgDuration: node.avg_duration,
              source: null,
              target: null,
              weight: null,
            };
          }),
          ...(fixtures.agentPipelineEdges ?? []).map((row, index) => {
            const edge = row as Record<string, unknown>;
            return {
              rowType: "edge",
              sortOrder: index + 1,
              subagentType: null,
              total: null,
              completed: null,
              errors: null,
              sessions: null,
              avgDuration: null,
              source: edge.source,
              target: edge.target,
              weight: edge.weight,
            };
          }),
        ]);
      }
      if (text.includes("frustration_raw")) {
        if (fixtures.failFrustrationTrend) {
          return Promise.reject(new Error("frustration query blew up"));
        }
        return Promise.resolve(fixtures.frustrationTrendRows ?? []);
      }
      if (text.includes("metadata -> 'messages'")) {
        if (fixtures.failTimeZoneHeatmap && text.includes("AT TIME ZONE")) {
          return Promise.reject(
            new Error('time zone "Mars/Olympus" not recognized')
          );
        }
        return Promise.resolve(fixtures.activityHeatmapRows ?? []);
      }
      if (text.includes("jsonb_array_elements")) {
        const tag = (field: "status" | "type", groups?: unknown[]) =>
          (groups ?? []).map((row) => ({
            ...(row as Record<string, unknown>),
            field,
          }));
        return Promise.resolve([
          ...tag("status", fixtures.agentStatusBuckets),
          ...tag("type", fixtures.agentTypeBuckets),
        ]);
      }
      if (text.includes("github_pr_reviews")) {
        return Promise.resolve(fixtures.reviewerLoadRows ?? []);
      }
      if (text.includes("EXTRACT(EPOCH")) {
        return Promise.resolve(fixtures.sessionRollupRows ?? []);
      }
      if (text.includes("u.email")) {
        return Promise.resolve(fixtures.userBreakdownRows ?? []);
      }
      if (text.includes("GROUPING SETS ((model), (outcome))")) {
        const usage = (fixtures.tokenUsage ?? []) as TokenUsageFixture[];
        const spend = new Map<string, number>();
        for (const row of usage) {
          spend.set(
            row.model,
            (spend.get(row.model) ?? 0) + (row.estimatedCost ?? 0)
          );
        }
        return Promise.resolve([
          ...[...spend.entries()].map(([model, cost]) => ({
            field: "model",
            model,
            outcome: null,
            cost,
          })),
          ...(fixtures.spendOutcomeRows ?? []).map((row) => ({
            field: "outcome",
            model: null,
            ...row,
          })),
        ]);
      }
      if (text.includes("agent_session_token_usage")) {
        return Promise.resolve(fixtures.modelUsageRows ?? []);
      }
      if (text.includes("agent_session_events")) {
        if (text.includes('AS "toolName"')) {
          return Promise.resolve(
            (fixtures.toolUsageGroups ?? []).map((row) => ({
              toolName: row.toolName,
              n: row._count._all,
            }))
          );
        }
        if (text.includes('AS "eventType"')) {
          return Promise.resolve(
            (fixtures.eventTypeGroups ?? []).map((row) => ({
              eventType: row.eventType,
              n: row._count._all,
            }))
          );
        }
        if (fixtures.failTimeZoneEvents && text.includes("AT TIME ZONE")) {
          return Promise.reject(
            new Error('time zone "Mars/Olympus" not recognized')
          );
        }
        return Promise.resolve(fixtures.eventVolumeRows ?? []);
      }
      if (text.includes("tool_use_count")) {
        if (fixtures.failTimeZoneToolRuns && text.includes("AT TIME ZONE")) {
          return Promise.reject(
            new Error('time zone "Mars/Olympus" not recognized')
          );
        }
        return Promise.resolve(fixtures.toolRunsByDayRows ?? []);
      }
      if (fixtures.failTimeZoneActivity && text.includes("AT TIME ZONE")) {
        return Promise.reject(
          new Error('time zone "Mars/Olympus" not recognized')
        );
      }
      return Promise.resolve(fixtures.sessionActivityRows ?? []);
    },
    gitHubInstallation: {
      findFirst: (a: { where?: unknown }) =>
        Promise.resolve(record(a, activeInstallationFixture(fixtures))),
    },
    gitHubUserConnection: {
      findUnique: vi.fn().mockResolvedValue(fixtures.userGrant ?? null),
    },
  };
  return { db, wheres, rawQueries, mergedFindArgs };
}

function filterRowsById(rows: unknown[], where: unknown): unknown[] {
  if (!(isRecord(where) && isRecord(where.id))) {
    return rows;
  }
  const ids = where.id.in;
  if (!Array.isArray(ids)) {
    return rows;
  }
  const idSet = new Set(
    ids.filter((id): id is string => typeof id === "string")
  );
  return rows.filter((row) => isRecord(row) && idSet.has(String(row.id)));
}

function withAdmissionBranchCounts(rows: unknown[]): unknown[] {
  const countsByBranchId = new Map<string, number>();
  for (const row of rows) {
    const branchArtifactId = readBranchArtifactId(row);
    if (branchArtifactId) {
      countsByBranchId.set(
        branchArtifactId,
        (countsByBranchId.get(branchArtifactId) ?? 0) + 1
      );
    }
  }
  return rows.map((row, index) => {
    if (!isRecord(row)) {
      return row;
    }
    const branchArtifactId = readBranchArtifactId(row);
    if (!branchArtifactId) {
      return row;
    }
    const branchArtifact = isRecord(row.branchArtifact)
      ? row.branchArtifact
      : {};
    const count = isRecord(branchArtifact._count)
      ? branchArtifact._count.pullRequestDetails
      : undefined;
    return {
      ...row,
      id: typeof row.id === "string" ? row.id : `merged-pr-${index + 1}`,
      lastVerifiedAt:
        "lastVerifiedAt" in row ? row.lastVerifiedAt : new Date(0),
      branchArtifact: {
        ...branchArtifact,
        id:
          typeof branchArtifact.id === "string"
            ? branchArtifact.id
            : branchArtifactId,
        _count: {
          ...(isRecord(branchArtifact._count) ? branchArtifact._count : {}),
          pullRequestDetails:
            typeof count === "number"
              ? count
              : (countsByBranchId.get(branchArtifactId) ?? 1),
        },
      },
    };
  });
}

function defaultOrgMergedPullRequestLinks(rows: unknown[]): unknown[] {
  const links: unknown[] = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const targetId = readBranchArtifactId(row);
    if (!targetId) {
      continue;
    }
    links.push({
      targetId,
      metadata: defaultOrgMergedPullRequestLinkMetadata(row),
    });
  }
  return links;
}

function defaultOrgMergedPullRequestLinkMetadata(row: Record<string, unknown>) {
  const repositoryFullName = readRepositoryFullName(row);
  const prNumber = typeof row.number === "number" ? row.number : null;
  if (repositoryFullName && prNumber != null) {
    return {
      linkKind: SessionArtifactLinkKind.SessionPr,
      prRefs: [{ repositoryFullName, prNumber, relationTypes: [] }],
    };
  }
  return { linkKind: SessionArtifactLinkKind.SessionPr };
}

function readBranchArtifactId(row: unknown): string | null {
  if (!isRecord(row)) {
    return null;
  }
  if (typeof row.branchArtifactId === "string") {
    return row.branchArtifactId;
  }
  return isRecord(row.branchArtifact) &&
    typeof row.branchArtifact.id === "string"
    ? row.branchArtifact.id
    : null;
}

function readRepositoryFullName(row: Record<string, unknown>): string | null {
  if (typeof row.repositoryFullName === "string" && row.repositoryFullName) {
    return row.repositoryFullName;
  }
  if (isRecord(row.repository) && typeof row.repository.fullName === "string") {
    return row.repository.fullName;
  }
  return null;
}

export function flattenRawSql(sql: unknown): {
  text: string;
  values: unknown[];
} {
  if (!sql || typeof sql !== "object") {
    return { text: typeof sql === "string" ? sql : "", values: [] };
  }
  const fragment = sql as { strings?: unknown; values?: unknown };
  if (!(Array.isArray(fragment.strings) && Array.isArray(fragment.values))) {
    return { text: "", values: [] };
  }
  let text = "";
  const values: unknown[] = [];
  fragment.strings.forEach((chunk, index) => {
    text += String(chunk);
    if (index < (fragment.values as unknown[]).length) {
      const interpolated = (fragment.values as unknown[])[index];
      if (
        interpolated &&
        typeof interpolated === "object" &&
        "strings" in interpolated
      ) {
        const nested = flattenRawSql(interpolated);
        text += nested.text;
        values.push(...nested.values);
      } else {
        values.push(interpolated);
      }
    }
  });
  return { text, values };
}

export function findRawSql(
  rawQueries: unknown[],
  needle: string
): { text: string; values: unknown[] } {
  const match = rawQueries
    .map((sql) => flattenRawSql(sql))
    .find((raw) => raw.text.includes(needle));
  if (!match) {
    throw new Error(`no raw query matched ${JSON.stringify(needle)}`);
  }
  return match;
}

export function activeInstallationFixture(fixtures: {
  activeInstallation?: unknown | null;
}) {
  if (fixtures.activeInstallation !== undefined) {
    return fixtures.activeInstallation;
  }
  return { id: "gh-install-1" };
}

export function makeInsightsUserGrant(
  overrides: Partial<{
    revokedAt: Date | null;
    scopes: string[];
  }> = {}
) {
  return {
    revokedAt: overrides.revokedAt ?? null,
    scopes: overrides.scopes ?? [GITHUB_REPO_SCOPE],
  };
}

function hasPrIdentity(row: unknown): row is ProjectedPrIdentityInput {
  return (
    isRecord(row) &&
    typeof row.id === "string" &&
    typeof row.number === "number"
  );
}

export function identityRow(
  id: string,
  number: number,
  overrides: Partial<ProjectedPrIdentityInput> = {}
): ProjectedPrIdentityInput {
  return {
    id,
    number,
    githubId: null,
    repositoryFullName: "acme/closedloop-ai",
    repositoryId: null,
    ...overrides,
  };
}

// biome-ignore-start lint/suspicious/noMisplacedAssertion: shared org-scoping assertion helper invoked from each section test
export function expectAllOrgScoped(wheres: WhereRecord): void {
  expect(wheres.length).toBeGreaterThan(0);
  for (const where of wheres) {
    const found: string[] = [];
    findOrgIds(where, found);
    expect(found).toContain(ORG);
  }
}
// biome-ignore-end lint/suspicious/noMisplacedAssertion: shared org-scoping assertion helper invoked from each section test

export async function databaseMock(): Promise<Record<string, unknown>> {
  const githubTypes = await import("@repo/api/src/types/github");
  return {
    withDb: vi.fn(),
    ChecksStatus: {
      UNKNOWN: "UNKNOWN",
      PENDING: "PENDING",
      PASSING: "PASSING",
      FAILING: "FAILING",
    },
    GitHubPRState: {
      CLOSED: githubTypes.GitHubPRState.Closed,
      MERGED: githubTypes.GitHubPRState.Merged,
      OPEN: githubTypes.GitHubPRState.Open,
    },
    ArtifactType: { BRANCH: "BRANCH", SESSION: "SESSION" },
    GitHubInstallationStatus: {
      ACTIVE: "ACTIVE",
      PENDING_CLAIM: "PENDING_CLAIM",
      SUSPENDED: "SUSPENDED",
      UNINSTALLED: "UNINSTALLED",
    },
    ReviewDecision: {
      APPROVED: "APPROVED",
      CHANGES_REQUESTED: "CHANGES_REQUESTED",
      COMMENTED: "COMMENTED",
      DISMISSED: "DISMISSED",
    },
    Prisma: {
      sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
        strings: Array.from(strings),
        values,
      }),
      join: (items: unknown[], separator = ",") => ({
        strings: items
          .map((_, index) => (index === 0 ? "" : separator))
          .concat(""),
        values: items,
      }),
      raw: (text: string) => ({ strings: [text], values: [] }),
      empty: { strings: [""], values: [] },
    },
  };
}

export type BranchPopulationRow = {
  id: string;
  hasPr: boolean;
  checksStatus: string;
};

function populationRowsIn(
  rows: BranchPopulationRow[],
  where: Record<string, unknown>
): BranchPopulationRow[] {
  const artifactId = where.artifactId;
  const ids =
    isRecord(artifactId) && Array.isArray(artifactId.in) ? artifactId.in : [];
  return rows.filter((row) => ids.includes(row.id));
}

export function checkStatusGroupsFrom(
  rows: BranchPopulationRow[],
  where: Record<string, unknown>
): { checksStatus: string; _count: { _all: number } }[] {
  const tally = new Map<string, number>();
  for (const row of populationRowsIn(rows, where)) {
    tally.set(row.checksStatus, (tally.get(row.checksStatus) ?? 0) + 1);
  }
  return [...tally].map(([checksStatus, n]) => ({
    checksStatus,
    _count: { _all: n },
  }));
}

export function branchPrCountFrom(
  rows: BranchPopulationRow[],
  where: Record<string, unknown>
): number | null {
  const wantsPr = hasOwnedPrArm(where, "some");
  const wantsNoPr = hasOwnedPrArm(where, "none");
  if (!(wantsPr || wantsNoPr)) {
    return null;
  }
  return populationRowsIn(rows, where).filter((row) => row.hasPr === wantsPr)
    .length;
}

function candidateRawRowFor(id: string): Record<string, unknown> {
  return {
    id,
    repositorySortKey: "acme/repo",
    branchSortKey: id,
    lastActivityAt: null,
  };
}

const BRANCH_CANDIDATE_READ_MARKER = 'AS "branchSortKey"';

export function branchCandidateReadValues(rawQueries: unknown[]): unknown[] {
  const candidate = rawQueries.find((sql) =>
    flattenRawSql(sql).text.includes(BRANCH_CANDIDATE_READ_MARKER)
  );
  return flattenRawSql(candidate).values;
}
