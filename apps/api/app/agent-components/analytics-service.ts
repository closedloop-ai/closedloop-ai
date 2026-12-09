import "server-only";

import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";
import { withDb } from "@repo/database";
import { toNumber } from "@/lib/prisma-number";
import {
  DEFAULT_TOKEN_TREND_LOOKBACK_DAYS,
  MAX_TOKEN_TREND_USAGE_ROWS,
} from "./analytics-validators";
import {
  decodeDetailRouteKey,
  resolveDetailIdentityScope,
  type UsageContentScope,
  usageContentScopeWhere,
} from "./content-hash-identity";
import { detailUsageNameKeys, foldedIdentityKeys } from "./detail-usage-reads";
import {
  componentKeyRollsUpToGeneralPurpose,
  isRolledUpSubagentIdentity,
  isRolledUpSubagentKey,
  ROLLED_UP_SUBAGENT_KEY,
} from "./subagent-identity";
import {
  encodeTokenTrendCursor,
  type TokenTrendCursor,
  tokenTrendCursorWhere,
} from "./token-trend-cursor";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type TokenTrendQuery = {
  userId?: string;
  since?: string;
  until?: string;
  cursor?: TokenTrendCursor;
};

type UsageRow = Awaited<ReturnType<typeof fetchTokenTrendUsageRows>>[number];

type TokenTrendWindow = { since: Date; until?: Date };

function resolveTokenTrendWindow(query: TokenTrendQuery): TokenTrendWindow {
  const until = query.until ? new Date(query.until) : undefined;
  if (query.since) {
    return { since: new Date(query.since), until };
  }
  const anchorMs = until ? until.getTime() : Date.now();
  return {
    since: new Date(anchorMs - DEFAULT_TOKEN_TREND_LOOKBACK_DAYS * MS_PER_DAY),
    until,
  };
}

function tokenTrendSessionWhere(
  organizationId: string,
  query: TokenTrendQuery,
  window: TokenTrendWindow
) {
  return {
    artifact: {
      organizationId,
      ...(query.userId ? { createdById: query.userId } : {}),
    },
    sessionStartedAt: {
      gte: window.since,
      ...(window.until ? { lte: window.until } : {}),
    },
  };
}

function tokenTrendComponentKeyWhere(
  kind: string,
  key: string,
  keys: string[]
) {
  if (!isRolledUpSubagentIdentity(kind, key)) {
    return {
      componentKeyNormalized: {
        in: foldedIdentityKeys(detailUsageNameKeys(key, keys)),
      },
    };
  }
  return {
    OR: [
      { componentKey: ROLLED_UP_SUBAGENT_KEY },
      {
        componentKey: {
          startsWith: "claude subagent ",
          mode: "insensitive" as const,
        },
      },
    ],
  };
}

type TokenTrendReadScope = {
  kind: string;
  key: string;
  keys: string[];
  organizationId: string;
  query: TokenTrendQuery;
  window: TokenTrendWindow;
  contentScope: UsageContentScope | null;
};

type TokenTrendDb = Parameters<Parameters<typeof withDb>[0]>[0];

function tokenTrendUsageWhere(
  scope: TokenTrendReadScope,
  agentSessionId?: string
) {
  const { kind, key, keys, organizationId, query, window, contentScope } =
    scope;
  const contentWhere = usageContentScopeWhere(contentScope);
  const andClauses = [
    ...(contentWhere ? [contentWhere] : []),
    ...(query.cursor ? [tokenTrendCursorWhere(query.cursor)] : []),
  ];
  return {
    componentKind: kind,
    ...tokenTrendComponentKeyWhere(kind, key, keys),
    ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    ...(agentSessionId ? { agentSessionId } : {}),
    session: tokenTrendSessionWhere(organizationId, query, window),
  };
}

function fetchTokenTrendUsageRows(
  db: TokenTrendDb,
  scope: TokenTrendReadScope
) {
  return db.agentComponentSessionUsage.findMany({
    where: tokenTrendUsageWhere(scope),
    orderBy: [
      { session: { sessionStartedAt: "desc" } },
      { agentSessionId: "asc" },
      { id: "asc" },
    ],
    take: MAX_TOKEN_TREND_USAGE_ROWS + 1,
    select: {
      agentSessionId: true,
      componentKey: true,
      invocationCount: true,
      errorCount: true,
      session: {
        select: {
          artifactId: true,
          sessionStartedAt: true,
          sessionEndedAt: true,
          artifact: { select: { organizationId: true } },
          tokenUsageByModel: {
            select: {
              model: true,
              inputTokens: true,
              outputTokens: true,
              cacheReadTokens: true,
              cacheWriteTokens: true,
              estimatedCost: true,
            },
          },
          usageRollup: { select: { runtimeMs: true } },
        },
      },
    },
  });
}

async function loadTokenTrendUsageRows(
  db: TokenTrendDb,
  scope: TokenTrendReadScope
): Promise<{ rows: UsageRow[]; page: TokenTrendPageMeta }> {
  const probed = await fetchTokenTrendUsageRows(db, scope);
  if (probed.length <= MAX_TOKEN_TREND_USAGE_ROWS) {
    return { rows: probed, page: COMPLETE_PAGE };
  }
  const rows = probed.slice(0, MAX_TOKEN_TREND_USAGE_ROWS);
  const boundary = rows.at(-1);
  const probe = probed.at(MAX_TOKEN_TREND_USAGE_ROWS);
  if (!(boundary && probe)) {
    return { rows, page: COMPLETE_PAGE };
  }
  const kept = rows.filter(
    (row) => row.agentSessionId !== boundary.agentSessionId
  );
  const boundaryRows = await aggregateBoundarySession(db, scope, boundary);
  const cursor: TokenTrendCursor = {
    sessionStartedAtMs: boundary.session.sessionStartedAt.getTime(),
    agentSessionId: boundary.agentSessionId,
  };
  const older =
    probe.agentSessionId !== boundary.agentSessionId ||
    (await hasRowsPastCursor(db, scope, cursor));
  return {
    rows: [...kept, ...boundaryRows],
    page: older
      ? { truncated: true, nextCursor: encodeTokenTrendCursor(cursor) }
      : COMPLETE_PAGE,
  };
}

async function aggregateBoundarySession(
  db: TokenTrendDb,
  scope: TokenTrendReadScope,
  boundary: UsageRow
): Promise<UsageRow[]> {
  const groups = await db.agentComponentSessionUsage.groupBy({
    by: ["componentKey"],
    where: tokenTrendUsageWhere(scope, boundary.agentSessionId),
    _sum: { invocationCount: true, errorCount: true },
  });
  return groups.map((group) => ({
    agentSessionId: boundary.agentSessionId,
    componentKey: group.componentKey,
    invocationCount: group._sum.invocationCount ?? 0,
    errorCount: group._sum.errorCount ?? 0,
    session: boundary.session,
  }));
}

async function hasRowsPastCursor(
  db: TokenTrendDb,
  scope: TokenTrendReadScope,
  cursor: TokenTrendCursor
): Promise<boolean> {
  const row = await db.agentComponentSessionUsage.findFirst({
    where: tokenTrendUsageWhere({
      ...scope,
      query: { ...scope.query, cursor },
    }),
    select: { id: true },
  });
  return row !== null;
}

function dropSupersededSubagentAliasRows(rows: UsageRow[]): UsageRow[] {
  const sessionsWithRollup = new Set<string>();
  for (const row of rows) {
    if (isRolledUpSubagentKey(row.componentKey)) {
      sessionsWithRollup.add(row.session.artifactId);
    }
  }
  if (sessionsWithRollup.size === 0) {
    return rows;
  }
  return rows.filter(
    (row) =>
      isRolledUpSubagentKey(row.componentKey) ||
      !sessionsWithRollup.has(row.session.artifactId)
  );
}

function deriveRuntimeMs(session: UsageRow["session"]): number | null {
  if (session.usageRollup?.runtimeMs != null) {
    return toNumber(session.usageRollup.runtimeMs);
  }
  if (session.sessionEndedAt) {
    return (
      session.sessionEndedAt.getTime() - session.sessionStartedAt.getTime()
    );
  }
  return null;
}

function buildTrendPoints(
  usageRows: UsageRow[],
  organizationId: string,
  slug: string
): TokenTrendResponse {
  const decorated: Array<{ startedMs: number; point: TokenTrendPoint }> = [];
  const modelSet = new Set<string>();

  const usageBySession = new Map<string, UsageRow>();
  for (const usage of usageRows) {
    if (usage.session.artifact?.organizationId !== organizationId) {
      continue;
    }
    const existing = usageBySession.get(usage.session.artifactId);
    if (existing) {
      existing.invocationCount += usage.invocationCount;
      existing.errorCount += usage.errorCount;
    } else {
      usageBySession.set(usage.session.artifactId, {
        ...usage,
        invocationCount: usage.invocationCount,
        errorCount: usage.errorCount,
      });
    }
  }

  for (const usage of usageBySession.values()) {
    const runtimeMs = deriveRuntimeMs(usage.session);
    const startedMs = usage.session.sessionStartedAt.getTime();
    const sessionStartedAt = usage.session.sessionStartedAt.toISOString();
    for (const tokenRow of usage.session.tokenUsageByModel) {
      modelSet.add(tokenRow.model);
      decorated.push({
        startedMs,
        point: {
          sessionId: usage.session.artifactId,
          sessionStartedAt,
          model: tokenRow.model,
          inputTokens: toNumber(tokenRow.inputTokens),
          outputTokens: toNumber(tokenRow.outputTokens),
          cacheReadTokens: toNumber(tokenRow.cacheReadTokens),
          cacheWriteTokens: toNumber(tokenRow.cacheWriteTokens),
          estimatedCostUsd: toNumber(tokenRow.estimatedCost),
          runtimeMs,
          componentInvocations: usage.invocationCount,
          componentErrorCount: usage.errorCount,
        },
      });
    }
  }

  decorated.sort((a, b) => a.startedMs - b.startedMs);
  const points = decorated.map((entry) => entry.point);

  return { slug, points, models: [...modelSet].sort() };
}

function fetchTokenTrend(
  organizationId: string,
  slug: string,
  query: TokenTrendQuery
): Promise<TokenTrendResponse | null> {
  const decoded = decodeDetailRouteKey(slug);
  if (!decoded) {
    return Promise.resolve(null);
  }
  const { kind, fingerprint } = decoded;

  const window = resolveTokenTrendWindow(query);

  return withDb(async (db) => {
    let key = decoded.key ?? "";
    let keys: string[] = key ? [key] : [];
    let contentScope: UsageContentScope | null = null;
    if (fingerprint) {
      const scope = await resolveDetailIdentityScope(
        db,
        organizationId,
        kind,
        fingerprint,
        decoded.key
      );
      if (scope.orphanOnly) {
        return withTrendMetadata({ slug, points: [], models: [] }, window);
      }
      key = scope.key;
      keys = scope.keys;
      contentScope = scope.usageContentScope;
    }

    const { rows: rawRows, page } = await loadTokenTrendUsageRows(db, {
      kind,
      key,
      keys,
      organizationId,
      query,
      window,
      contentScope,
    });
    const usageRows = isRolledUpSubagentIdentity(kind, key)
      ? dropSupersededSubagentAliasRows(
          rawRows.filter((row) =>
            componentKeyRollsUpToGeneralPurpose(row.componentKey)
          )
        )
      : rawRows;
    return withTrendMetadata(
      buildTrendPoints(usageRows, organizationId, slug),
      window,
      page
    );
  });
}

export const analyticsService = {
  fetchTokenTrend,
};

function withTrendMetadata(
  response: TokenTrendResponse,
  window: TokenTrendWindow,
  page: TokenTrendPageMeta = COMPLETE_PAGE
): TokenTrendResponse {
  return {
    ...response,
    appliedWindow: {
      since: window.since.toISOString(),
      ...(window.until ? { until: window.until.toISOString() } : {}),
    },
    ...(page.truncated ? { truncated: true } : {}),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
  };
}

type TokenTrendPageMeta = {
  truncated: boolean;
  nextCursor?: string;
};

const COMPLETE_PAGE: TokenTrendPageMeta = { truncated: false };
