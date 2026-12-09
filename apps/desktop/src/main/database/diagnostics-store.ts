import type {
  BackfillStats,
  DiagnosticsData,
  DiagnosticsRepoRow,
  DiagnosticsRequest,
  LinkStatsRow,
  LinkTotals,
} from "../../shared/diagnostics-contract.js";
import {
  activityCoverageRawRead,
  readActivityCoverageOrUnknown,
} from "./activity-coverage-read.js";
import {
  listOpencodeWithheldScans,
  listOpencodeWithheldSubagents,
} from "./opencode-withheld-store.js";
import type { DesktopPrisma } from "./prisma-client.js";

function sanitizeRemoteUrl(remoteUrl: string | null): string | null {
  if (!remoteUrl) {
    return remoteUrl;
  }
  try {
    const parsed = new URL(remoteUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return remoteUrl;
  }
}

export async function getDiagnosticsData(
  prisma: DesktopPrisma,
  request: DiagnosticsRequest = {},
  log: (message: string) => void = () => {}
): Promise<DiagnosticsData> {
  const [
    repos,
    backfill,
    linkStats,
    linkTotals,
    opencodeWithheld,
    opencodeWithheldScans,
    activityCoverage,
  ] = await Promise.all([
    queryRepos(prisma),
    queryBackfillStats(prisma),
    queryLinkStats(prisma),
    queryLinkTotals(prisma),
    listOpencodeWithheldSubagents(prisma),
    listOpencodeWithheldScans(prisma),
    request.includeActivityCoverage === true
      ? readActivityCoverageOrUnknown(activityCoverageRawRead(prisma), log)
      : undefined,
  ]);

  return {
    repos,
    backfill,
    linkStats,
    linkTotals,
    opencodeWithheld,
    opencodeWithheldScans,
    ...(activityCoverage ? { activityCoverage } : {}),
  };
}

async function queryRepos(
  prisma: DesktopPrisma
): Promise<DiagnosticsRepoRow[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        id: string;
        git_dir: string;
        remote_url: string | null;
        repo_full_name: string | null;
        default_branch: string | null;
        last_seen_at: string;
        worktree_count: number;
      }[]
    >(
      `SELECT r.id, r.git_dir, r.remote_url, r.repo_full_name,
              r.default_branch, r.last_seen_at,
              COUNT(rw.id) AS worktree_count
       FROM repos r
       LEFT JOIN repo_worktrees rw ON rw.repo_id = r.id
       GROUP BY r.id
       ORDER BY r.last_seen_at DESC`
    )
  );
  return rows.map((row) => ({
    id: row.id,
    gitDir: row.git_dir,
    remoteUrl: sanitizeRemoteUrl(row.remote_url),
    repoFullName: row.repo_full_name,
    defaultBranch: row.default_branch,
    lastSeenAt: row.last_seen_at,
    worktreeCount: Number(row.worktree_count),
  }));
}

async function queryBackfillStats(
  prisma: DesktopPrisma
): Promise<BackfillStats> {
  const [artifactLinksRows] = await Promise.all([
    prisma.read((reader) =>
      reader.$queryRawUnsafe<
        { total_scanned: number; last_scanned_at: string | null }[]
      >(
        `SELECT COUNT(*) AS total_scanned,
                MAX(scanned_at) AS last_scanned_at
         FROM artifact_link_backfill_seen`
      )
    ),
  ]);

  const alRow = artifactLinksRows[0];

  return {
    artifactLinks: {
      totalScanned: Number(alRow?.total_scanned ?? 0),
      lastScannedAt: alRow?.last_scanned_at ?? null,
    },
  };
}

async function queryLinkStats(prisma: DesktopPrisma): Promise<LinkStatsRow[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        relation: string;
        method: string;
        count: number;
      }[]
    >(
      `SELECT relation, method, COUNT(*) AS count
       FROM session_artifact_links
       GROUP BY relation, method
       ORDER BY count DESC`
    )
  );
  return rows.map((row) => ({
    relation: row.relation,
    method: row.method,
    count: Number(row.count),
  }));
}

async function queryLinkTotals(prisma: DesktopPrisma): Promise<LinkTotals> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        total_links: number;
        linked_sessions: number;
        linked_artifacts: number;
      }[]
    >(
      `SELECT COUNT(*) AS total_links,
              COUNT(DISTINCT session_id) AS linked_sessions,
              COUNT(DISTINCT artifact_id) AS linked_artifacts
       FROM session_artifact_links`
    )
  );
  const row = rows[0];
  return {
    totalLinks: Number(row?.total_links ?? 0),
    linkedSessions: Number(row?.linked_sessions ?? 0),
    linkedArtifacts: Number(row?.linked_artifacts ?? 0),
  };
}
