import type { Prisma } from "../src/main/database/generated/client.js";
import { createMaintenanceFacade } from "../src/main/database/sqlite-maintenance-facade.js";
import type { OpenTestPrisma } from "./prisma-test-utils.js";

export const NOW = "2026-06-22T12:00:00.000Z";
export const STALE_UPDATED_AT = "2026-06-22T08:00:00.000Z";
export const FRESH_UPDATED_AT = "2026-06-22T11:30:00.000Z";

export type Store = OpenTestPrisma["db"];

export async function seedSession(
  store: Store,
  id: string,
  status: string,
  updatedAt: string,
  lastActivityAt: string = updatedAt,
  startedAt: string | null = null,
  endsWithError: number | null = null
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision, ends_with_error) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [id, status, updatedAt, lastActivityAt, startedAt, 1, endsWithError]
  );
}

export async function seedAgent(
  store: Store,
  id: string,
  sessionId: string,
  status: string,
  startedAt: string | null = null,
  type: string | null = null,
  endedAt: string | null = null
): Promise<void> {
  await store.query(
    "INSERT INTO agents (id, session_id, status, started_at, type, ended_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [id, sessionId, status, startedAt, type, endedAt]
  );
}

export async function seedAgentEvent(
  store: Store,
  id: string,
  sessionId: string,
  agentId: string,
  createdAt: string
): Promise<void> {
  await store.query(
    "INSERT INTO events (id, session_id, agent_id, event_type, created_at) VALUES ($1, $2, $3, $4, $5)",
    [id, sessionId, agentId, "ToolUse", createdAt]
  );
}

export async function getSession(store: Store, id: string) {
  const result = await store.query<{
    status: string;
    ended_at: string | null;
    updated_at: string | null;
    started_at: string | null;
    last_activity_at: string | null;
  }>(
    "SELECT status, ended_at, updated_at, started_at, last_activity_at FROM sessions WHERE id = $1",
    [id]
  );
  return result.rows[0];
}

export async function getAgent(store: Store, id: string) {
  const result = await store.query<{
    status: string;
    ended_at: string | null;
    updated_at: string | null;
  }>("SELECT status, ended_at, updated_at FROM agents WHERE id = $1", [id]);
  return result.rows[0];
}

const SEED_ROWS_PER_INSERT = 100;

export type SeedSessionRow = {
  id: string;
  status: string;
  updatedAt: string;
  lastActivityAt: string;
  startedAt: string | null;
  endsWithError: number | null;
  dataRevision?: number;
};

export type SeedAgentRow = {
  id: string;
  sessionId: string;
  status: string;
  startedAt: string | null;
  type: string | null;
};

export type SeedEventRow = {
  id: string;
  sessionId: string;
  eventType: string;
  createdAt: string;
};

export type SeedTokenEventRow = {
  sessionId: string;
  model: string;
  createdAt: string;
};

export async function seedSessions(
  store: Store,
  rows: readonly SeedSessionRow[]
): Promise<void> {
  await bulkInsert(
    store,
    "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision, ends_with_error) VALUES ",
    7,
    rows,
    (row) => [
      row.id,
      row.status,
      row.updatedAt,
      row.lastActivityAt,
      row.startedAt,
      row.dataRevision ?? 1,
      row.endsWithError,
    ]
  );
}

export async function seedAgents(
  store: Store,
  rows: readonly SeedAgentRow[]
): Promise<void> {
  await bulkInsert(
    store,
    "INSERT INTO agents (id, session_id, status, started_at, type) VALUES ",
    5,
    rows,
    (row) => [row.id, row.sessionId, row.status, row.startedAt, row.type]
  );
}

export async function countByStatus(
  store: Store,
  table: "sessions" | "agents"
): Promise<Record<string, number>> {
  const result = await store.query<{ status: string; n: number }>(
    `SELECT status, COUNT(*) AS n FROM ${table} GROUP BY status`
  );
  const counts: Record<string, number> = Object.create(null);
  for (const row of result.rows) {
    counts[row.status] = Number(row.n);
  }
  return counts;
}

export async function countMissingEndedAt(
  store: Store,
  table: "sessions" | "agents"
): Promise<number> {
  const result = await store.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table} WHERE ended_at IS NULL`
  );
  return Number(result.rows[0]?.n ?? 0);
}

export async function seedEvents(
  store: Store,
  rows: readonly SeedEventRow[]
): Promise<void> {
  await bulkInsert(
    store,
    "INSERT INTO events (id, session_id, event_type, created_at) VALUES ",
    4,
    rows,
    (row) => [row.id, row.sessionId, row.eventType, row.createdAt]
  );
}

export async function seedTokenEvents(
  store: Store,
  rows: readonly SeedTokenEventRow[]
): Promise<void> {
  await bulkInsert(
    store,
    "INSERT INTO token_events (session_id, model, created_at) VALUES ",
    3,
    rows,
    (row) => [row.sessionId, row.model, row.createdAt]
  );
}

export function recordBoundParams(
  tx: Prisma.TransactionClient,
  counts: number[]
): Prisma.TransactionClient {
  return new Proxy(tx, {
    get(target, property) {
      if (property === "$executeRawUnsafe") {
        return (sql: string, ...params: unknown[]) => {
          counts.push(params.length);
          return target.$executeRawUnsafe(sql, ...params);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function bulkInsert<TRow>(
  store: Store,
  prefix: string,
  columnCount: number,
  rows: readonly TRow[],
  toParams: (row: TRow) => unknown[]
): Promise<void> {
  for (let start = 0; start < rows.length; start += SEED_ROWS_PER_INSERT) {
    const batch = rows.slice(start, start + SEED_ROWS_PER_INSERT);
    const tuples = batch
      .map(
        (_, rowIndex) =>
          `(${Array.from(
            { length: columnCount },
            (__, columnIndex) => `$${rowIndex * columnCount + columnIndex + 1}`
          ).join(", ")})`
      )
      .join(", ");
    await store.query(prefix + tuples, batch.flatMap(toParams));
  }
}

export function maintenanceFacadeFor(
  prisma: OpenTestPrisma["prisma"],
  log: (message: string) => void = () => {}
) {
  return createMaintenanceFacade({
    prisma,
    log,
    nowFn: () => NOW,
    detectBillingMode: () => "unknown",
    supportsRowDigest: () => Promise.resolve(false),
    tokenUsage: {} as Parameters<
      typeof createMaintenanceFacade
    >[0]["tokenUsage"],
  });
}
