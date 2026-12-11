import { createHash } from "node:crypto";
import type {
  PrRecord,
  PrSessionGroup,
  PrStats,
} from "../../shared/agent-db-contract.js";
import { maxIso, toCanonicalIso, validIso } from "../database/db-helpers.js";
import type { Prisma } from "../database/generated/client.js";
import type { DbHostPrisma } from "../database/prisma-client.js";

const PR_KIND = "pull_request";

function pullRequestId(
  harness: string,
  sessionId: string,
  prUrl: string
): string {
  return createHash("sha256")
    .update(`${harness}|${sessionId}|${prUrl}`)
    .digest("hex")
    .slice(0, 16);
}

type PullRequestInput = {
  externalSessionId: string;
  prUrl: string;
  prNumber: number;
  repoFullName: string;
  branchName?: string | null;
  closedAt?: string | null;
  harness: string;
  observedAt?: string | null;
};

export type PullRequestPreservedFields = {
  createdAt: string | null;
  observedAt: string | null;
  closedAt: string | null;
  openedAt: string | null;
};

export async function upsertPullRequest(
  tx: Prisma.TransactionClient,
  pr: PullRequestInput,
  now: string,
  preservedSeeds?: ReadonlyMap<string, PullRequestPreservedFields>
): Promise<{ id: string; created: boolean }> {
  const id = pullRequestId(pr.harness, pr.externalSessionId, pr.prUrl);
  const incomingObservedAt = validIso(pr.observedAt);
  const existingResult = await tx.$queryRawUnsafe<
    { id: string; observed_at: string | null }[]
  >("SELECT id, observed_at FROM pull_requests WHERE id = $1", id);

  if (existingResult.length > 0) {
    const storedObservedAt = existingResult[0]?.observed_at ?? null;
    const advancedObservedAt =
      incomingObservedAt === null
        ? null
        : resolveCanonicalObservedAt(storedObservedAt, incomingObservedAt);
    await tx.$executeRawUnsafe(
      `UPDATE pull_requests
         SET branch_name = $1,
             closed_at   = COALESCE($2, closed_at),
             observed_at = COALESCE($3, observed_at)
       WHERE id = $4`,
      pr.branchName || null,
      pr.closedAt || null,
      advancedObservedAt,
      id
    );
    return { id, created: false };
  }

  const seed = preservedSeeds?.get(id);
  const createdAt = seed?.createdAt ?? now;
  const observedAt =
    resolveCanonicalObservedAt(seed?.observedAt ?? null, incomingObservedAt) ??
    now;

  await tx.$executeRawUnsafe(
    `INSERT INTO pull_requests
       (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
        closed_at, opened_at, harness, observed_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    id,
    pr.externalSessionId || null,
    pr.prUrl,
    pr.prNumber,
    pr.repoFullName,
    pr.branchName || null,
    pr.closedAt || seed?.closedAt || null,
    seed?.openedAt ?? null,
    pr.harness,
    observedAt,
    createdAt
  );
  return { id, created: true };
}

type PrListFilters = {
  sessionId?: string | null;
  repo?: string | null;
  limit?: number;
  offset?: number;
};

function buildPrWhere(opts: {
  sessionId?: string | null;
  repo?: string | null;
}) {
  return {
    kind: PR_KIND,
    ...(opts.repo ? { repoFullName: opts.repo } : {}),
    ...(opts.sessionId
      ? { artifactLinks: { some: { sessionId: opts.sessionId } } }
      : {}),
  };
}

async function findPrArtifacts(
  prisma: DbHostPrisma,
  opts: PrListFilters = {}
): Promise<PrRecord[]> {
  const sessionId = opts.sessionId ?? null;
  const rows = await prisma.client.artifact.findMany({
    where: buildPrWhere(opts),
    select: {
      id: true,
      url: true,
      prNumber: true,
      repoFullName: true,
      branchName: true,
      title: true,
      harness: true,
      observedAt: true,
      createdAt: true,
    },
    orderBy: { observedAt: "desc" },
    ...(opts.limit === undefined ? {} : { take: opts.limit }),
    ...(opts.offset ? { skip: opts.offset } : {}),
  });
  return rows.map((row) => ({
    id: row.id,
    sessionId,
    prUrl: row.url ?? "",
    prNumber: row.prNumber,
    repoFullName: row.repoFullName,
    branchName: row.branchName,
    headSha: null,
    title: row.title,
    harness: row.harness,
    observedAt: row.observedAt,
    createdAt: row.createdAt,
  }));
}

export function listPullRequests(
  prisma: DbHostPrisma,
  opts: PrListFilters = {}
): Promise<PrRecord[]> {
  const { limit = 100, offset = 0 } = opts;
  return findPrArtifacts(prisma, {
    sessionId: opts.sessionId,
    repo: opts.repo,
    limit,
    offset,
  });
}

export function countPullRequests(
  prisma: DbHostPrisma,
  opts: Omit<PrListFilters, "limit" | "offset"> = {}
): Promise<number> {
  return prisma.client.artifact.count({ where: buildPrWhere(opts) });
}

export async function countRepos(prisma: DbHostPrisma): Promise<number> {
  const groups = await prisma.client.artifact.groupBy({
    by: ["repoFullName"],
    where: { kind: PR_KIND, repoFullName: { not: null } },
  });
  return groups.length;
}

export async function getPrStats(prisma: DbHostPrisma): Promise<PrStats> {
  const totalPrs = await prisma.client.artifact.count({
    where: { kind: PR_KIND },
  });
  const repos = await countRepos(prisma);
  const sessionsWithPrs = await countSessionsWithPullRequests(prisma);
  return { totalPrs, repos, sessionsWithPrs };
}

export async function listPrSessions(
  prisma: DbHostPrisma,
  opts: { limit?: number; offset?: number } = {}
): Promise<PrSessionGroup[]> {
  const { limit = 100, offset = 0 } = opts;
  const groups = await prisma.client.$queryRawUnsafe<
    {
      session_id: string | null;
      session_name: string | null;
      session_started_at: string | null;
      session_cwd: string | null;
      pr_count: number;
      last_pr_at: string | null;
      harness: string | null;
    }[]
  >(
    `SELECT
       sal.session_id                        AS session_id,
       s.name                                AS session_name,
       s.started_at                          AS session_started_at,
       s.cwd                                 AS session_cwd,
       COUNT(*)                              AS pr_count,
       MAX(a.observed_at)                    AS last_pr_at,
       MIN(a.harness)                        AS harness
     FROM session_artifact_links sal
     JOIN artifacts a ON a.id = sal.artifact_id AND a.kind = 'pull_request'
     LEFT JOIN sessions s ON s.id = sal.session_id
     GROUP BY sal.session_id, s.name, s.started_at, s.cwd
     ORDER BY last_pr_at DESC
     LIMIT $1 OFFSET $2`,
    limit,
    offset
  );

  const rows: PrSessionGroup[] = [];
  for (const row of groups) {
    const prs = await findPrArtifacts(prisma, { sessionId: row.session_id });
    rows.push({
      sessionId: row.session_id ?? "unknown",
      sessionName: row.session_name,
      cwd: row.session_cwd,
      harness: row.harness,
      startedAt: row.session_started_at,
      prs,
    });
  }
  return rows;
}

export async function countSessionsWithPullRequests(
  prisma: DbHostPrisma
): Promise<number> {
  const groups = await prisma.client.sessionArtifactLink.groupBy({
    by: ["sessionId"],
    where: { artifact: { kind: PR_KIND } },
  });
  return groups.length;
}

export async function sessionIdsWithPullRequests(
  prisma: DbHostPrisma
): Promise<{ session_id: string; c: number }[]> {
  const groups = await prisma.client.sessionArtifactLink.groupBy({
    by: ["sessionId"],
    where: { artifact: { kind: PR_KIND } },
    _count: { _all: true },
  });
  return groups.map((g) => ({ session_id: g.sessionId, c: g._count._all }));
}

function resolveCanonicalObservedAt(
  stored: string | null,
  incoming: string | null
): string | null {
  const winner = maxIso(validIso(stored), incoming);
  return winner === null ? null : toCanonicalIso(winner);
}
