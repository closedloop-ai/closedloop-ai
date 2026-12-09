import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  healCacheCostSplit,
  healSessionLastActivityAtFloor,
  healSessionRollupAfterTtlPremiumRemoval,
  healTokenUsageEventConservation,
  repriceUnpricedTokenUsage,
} from "../src/main/database/token-cost-maintenance.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const STORE_NOW = "2026-06-21T12:00:00.000Z";
const EVENT_AT = "2026-06-20T08:00:00.000Z";
const OPUS = "claude-opus-4-5";
const REJECTION = "plain-string-rejection";

let db: SqliteDb;
let dir: string;
let logs: string[];
const log = (message: string) => {
  logs.push(message);
};

beforeEach(async () => {
  logs = [];
  dir = await mkdtemp(path.join(os.tmpdir(), "token-cost-non-error-"));
  db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => STORE_NOW,
  });
  await db.whenBootMaintenanceSettled();
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe("heal passes log a non-Error chunk rejection through String()", () => {
  it("repriceUnpricedTokenUsage", async () => {
    await insertSession("s1");
    await insertUsage("s1", { cost: null });

    await repriceUnpricedTokenUsage(rejectingWrites(), log);

    expect(logs).toEqual([
      `token-usage re-pricing failed for chunk [0, 1): ${REJECTION}`,
      "token-usage re-pricing complete: repriced 0 row(s) across 0 session(s)",
    ]);
  });

  it("healSessionRollupAfterTtlPremiumRemoval", async () => {
    await insertSession("s1", {
      cost: 5,
      metadata: JSON.stringify({
        usageExtras: { cache_creation: { ephemeral_1h_input_tokens: 10 } },
      }),
    });

    await healSessionRollupAfterTtlPremiumRemoval(rejectingWrites(), log);

    expect(logs).toEqual([
      `ttl-premium-removal rollup heal failed for chunk [0, 1): ${REJECTION}`,
      "ttl-premium-removal rollup heal: recomputed 0 session(s) of 1 candidate(s) (1 chunk(s) failed)",
    ]);
  });

  it("healCacheCostSplit", async () => {
    await insertSession("s1");
    await insertEvent("s1", { cacheRead: 2000, cacheWrite: 400, cost: 3 });

    await healCacheCostSplit(rejectingWrites(), log);

    expect(logs[0]).toBe(
      `cache-cost-split heal failed for chunk [0, 1): ${REJECTION}`
    );
  });

  it("healTokenUsageEventConservation", async () => {
    await insertSession("s1");
    await insertUsage("s1", { cost: 5 });
    await insertEvent("s1", { cost: 1 });

    await healTokenUsageEventConservation(rejectingWrites(), log);

    expect(logs).toEqual([
      `token-usage cost-conservation heal failed for chunk [0, 1): ${REJECTION}`,
      "token-usage cost-conservation heal: conserved 0 row(s) across 0 session(s) (1 chunk(s) failed)",
    ]);
  });

  it("healSessionLastActivityAtFloor", async () => {
    await insertSession("s1", {
      startedAt: "2026-06-20T10:00:00.000Z",
      lastActivityAt: "2026-06-20T09:00:00.000Z",
    });

    const result = await healSessionLastActivityAtFloor(
      rejectingWrites(),
      STORE_NOW,
      log
    );

    expect(result).toEqual({ healed: 0, failedChunks: 1 });
    expect(logs).toEqual([
      `last-activity floor heal failed for chunk [0, 1): ${REJECTION}`,
      "last-activity floor heal: 1 chunk(s) failed, will retry next boot",
    ]);
  });
});

function rejectingWrites(): DesktopPrisma {
  const real = db.prisma;
  return {
    client: real.client,
    read: (fn) => real.read(fn),
    write: () => Promise.reject(REJECTION),
    readWalProbeHealth: () => real.readWalProbeHealth(),
    readStorageExhaustionHealth: () => real.readStorageExhaustionHealth(),
    shrinkMemory: () => real.shrinkMemory(),
    disconnect: () => real.disconnect(),
  };
}

async function insertSession(
  id: string,
  fields: {
    startedAt?: string;
    lastActivityAt?: string;
    cost?: number | null;
    metadata?: string | null;
  } = {}
) {
  await db.run(
    `INSERT INTO sessions (id, status, harness, started_at, updated_at, last_activity_at, cost_usd_estimated, metadata)
     VALUES ($1, $2, 'claude_code', $3, $4, $5, $6, $7)`,
    id,
    SESSION_STATUS.INACTIVE,
    fields.startedAt ?? EVENT_AT,
    STORE_NOW,
    fields.lastActivityAt ?? fields.startedAt ?? EVENT_AT,
    fields.cost ?? null,
    fields.metadata ?? null
  );
}

async function insertUsage(sessionId: string, fields: { cost: number | null }) {
  await db.run(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at, cost_usd_estimated)
     VALUES ($1, $2, 1000, 0, 0, 0, $3, $4)`,
    sessionId,
    OPUS,
    EVENT_AT,
    fields.cost
  );
}

async function insertEvent(
  sessionId: string,
  fields: { cacheRead?: number; cacheWrite?: number; cost: number }
) {
  await db.run(
    `INSERT INTO token_events (session_id, transport_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_estimated)
     VALUES ($1, NULL, $2, $3, 1000, 0, $4, $5, $6)`,
    sessionId,
    OPUS,
    EVENT_AT,
    fields.cacheRead ?? 0,
    fields.cacheWrite ?? 0,
    fields.cost
  );
}
