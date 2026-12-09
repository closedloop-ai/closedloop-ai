import {
  type LogicalSessionExtraUsage,
  type LogicalSessionExtraUsageRow,
  logicalSessionExtraUsageSql,
  toLogicalSessionExtraUsage,
} from "@/app/agent-sessions/service/logical-session-usage";
import {
  type LinkedSession,
  readLinkedSessionSources,
  SESSION_USAGE_BRANCH_ID_CHUNK_SIZE,
  type SessionUsageLink,
} from "./session-usage-link-read";
import type {
  ResolvedSessionSpend,
  SessionUsageClient,
  SessionUsageDateWindow,
} from "./session-usage-window";

export async function foldLinksToLogicalSessions(
  db: SessionUsageClient,
  organizationId: string,
  links: readonly SessionUsageLink[]
): Promise<SessionUsageLink[]> {
  const canonicalIds = links.flatMap((link) =>
    link.source.session?.canonicalCopyId
      ? [link.source.session.canonicalCopyId]
      : []
  );
  if (canonicalIds.length === 0) {
    return [...links];
  }
  const canonicalSources = await readLinkedSessionSources(
    db,
    organizationId,
    canonicalIds
  );
  return links.map((link) => {
    const canonicalId = link.source.session?.canonicalCopyId;
    const canonicalSource = canonicalId
      ? canonicalSources.get(canonicalId)
      : undefined;
    return canonicalId && canonicalSource
      ? { ...link, sourceId: canonicalId, source: canonicalSource }
      : link;
  });
}

export type LogicalSessionExtraSpend = {
  lifetime: Map<string, LogicalSessionExtraUsage>;
  windowed?: Map<string, ResolvedSessionSpend>;
};

export async function readLogicalSessionExtraSpend(
  db: SessionUsageClient,
  organizationId: string,
  sessions: readonly LinkedSession[],
  dateWindow: SessionUsageDateWindow | undefined
): Promise<LogicalSessionExtraSpend> {
  const mergedIds = sessions.flatMap((session) =>
    session.hasCopies ? [session.artifactId] : []
  );
  if (mergedIds.length === 0) {
    return { lifetime: new Map() };
  }
  const lifetimeRows = await readExtraUsageRows(db, organizationId, mergedIds);
  const lifetime = new Map(
    lifetimeRows.map((row) => [
      row.canonicalId,
      toLogicalSessionExtraUsage(row),
    ])
  );
  if (!(dateWindow?.startDate || dateWindow?.endDate)) {
    return { lifetime };
  }
  const windowedRows = await readExtraUsageRows(
    db,
    organizationId,
    mergedIds,
    dateWindow
  );
  return {
    lifetime,
    windowed: new Map(
      windowedRows.map((row) => [row.canonicalId, toExtraSpend(row)])
    ),
  };
}

export function withLogicalSessionLifetimeUsage(
  links: readonly SessionUsageLink[],
  lifetime: ReadonlyMap<string, LogicalSessionExtraUsage>
): SessionUsageLink[] {
  if (lifetime.size === 0) {
    return [...links];
  }
  return links.map((link) => {
    const session = link.source.session;
    const extra = session ? lifetime.get(session.artifactId) : undefined;
    if (!(session && extra)) {
      return link;
    }
    return {
      ...link,
      source: {
        ...link.source,
        session: {
          ...session,
          inputTokens: BigInt(session.inputTokens) + extra.inputTokens,
          outputTokens: BigInt(session.outputTokens) + extra.outputTokens,
          cacheReadTokens:
            BigInt(session.cacheReadTokens) + extra.cacheReadTokens,
          cacheWriteTokens:
            BigInt(session.cacheWriteTokens) + extra.cacheWriteTokens,
          estimatedCost:
            session.estimatedCost === null
              ? null
              : extra.estimatedCost.plus(session.estimatedCost.toString()),
        },
      },
    };
  });
}

export function withLogicalSessionWindowedSpend(
  windowedSpend: Map<string, ResolvedSessionSpend> | undefined,
  extra: ReadonlyMap<string, ResolvedSessionSpend> | undefined
): Map<string, ResolvedSessionSpend> | undefined {
  if (!(windowedSpend && extra) || extra.size === 0) {
    return windowedSpend;
  }
  const merged = new Map(windowedSpend);
  for (const [sessionId, spend] of extra) {
    const own = merged.get(sessionId);
    merged.set(
      sessionId,
      own
        ? {
            inputTokens: own.inputTokens + spend.inputTokens,
            outputTokens: own.outputTokens + spend.outputTokens,
            cacheReadTokens: own.cacheReadTokens + spend.cacheReadTokens,
            cacheWriteTokens: own.cacheWriteTokens + spend.cacheWriteTokens,
            estimatedCostUsd: own.estimatedCostUsd + spend.estimatedCostUsd,
            hasPricedCost: own.hasPricedCost || spend.hasPricedCost,
          }
        : spend
    );
  }
  return merged;
}

async function readExtraUsageRows(
  db: SessionUsageClient,
  organizationId: string,
  canonicalIds: readonly string[],
  eventWindow?: SessionUsageDateWindow
): Promise<LogicalSessionExtraUsageRow[]> {
  const rows: LogicalSessionExtraUsageRow[] = [];
  for (
    let start = 0;
    start < canonicalIds.length;
    start += SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
  ) {
    rows.push(
      ...(await db.$queryRaw<LogicalSessionExtraUsageRow[]>(
        logicalSessionExtraUsageSql(
          organizationId,
          canonicalIds.slice(start, start + SESSION_USAGE_BRANCH_ID_CHUNK_SIZE),
          eventWindow
        )
      ))
    );
  }
  return rows;
}

function toExtraSpend(row: LogicalSessionExtraUsageRow): ResolvedSessionSpend {
  return {
    inputTokens: Number(row.inputTokens),
    outputTokens: Number(row.outputTokens),
    cacheReadTokens: Number(row.cacheReadTokens),
    cacheWriteTokens: Number(row.cacheWriteTokens),
    estimatedCostUsd: Number(row.estimatedCost.toString()),
    hasPricedCost: row.pricedEventCount > 0,
  };
}
