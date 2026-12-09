import type { SessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import {
  type RepositoryScopedSessionIdsOptions,
  SessionListCursorSortKey,
} from "../agent-sync/agent-session-read-model.js";
import { createAttributionYieldCadence } from "../agent-sync/attribution-path-memo.js";
import {
  SESSION_LAST_ACTIVITY_AT_TS_EXPR,
  SESSION_STARTED_AT_TS_EXPR,
} from "../agent-sync/session-date-window.js";
import { REPOSITORY_PAIR_KEY_EXPR } from "./db-constants.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";
import { resolveRepositoryFullNameStoredFirst } from "./repository-facet.js";
import {
  buildListCursorFilterClause,
  lastActivityTieNarrowing,
} from "./session-aggregate-filters.js";

export async function listSqliteRepositoryScopedSessionIds(
  prisma: DesktopPrisma,
  repositories: readonly string[],
  cache: SessionAttributionResolverCache,
  options?: RepositoryScopedSessionIdsOptions
): Promise<string[]> {
  if (repositories.length === 0 || options?.limit === 0) {
    return [];
  }
  const { clause, params } = buildListCursorFilterClause({
    ...(options?.startDate ? { startDate: options.startDate } : {}),
    ...(options?.endDate ? { endDate: options.endDate } : {}),
  });
  const matchedKeys = await resolveMatchedRepositoryPairKeys(
    prisma,
    repositories,
    cache,
    { clause, params }
  );
  if (matchedKeys.length === 0) {
    return [];
  }
  const idParams: unknown[] = [...params, JSON.stringify(matchedKeys)];
  const matchedCondition = `${REPOSITORY_PAIR_KEY_EXPR} IN (SELECT value FROM json_each($${idParams.length}))`;
  const where = clause
    ? `${clause} AND ${matchedCondition}`
    : `WHERE ${matchedCondition}`;
  const limit = options?.limit;
  let limitClause = "";
  if (limit !== undefined && Number.isInteger(limit) && limit >= 0) {
    idParams.push(limit);
    limitClause = `LIMIT $${idParams.length}`;
  }
  const direction = options?.sortDir === "asc" ? "ASC" : "DESC";
  const sortExpression = repositoryScopedSortExpression(options?.sortBy);
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ id: string }[]>(
      `
        SELECT s.id AS id
        FROM sessions s
        ${where}
        ORDER BY ${sortExpression} ${direction}, ${lastActivityTieNarrowing(options?.sortBy, "s.started_at")}s.id DESC
        ${limitClause}
      `,
      ...idParams
    )
  );
  return rows.map((row) => row.id);
}

function repositoryScopedSortExpression(
  sortBy: SessionListCursorSortKey | undefined
): string {
  if (sortBy === SessionListCursorSortKey.Started) {
    return SESSION_STARTED_AT_TS_EXPR;
  }
  if (sortBy === SessionListCursorSortKey.LastActivity) {
    return SESSION_LAST_ACTIVITY_AT_TS_EXPR;
  }
  return "s.updated_at";
}

export async function resolveMatchedRepositoryPairKeys(
  prisma: DesktopPrisma,
  repositories: readonly string[],
  cache: SessionAttributionResolverCache,
  window: { clause: string; params: unknown[] },
  snapshot?: DesktopPrismaReader
): Promise<string[]> {
  const selected = new Set(repositories);
  const readPairs = (reader: DesktopPrismaReader) =>
    reader.$queryRawUnsafe<
      { pair_key: string; cwd: string | null; repo_full_name: string | null }[]
    >(
      `
        SELECT
          ${REPOSITORY_PAIR_KEY_EXPR} AS pair_key,
          s.cwd AS cwd,
          s.repo_full_name AS repo_full_name
        FROM sessions s
        ${window.clause}
        GROUP BY pair_key
      `,
      ...window.params
    );
  const pairs = snapshot
    ? await readPairs(snapshot)
    : await prisma.read(readPairs);
  const matchedKeys: string[] = [];
  const yieldTick = createAttributionYieldCadence();
  for (const pair of pairs) {
    await yieldTick();
    const repositoryFullName = await resolveRepositoryFullNameStoredFirst(
      pair.cwd,
      pair.repo_full_name,
      cache
    );
    if (repositoryFullName === null || !selected.has(repositoryFullName)) {
      continue;
    }
    matchedKeys.push(pair.pair_key);
    if (!pair.repo_full_name?.trim()) {
      matchedKeys.push(pair.pair_key + repositoryFullName.trim());
    }
  }
  return matchedKeys;
}
