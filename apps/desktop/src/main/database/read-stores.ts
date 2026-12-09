import type {
  AgentHierarchyNode,
  AgentRow,
  EventCountByType,
  EventRow,
  EventWithSession,
  KanbanPages,
  SessionPage,
  SessionPageRequest,
  SessionRow,
  SessionWithAgents,
} from "../../shared/agent-db-contract.js";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import type {
  TokenUsageCounts,
  TokenUsageRow,
} from "../dashboard/agent-dashboard-db-types.js";
import { CodexOtelTokenUsageSource } from "../otel/codex-otel-contract.js";
import {
  DEFAULT_SESSION_PAGE_LIMIT,
  DESKTOP_AGENT_STATUS,
  MAX_SESSION_PAGE_LIMIT,
  TERMINAL_STATUS_SET,
  TERMINAL_STATUSES,
} from "./db-constants.js";
import {
  escapeSqliteLikePattern,
  normalizeTokenUsageCounts,
  tokenCountValue,
} from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";
import { countSqliteSessions } from "./session-count.js";
import {
  detailRowsToList,
  sessionDetailsCtes,
  toTokenUsageRow,
} from "./session-detail-mappers.js";
import { attachEstimatedCosts } from "./session-estimated-costs.js";

const SESSION_ROW_COLUMNS = [
  "id",
  "name",
  "status",
  "cwd",
  "model",
  "started_at",
  "updated_at",
  "ended_at",
  "awaiting_input_since",
  "metadata",
  "harness",
  "billing_mode",
  "user_id",
  "organization_id",
] as const;

const SESSION_DETAIL_SELECT_COLUMNS = SESSION_ROW_COLUMNS.map(
  (column) => `s.${column}`
).join(", ");

const SESSION_ROW_SELECT = {
  id: true,
  name: true,
  status: true,
  cwd: true,
  model: true,
  startedAt: true,
  updatedAt: true,
  endedAt: true,
  awaitingInputSince: true,
  metadata: true,
  harness: true,
  billingMode: true,
  userId: true,
  organizationId: true,
} satisfies Prisma.SessionSelect;

export function createSqliteSessionStore(prisma: DesktopPrisma) {
  let historicalDetailsCache: SessionWithAgents[] | null = null;
  let historicalDetailsGeneration = 0;

  return {
    async getById(id: string): Promise<SessionRow | undefined> {
      const rows = await prisma.read((reader) =>
        reader.session.findMany({
          where: { id },
          select: SESSION_ROW_SELECT,
          take: 1,
        })
      );
      return rows[0];
    },
    count(): Promise<number> {
      return prisma.read((reader) => countSqliteSessions(reader));
    },
    async getAll(): Promise<SessionRow[]> {
      return await prisma.read((reader) =>
        reader.session.findMany({
          select: SESSION_ROW_SELECT,
          orderBy: { startedAt: "desc" },
        })
      );
    },
    async getActive(): Promise<SessionRow[]> {
      return await prisma.read((reader) =>
        reader.session.findMany({
          where: { status: { notIn: Array.from(TERMINAL_STATUS_SET) } },
          select: SESSION_ROW_SELECT,
          orderBy: { startedAt: "desc" },
        })
      );
    },
    async getDetailsById(id: string): Promise<SessionWithAgents | undefined> {
      const rows = await prisma.read((reader) =>
        reader.$queryRawUnsafe<Record<string, unknown>[]>(
          `${sessionDetailsCtes()}
        SELECT
          ${SESSION_DETAIL_SELECT_COLUMNS},
          COALESCE(ac.agent_count, 0) as agent_count,
          COALESCE(ec.event_count, 0) as event_count,
          COALESCE(tt.total_tokens, '0') as total_tokens
        FROM sessions s
        LEFT JOIN agent_counts ac ON ac.session_id = s.id
        LEFT JOIN event_counts ec ON ec.session_id = s.id
        LEFT JOIN token_totals tt ON tt.session_id = s.id
        WHERE s.id = $1
      `,
          id
        )
      );
      const sessions = detailRowsToList(rows);
      await attachEstimatedCosts(prisma, sessions);
      return sessions[0];
    },
    async getActiveWithDetails(): Promise<SessionWithAgents[]> {
      const rows = await prisma.read((reader) =>
        reader.$queryRawUnsafe<
          Record<string, unknown>[]
        >(`${sessionDetailsCtes()}
        SELECT
          ${SESSION_DETAIL_SELECT_COLUMNS},
          COALESCE(ac.agent_count, 0) as agent_count,
          COALESCE(ec.event_count, 0) as event_count,
          COALESCE(tt.total_tokens, '0') as total_tokens
        FROM sessions s
        LEFT JOIN agent_counts ac ON ac.session_id = s.id
        LEFT JOIN event_counts ec ON ec.session_id = s.id
        LEFT JOIN token_totals tt ON tt.session_id = s.id
        WHERE s.status NOT IN ${TERMINAL_STATUSES}
        ORDER BY s.started_at DESC, s.id DESC
      `)
      );
      const sessions = detailRowsToList(rows);
      await attachEstimatedCosts(prisma, sessions);
      return sessions;
    },
    async getHistoricalWithDetails(): Promise<SessionWithAgents[]> {
      if (historicalDetailsCache) {
        return historicalDetailsCache;
      }
      const generation = historicalDetailsGeneration;
      const rows = await prisma.read((reader) =>
        reader.$queryRawUnsafe<
          Record<string, unknown>[]
        >(`${sessionDetailsCtes()}
        SELECT
          ${SESSION_DETAIL_SELECT_COLUMNS},
          COALESCE(ac.agent_count, 0) as agent_count,
          COALESCE(ec.event_count, 0) as event_count,
          COALESCE(tt.total_tokens, '0') as total_tokens
        FROM sessions s
        LEFT JOIN agent_counts ac ON ac.session_id = s.id
        LEFT JOIN event_counts ec ON ec.session_id = s.id
        LEFT JOIN token_totals tt ON tt.session_id = s.id
        WHERE s.status IN ${TERMINAL_STATUSES}
        ORDER BY s.started_at DESC, s.id DESC
      `)
      );
      const sessions = detailRowsToList(rows);
      await attachEstimatedCosts(prisma, sessions);
      if (historicalDetailsGeneration === generation) {
        historicalDetailsCache = sessions;
      }
      return sessions;
    },
    async getAllWithDetails(): Promise<SessionWithAgents[]> {
      return [
        ...(await this.getActiveWithDetails()),
        ...(await this.getHistoricalWithDetails()),
      ];
    },
    async getPage(request?: SessionPageRequest): Promise<SessionPage> {
      const { limit, offset, status, q } = coercePageRequest(request);
      const { whereSql, params } = pageWhereClause(status, q);
      const total = await prisma.read((reader) =>
        countSqliteSessions(reader, whereSql, params)
      );
      const rows = await prisma.read((reader) =>
        reader.$queryRawUnsafe<Record<string, unknown>[]>(
          `${sessionDetailsCtes()}
        SELECT
          ${SESSION_DETAIL_SELECT_COLUMNS},
          COALESCE(ac.agent_count, 0) as agent_count,
          COALESCE(ec.event_count, 0) as event_count,
          COALESCE(tt.total_tokens, '0') as total_tokens
        FROM sessions s
        LEFT JOIN agent_counts ac ON ac.session_id = s.id
        LEFT JOIN event_counts ec ON ec.session_id = s.id
        LEFT JOIN token_totals tt ON tt.session_id = s.id
        ${whereSql}
        ORDER BY s.started_at DESC, s.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `,
          ...params,
          limit,
          offset
        )
      );
      const sessions = detailRowsToList(rows);
      await attachEstimatedCosts(prisma, sessions);
      return {
        sessions,
        total,
        limit,
        offset,
      };
    },
    async getKanbanPages(
      statuses: string[],
      limit: number
    ): Promise<KanbanPages> {
      const result: KanbanPages = Object.create(null);
      for (const status of statuses) {
        result[status] = await this.getPage({ limit, status });
      }
      return result;
    },
    invalidateHistoricalDetails(): void {
      historicalDetailsCache = null;
      historicalDetailsGeneration += 1;
    },
    async handleSessionMutation(sessionId: string): Promise<void> {
      const session = await prisma.client.session.findUnique({
        where: { id: sessionId },
        select: { status: true },
      });
      if (!session || TERMINAL_STATUS_SET.has(session.status)) {
        this.invalidateHistoricalDetails();
      }
    },
  };
}

function coercePageRequest(request: SessionPageRequest | undefined): {
  limit: number;
  offset: number;
  status: string | null;
  q: string | null;
} {
  const requestedLimit = request?.limit;
  const limit =
    typeof requestedLimit === "number" && Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), MAX_SESSION_PAGE_LIMIT)
      : DEFAULT_SESSION_PAGE_LIMIT;
  const requestedOffset = request?.offset;
  const offset =
    typeof requestedOffset === "number" && Number.isInteger(requestedOffset)
      ? Math.max(requestedOffset, 0)
      : 0;
  const status =
    typeof request?.status === "string" && request.status.length > 0
      ? request.status
      : null;
  const q =
    typeof request?.q === "string" && request.q.trim().length > 0
      ? request.q.trim()
      : null;
  return { limit, offset, status, q };
}

function pageWhereClause(
  status: string | null,
  q: string | null
): {
  whereSql: string;
  params: unknown[];
} {
  const where: string[] = [];
  const params: unknown[] = [];
  if (status === DESKTOP_AGENT_STATUS.WAITING) {
    where.push(
      `s.status NOT IN ${TERMINAL_STATUSES} AND s.awaiting_input_since IS NOT NULL AND s.ended_at IS NULL`
    );
  } else if (status === DESKTOP_AGENT_STATUS.RUNNING) {
    where.push(
      `s.status NOT IN ${TERMINAL_STATUSES} AND s.awaiting_input_since IS NULL`
    );
  } else if (status && status !== "all") {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  if (q) {
    const escaped = escapeSqliteLikePattern(q);
    const like = `%${escaped}%`;
    const start = params.length + 1;
    params.push(like, like, like, like);
    where.push(
      `(s.id LIKE $${start} ESCAPE '\\' OR s.name LIKE $${start + 1} ESCAPE '\\' OR s.cwd LIKE $${start + 2} ESCAPE '\\' OR s.model LIKE $${start + 3} ESCAPE '\\')`
    );
  }
  return {
    whereSql: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "",
    params,
  };
}

const AGENT_ROW_SELECT = {
  id: true,
  sessionId: true,
  name: true,
  type: true,
  subagentType: true,
  status: true,
  task: true,
  currentTool: true,
  startedAt: true,
  updatedAt: true,
  endedAt: true,
  awaitingInputSince: true,
  parentAgentId: true,
  metadata: true,
} satisfies Prisma.AgentSelect;

export function createSqliteAgentStore(
  prisma: DesktopPrisma,
  eventStore: ReturnType<typeof createSqliteEventStore>
) {
  return {
    async getBySession(sessionId: string): Promise<AgentRow[]> {
      return await prisma.read((reader) =>
        reader.agent.findMany({
          where: { sessionId },
          select: AGENT_ROW_SELECT,
          orderBy: { startedAt: "asc" },
        })
      );
    },
    async getBySessionWithChildren(
      sessionId: string
    ): Promise<AgentHierarchyNode[]> {
      const allAgents = await prisma.read((reader) =>
        reader.agent.findMany({
          where: { sessionId },
          select: AGENT_ROW_SELECT,
          orderBy: { startedAt: "asc" },
        })
      );
      const eventsByAgent = new Map<string, AgentHierarchyNode["events"]>();
      for (const e of await eventStore.getBySession(sessionId)) {
        if (!e.agentId) {
          continue;
        }
        const list = eventsByAgent.get(e.agentId) ?? [];
        list.push({
          eventType: e.eventType,
          toolName: e.toolName,
          summary: e.summary,
          createdAt: e.createdAt,
        });
        eventsByAgent.set(e.agentId, list);
      }

      const agentMap = new Map<string, AgentHierarchyNode>();
      const roots: AgentHierarchyNode[] = [];
      for (const agent of allAgents) {
        agentMap.set(agent.id, {
          agentId: agent.id,
          name: agent.name,
          type: agent.type,
          subagentType: agent.subagentType,
          status: agent.status,
          task: agent.task,
          currentTool: agent.currentTool,
          children: [],
          events: eventsByAgent.get(agent.id) ?? [],
        });
      }
      for (const agent of allAgents) {
        const node = agentMap.get(agent.id)!;
        if (agent.parentAgentId && agentMap.has(agent.parentAgentId)) {
          agentMap.get(agent.parentAgentId)!.children.push(node);
        } else {
          roots.push(node);
        }
      }
      return roots;
    },
  };
}

const EVENT_ROW_SELECT = {
  id: true,
  sessionId: true,
  agentId: true,
  eventType: true,
  toolName: true,
  summary: true,
  data: true,
  createdAt: true,
} satisfies Prisma.EventSelect;

export function createSqliteEventStore(prisma: DesktopPrisma) {
  return {
    async getBySession(sessionId: string): Promise<EventRow[]> {
      return await prisma.read((reader) =>
        selectEventsInInsertionOrder(reader, sessionId)
      );
    },
    async getBySessionAndAgent(
      sessionId: string,
      agentId: string
    ): Promise<EventRow[]> {
      return await prisma.read((reader) =>
        selectEventsInInsertionOrder(reader, sessionId, agentId)
      );
    },
    async getAll(): Promise<EventWithSession[]> {
      const rows = await prisma.read((reader) =>
        reader.event.findMany({
          select: EVENT_ROW_SELECT,
          orderBy: { createdAt: "desc" },
          take: 200,
        })
      );
      const sessionIds = [...new Set(rows.map((row) => row.sessionId))];
      const nameById = await sessionNamesById(prisma, sessionIds);
      return rows.map((row) => ({
        ...row,
        sessionName: nameById.get(row.sessionId) ?? null,
      }));
    },
    async getWithSession(sessionId: string): Promise<EventWithSession[]> {
      const rows = await prisma.read((reader) =>
        selectEventsInInsertionOrder(reader, sessionId)
      );
      if (rows.length === 0) {
        return [];
      }
      const sessionName =
        (await sessionNamesById(prisma, [sessionId])).get(sessionId) ?? null;
      return rows.map((row) => ({ ...row, sessionName }));
    },
    async getCountByType(): Promise<EventCountByType[]> {
      const grouped = await prisma.client.event.groupBy({
        by: ["eventType"],
        _count: { eventType: true },
        orderBy: { _count: { eventType: "desc" } },
      });
      return grouped.map((row) => ({
        eventType: row.eventType,
        count: row._count.eventType,
      }));
    },
  };
}

function selectEventsInInsertionOrder(
  reader: DesktopPrismaReader,
  sessionId: string,
  agentId?: string
): Promise<EventRow[]> {
  const agentClause = agentId === undefined ? "" : " AND agent_id = $2";
  const values = agentId === undefined ? [sessionId] : [sessionId, agentId];
  return reader.$queryRawUnsafe<EventRow[]>(
    `SELECT id, session_id AS "sessionId", agent_id AS "agentId",
            event_type AS "eventType", tool_name AS "toolName", summary, data,
            created_at AS "createdAt"
       FROM events
      WHERE session_id = $1${agentClause}
      ORDER BY created_at ASC, rowid ASC`,
    ...values
  );
}

async function sessionNamesById(
  prisma: DesktopPrisma,
  ids: readonly string[]
): Promise<Map<string, string | null>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await prisma.read((reader) =>
    reader.session.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true },
    })
  );
  return new Map(rows.map((row) => [row.id, row.name ?? null]));
}

export function createSqliteTokenUsageStore(prisma: DesktopPrisma) {
  return {
    async replace(
      sessionId: string,
      model: string,
      counts: TokenUsageCounts,
      now: string,
      tx?: Prisma.TransactionClient,
      activityTs?: string
    ): Promise<void> {
      const storageCounts = normalizeTokenUsageCounts(counts, "token_usage");
      if (
        storageCounts.input === 0 &&
        storageCounts.output === 0 &&
        storageCounts.cacheRead === 0 &&
        storageCounts.cacheWrite === 0
      ) {
        return;
      }
      const createdAt = activityTs ?? now;
      const run = async (itx: Prisma.TransactionClient): Promise<void> => {
        const existingRow = await itx.tokenUsage.findUnique({
          where: { sessionId_model: { sessionId, model } },
          select: {
            inputTokens: true,
            outputTokens: true,
            cacheReadTokens: true,
            cacheWriteTokens: true,
          },
        });
        const existingCounts = existingRow
          ? {
              input: tokenCountValue(
                existingRow.inputTokens,
                "token_usage.input_tokens"
              ),
              output: tokenCountValue(
                existingRow.outputTokens,
                "token_usage.output_tokens"
              ),
              cacheRead: tokenCountValue(
                existingRow.cacheReadTokens,
                "token_usage.cache_read_tokens"
              ),
              cacheWrite: tokenCountValue(
                existingRow.cacheWriteTokens,
                "token_usage.cache_write_tokens"
              ),
            }
          : null;
        const baselineInput =
          existingCounts && storageCounts.input < existingCounts.input
            ? existingCounts.input
            : 0;
        const baselineOutput =
          existingCounts && storageCounts.output < existingCounts.output
            ? existingCounts.output
            : 0;
        const baselineCacheRead =
          existingCounts && storageCounts.cacheRead < existingCounts.cacheRead
            ? existingCounts.cacheRead
            : 0;
        const baselineCacheWrite =
          existingCounts && storageCounts.cacheWrite < existingCounts.cacheWrite
            ? existingCounts.cacheWrite
            : 0;

        await itx.$executeRawUnsafe(
          `
          INSERT INTO token_usage (
            session_id, model,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
            raw_input, raw_output, raw_cache_read, raw_cache_write,
            baseline_input, baseline_output, baseline_cache_read, baseline_cache_write,
            usage_source, revision_id,
            created_at, updated_at, inferred,
            cache_write_5m_tokens, cache_write_1h_tokens
          )
          VALUES ($1, $2, $3, $4, $5, $6, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $16, $17, $18)
          ON CONFLICT (session_id, model) DO UPDATE SET
            input_tokens = EXCLUDED.input_tokens,
            output_tokens = EXCLUDED.output_tokens,
            cache_read_tokens = EXCLUDED.cache_read_tokens,
            cache_write_tokens = EXCLUDED.cache_write_tokens,
            cache_write_5m_tokens = EXCLUDED.cache_write_5m_tokens,
            cache_write_1h_tokens = EXCLUDED.cache_write_1h_tokens,
            raw_input = EXCLUDED.raw_input,
            raw_output = EXCLUDED.raw_output,
            raw_cache_read = EXCLUDED.raw_cache_read,
            raw_cache_write = EXCLUDED.raw_cache_write,
            baseline_input = token_usage.baseline_input + EXCLUDED.baseline_input,
            baseline_output = token_usage.baseline_output + EXCLUDED.baseline_output,
            baseline_cache_read = token_usage.baseline_cache_read + EXCLUDED.baseline_cache_read,
            baseline_cache_write = token_usage.baseline_cache_write + EXCLUDED.baseline_cache_write,
            usage_source = EXCLUDED.usage_source,
            revision_id = EXCLUDED.revision_id,
            created_at = MIN(token_usage.created_at, EXCLUDED.created_at),
            updated_at = EXCLUDED.updated_at,
            inferred = EXCLUDED.inferred
          WHERE token_usage.usage_source != $15
        `,
          sessionId,
          model,
          storageCounts.input,
          storageCounts.output,
          storageCounts.cacheRead,
          storageCounts.cacheWrite,
          baselineInput,
          baselineOutput,
          baselineCacheRead,
          baselineCacheWrite,
          CodexOtelTokenUsageSource.JsonlParser,
          effectiveDataRevision(),
          createdAt,
          now,
          CodexOtelTokenUsageSource.OtelLogPayload,
          counts.inferred ? 1 : 0,
          storageCounts.cacheWriteTtl
            ? storageCounts.cacheWriteTtl.fiveM
            : null,
          storageCounts.cacheWriteTtl ? storageCounts.cacheWriteTtl.oneH : null
        );
      };
      if (tx) {
        await run(tx);
        return;
      }
      await prisma.write((client) => client.$transaction((itx) => run(itx)));
    },
    async getBySession(sessionId: string): Promise<TokenUsageRow[]> {
      const rows = await prisma.read((reader) =>
        reader.tokenUsage.findMany({
          where: { sessionId },
          select: {
            sessionId: true,
            model: true,
            inputTokens: true,
            outputTokens: true,
            cacheReadTokens: true,
            cacheWriteTokens: true,
            cacheWrite5mTokens: true,
            cacheWrite1hTokens: true,
            createdAt: true,
            costUsdEstimated: true,
          },
          orderBy: { model: "asc" },
        })
      );
      return rows.map((row) =>
        toTokenUsageRow({
          session_id: row.sessionId,
          model: row.model,
          input_tokens: row.inputTokens,
          output_tokens: row.outputTokens,
          cache_read_tokens: row.cacheReadTokens,
          cache_write_tokens: row.cacheWriteTokens,
          cache_write_5m_tokens: row.cacheWrite5mTokens,
          cache_write_1h_tokens: row.cacheWrite1hTokens,
          created_at: row.createdAt,
          cost_usd_estimated: row.costUsdEstimated,
        })
      );
    },
  };
}
