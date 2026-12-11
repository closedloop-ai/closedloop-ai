import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { AgentSessionUsageAggregateFilters } from "../src/main/agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";
import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "../src/shared/shared-agent-sessions-contract.js";
import { normalizeUsage } from "./shared-agent-sessions-usage-parity-normalize.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

type SeedSession = {
  id: string;
  harness: string | null;
  billingMode: string;
  status: string;
  startedAt: string | null;
  awaitingInputSince?: string;
  endedAt?: string | null;
  userId?: string | null;
  model?: string | null;
};

type SeedToken = {
  sessionId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

const SEEDED_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function seededLastActivityAt(startedAt: string | null): string {
  return startedAt && SEEDED_DATE_PREFIX_RE.test(startedAt)
    ? startedAt
    : "1970-01-01T00:00:00.000Z";
}

async function insertSession(db: SqliteDb, seed: SeedSession): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, status, started_at, updated_at, last_activity_at, ended_at, harness, billing_mode, awaiting_input_since, user_id, model)
     VALUES ($1, $2, $3, $4, $11, $5, $6, $7, $8, $9, $10)`,
    seed.id,
    seed.status,
    seed.startedAt,
    "2026-06-01T00:00:00.000Z",
    seed.endedAt ?? null,
    seed.harness,
    seed.billingMode,
    seed.awaitingInputSince ?? null,
    seed.userId ?? null,
    seed.model ?? null,
    seededLastActivityAt(seed.startedAt)
  );
}

async function insertToken(
  db: SqliteDb,
  token: SeedToken,
  at: string
): Promise<void> {
  await db.run(
    `INSERT INTO token_usage (
       session_id, model, input_tokens, output_tokens,
       cache_read_tokens, cache_write_tokens, raw_input, raw_output,
       raw_cache_read, raw_cache_write, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $3, $4, $5, $6, $7, $7)`,
    token.sessionId,
    token.model,
    token.inputTokens,
    token.outputTokens,
    token.cacheReadTokens,
    token.cacheWriteTokens,
    at
  );
}

test("SQLite aggregateUsage matches the hydrate/buildUsageSummary path across filters (FEA-1834 §4)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await insertSession(db, {
      id: "s-claude-api",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-10T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-claude-api-2",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-09T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-claude-sub",
      harness: "claude",
      billingMode: "subscription_unknown",
      status: "completed",
      startedAt: "2026-03-11T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-codex-active",
      harness: "codex",
      billingMode: "api",
      status: "active",
      startedAt: "2026-03-12T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-codex-waiting",
      harness: "codex",
      billingMode: "api",
      status: "running",
      startedAt: "2026-03-13T10:00:00.000Z",
      awaitingInputSince: "2026-03-13T12:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-claude-zero",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-14T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "s-error",
      harness: "opencode",
      billingMode: "opencode",
      status: "error",
      startedAt: "2026-01-05T10:00:00.000Z",
    });

    await insertToken(
      db,
      {
        sessionId: "s-claude-api",
        model: "claude-opus-4-5",
        inputTokens: 1500,
        outputTokens: 300,
        cacheReadTokens: 75,
        cacheWriteTokens: 15,
      },
      "2026-03-10T10:05:00.000Z"
    );
    await insertToken(
      db,
      {
        sessionId: "s-claude-api-2",
        model: "claude-opus-4-5",
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
      },
      "2026-03-09T10:06:00.000Z"
    );
    await insertToken(
      db,
      {
        sessionId: "s-claude-sub",
        model: "claude-opus-4-5",
        inputTokens: 800,
        outputTokens: 160,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      "2026-03-11T10:05:00.000Z"
    );
    await insertToken(
      db,
      {
        sessionId: "s-codex-active",
        model: "gpt-5",
        inputTokens: 500,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      "2026-03-12T10:05:00.000Z"
    );
    await insertToken(
      db,
      {
        sessionId: "s-codex-waiting",
        model: "gpt-5",
        inputTokens: 200,
        outputTokens: 40,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      "2026-03-13T10:05:00.000Z"
    );
    await insertToken(
      db,
      {
        sessionId: "s-error",
        model: "model-without-a-price",
        inputTokens: 90,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      "2026-01-05T10:05:00.000Z"
    );

    const withAggregate = db.syncSource as AgentSessionSyncSource;
    assert.ok(
      typeof withAggregate.aggregateUsage === "function",
      "the SQLite sync source must expose aggregateUsage"
    );
    const reference: AgentSessionSyncSource = {
      ...withAggregate,
      aggregateUsage: undefined,
    };

    const filters: SharedAgentSessionsQuery[] = [
      {},
      { harness: "claude" },
      { harness: "codex" },
      { harness: "nonexistent" },
      { status: "completed" },
      { status: "active" },
      { status: "stale" },
      { status: "unknown" },
      { status: "error" },
      { status: "running" },
      { status: "waiting" },
      { status: "failed" },
      { statuses: ["completed", "error"] },
      { statuses: ["active", "waiting"] },
      { status: "completed", statuses: ["active"] },
      { startDate: "2026-03-01T00:00:00.000Z" },
      { endDate: "2026-03-11T23:59:59.000Z" },
      { harness: "claude", status: "completed" },
      { harness: "codex", status: "active" },
      { harness: "codex", status: "waiting" },
      { harness: "claude", startDate: "2026-03-10T00:00:00.000Z" },
      {
        status: "completed",
        startDate: "2026-03-09T00:00:00.000Z",
        endDate: "2026-03-11T23:59:59.000Z",
      },
    ];

    for (const filter of filters) {
      const viaAggregate = await getSharedAgentSessionUsage(
        withAggregate,
        filter
      );
      const viaHydrate = await getSharedAgentSessionUsage(reference, filter);
      assert.deepEqual(
        normalizeUsage(viaAggregate),
        normalizeUsage(viaHydrate),
        `usage mismatch for filter ${JSON.stringify(filter)}`
      );
    }

    const all = await getSharedAgentSessionUsage(withAggregate, {});
    assert.equal(all.totalSessions, 7, "unfiltered totalSessions");
    assert.equal(
      all.earliestSessionAt,
      "2026-01-05T10:00:00.000Z",
      "unfiltered earliestSessionAt"
    );
    assert.equal(
      all.latestSessionAt,
      "2026-03-14T10:00:00.000Z",
      "unfiltered latestSessionAt"
    );
    assert.equal(all.totalInputTokens, 1500 + 1000 + 800 + 500 + 200 + 90);
    const claudeHarness = all.byHarness.find((row) => row.harness === "claude");
    assert.equal(
      claudeHarness?.sessionCount,
      4,
      "claude harness counts the zero-token session"
    );
    assert.ok(
      all.totalEstimatedCost > 0,
      "aggregate fallback prices legacy null-cost rows"
    );
    assert.ok(
      (claudeHarness?.estimatedCost ?? 0) > 0,
      "claude harness carries fallback cost"
    );

    const waiting = await getSharedAgentSessionUsage(withAggregate, {
      status: "waiting",
    });
    assert.equal(
      waiting.totalSessions,
      0,
      "the retired `waiting` filter value gathers nothing"
    );

    const multiStatus = await getSharedAgentSessionUsage(withAggregate, {
      statuses: ["completed", "error"],
    });
    assert.equal(
      multiStatus.totalSessions,
      5,
      "multi-status aggregate includes completed plus error sessions"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function insertCompactedToken(
  db: SqliteDb,
  row: {
    sessionId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    baselineInput: number;
    baselineOutput: number;
    costUsdEstimated: number | null;
  },
  at: string
): Promise<void> {
  await db.run(
    `INSERT INTO token_usage (
       session_id, model, input_tokens, output_tokens,
       cache_read_tokens, cache_write_tokens, raw_input, raw_output,
       raw_cache_read, raw_cache_write,
       baseline_input, baseline_output, baseline_cache_read, baseline_cache_write,
       cost_usd_estimated, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, 0, 0, $3, $4, 0, 0, $5, $6, 0, 0, $7, $8, $8)`,
    row.sessionId,
    row.model,
    row.inputTokens,
    row.outputTokens,
    row.baselineInput,
    row.baselineOutput,
    row.costUsdEstimated,
    at
  );
}

test("FEA-3319: usage aggregate folds baseline tokens so compacted rows are not undercounted", async () => {
  const { db, dir } = await openTempDb();

  try {
    await insertSession(db, {
      id: "s-compacted-priced",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-10T10:00:00.000Z",
    });
    await insertCompactedToken(
      db,
      {
        sessionId: "s-compacted-priced",
        model: "claude-opus-4-5",
        inputTokens: 1000,
        outputTokens: 200,
        baselineInput: 500,
        baselineOutput: 100,
        costUsdEstimated: 0.05,
      },
      "2026-03-10T10:05:00.000Z"
    );
    await insertSession(db, {
      id: "s-compacted-unpriced",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-11T10:00:00.000Z",
    });
    await insertCompactedToken(
      db,
      {
        sessionId: "s-compacted-unpriced",
        model: "claude-sonnet-4-5",
        inputTokens: 400,
        outputTokens: 100,
        baselineInput: 600,
        baselineOutput: 50,
        costUsdEstimated: null,
      },
      "2026-03-11T10:05:00.000Z"
    );

    const withAggregate = db.syncSource as AgentSessionSyncSource;
    const reference: AgentSessionSyncSource = {
      ...withAggregate,
      aggregateUsage: undefined,
    };

    const viaAggregate = await getSharedAgentSessionUsage(withAggregate, {});
    const viaHydrate = await getSharedAgentSessionUsage(reference, {});

    assert.deepEqual(
      normalizeUsage(viaAggregate),
      normalizeUsage(viaHydrate),
      "aggregate must match the hydrate path for compacted sessions"
    );

    assert.equal(
      viaAggregate.totalInputTokens,
      1000 + 500 + 400 + 600,
      "input tokens fold the pre-compaction baseline"
    );
    assert.equal(
      viaAggregate.totalOutputTokens,
      200 + 100 + 100 + 50,
      "output tokens fold the pre-compaction baseline"
    );
    assert.ok(
      viaAggregate.totalEstimatedCost > 0,
      "cost is preserved from the baseline-folded stored value"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });
  return { db, dir };
}

test("SQLite usage and analytics aggregates apply user ownership filters", async () => {
  const { db, dir } = await openTempDb();

  try {
    await insertSession(db, {
      id: "alex-one",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-10T10:00:00.000Z",
      userId: "user-alex",
    });
    await insertSession(db, {
      id: "alex-two",
      harness: "codex",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-11T10:00:00.000Z",
      userId: "user-alex",
    });
    await insertSession(db, {
      id: "perrin-one",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-12T10:00:00.000Z",
      userId: "user-perrin",
    });
    await insertSession(db, {
      id: "legacy-null-owner",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-13T10:00:00.000Z",
    });

    for (const id of [
      "alex-one",
      "alex-two",
      "perrin-one",
      "legacy-null-owner",
    ]) {
      await insertToken(
        db,
        {
          sessionId: id,
          model: "gpt-5",
          inputTokens: 100,
          outputTokens: 10,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        "2026-03-10T10:05:00.000Z"
      );
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        `${id}-tool`,
        id,
        "tool_use",
        "Bash",
        "2026-03-10T10:06:00.000Z"
      );
      await db.run(
        `INSERT INTO agents (id, session_id, type, status, started_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        `${id}-agent`,
        id,
        "main",
        "completed",
        "2026-03-10T10:00:00.000Z",
        "2026-03-10T10:10:00.000Z"
      );
    }

    const withAggregate = db.syncSource as AgentSessionSyncSource;
    const reference: AgentSessionSyncSource = {
      ...withAggregate,
      aggregateUsage: undefined,
      aggregateAnalytics: undefined,
    };

    for (const filter of [
      { userId: "user-alex" },
      { userIds: ["user-alex", "user-perrin"] },
      { userId: "user-missing" },
      { userId: "user-missing", userIds: ["user-alex"] },
    ] satisfies SharedAgentSessionsQuery[]) {
      const viaAggregate = await getSharedAgentSessionUsage(
        withAggregate,
        filter
      );
      const viaHydrate = await getSharedAgentSessionUsage(reference, filter);
      assert.deepEqual(
        normalizeUsage(viaAggregate),
        normalizeUsage(viaHydrate),
        `usage mismatch for user filter ${JSON.stringify(filter)}`
      );
    }

    const alexUsage = await getSharedAgentSessionUsage(withAggregate, {
      userId: "user-alex",
    });
    assert.equal(alexUsage.totalSessions, 2);

    const multiUsage = await getSharedAgentSessionUsage(withAggregate, {
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(multiUsage.totalSessions, 3);

    const nullOwnerExplicit = await getSharedAgentSessionUsage(withAggregate, {
      userId: "legacy-null-owner",
    });
    assert.equal(
      nullOwnerExplicit.totalSessions,
      0,
      "explicit user filters exclude NULL sessions.user_id rows"
    );

    const unfiltered = await getSharedAgentSessionUsage(withAggregate, {});
    assert.equal(
      unfiltered.totalSessions,
      4,
      "unfiltered totals keep NULL sessions.user_id rows"
    );

    const analytics = await withAggregate.aggregateAnalytics?.(
      { userId: "user-alex" },
      {
        attributionByCwd: new Map(),
        repoFullNameByPath: new Map(),
      }
    );
    assert.deepEqual(
      analytics?.byTool.map((row) => [
        row.toolName,
        row.invocationCount,
        row.sessionCount,
      ]),
      [["Bash", 2, 2]]
    );
    assert.deepEqual(
      analytics?.byAgentType.map((row) => [row.agentType, row.count]),
      [["main", 2]]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("SQLite aggregateUsage matches hydrate for mixed harness and malformed started_at (FEA-1834 §5/§6)", async () => {
  const { db, dir } = await openTempDb();

  try {
    await insertSession(db, {
      id: "u-null-harness",
      harness: null,
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-10T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "u-literal-unknown",
      harness: "unknown",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-11T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "d-null-date",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: null,
    });
    await insertSession(db, {
      id: "d-empty-date",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "",
    });
    await insertSession(db, {
      id: "d-bad-date",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "not-a-timestamp",
    });

    const tokens: SeedToken[] = [
      {
        sessionId: "u-null-harness",
        model: "m1",
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 5,
        cacheWriteTokens: 1,
      },
      {
        sessionId: "u-literal-unknown",
        model: "m1",
        inputTokens: 50,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      {
        sessionId: "d-null-date",
        model: "m1",
        inputTokens: 200,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      {
        sessionId: "d-empty-date",
        model: "m1",
        inputTokens: 300,
        outputTokens: 30,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      {
        sessionId: "d-bad-date",
        model: "m1",
        inputTokens: 400,
        outputTokens: 40,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    ];
    for (const token of tokens) {
      await insertToken(db, token, "2026-03-10T10:05:00.000Z");
    }

    const withAggregate = db.syncSource as AgentSessionSyncSource;
    const reference: AgentSessionSyncSource = {
      ...withAggregate,
      aggregateUsage: undefined,
    };

    const filters: SharedAgentSessionsQuery[] = [
      {},
      { startDate: "2026-03-01T00:00:00.000Z" },
      { endDate: "2026-12-31T23:59:59.000Z" },
      { endDate: "2026-03-10T23:59:59.000Z" },
    ];

    for (const filter of filters) {
      const viaAggregate = await getSharedAgentSessionUsage(
        withAggregate,
        filter
      );
      const viaHydrate = await getSharedAgentSessionUsage(reference, filter);
      assert.deepEqual(
        normalizeUsage(viaAggregate),
        normalizeUsage(viaHydrate),
        `usage mismatch for filter ${JSON.stringify(filter)}`
      );
    }

    const all = await getSharedAgentSessionUsage(withAggregate, {});
    const unknownBuckets = all.byHarness.filter(
      (row) => row.harness === "unknown"
    );
    assert.equal(
      unknownBuckets.length,
      1,
      "single merged unknown harness bucket"
    );
    assert.equal(unknownBuckets[0]?.sessionCount, 2);

    assert.equal(
      all.earliestSessionAt,
      "2026-03-10T10:00:00.000Z",
      "earliest skips malformed started_at"
    );
    assert.equal(
      all.latestSessionAt,
      "2026-03-11T10:00:00.000Z",
      "latest skips malformed started_at"
    );

    const fromMarch = await getSharedAgentSessionUsage(withAggregate, {
      startDate: "2026-03-01T00:00:00.000Z",
    });
    assert.equal(
      fromMarch.totalSessions,
      2,
      "startDate excludes the epoch-coerced rows"
    );
    const throughYear = await getSharedAgentSessionUsage(withAggregate, {
      endDate: "2026-12-31T23:59:59.000Z",
    });
    assert.equal(
      throughYear.totalSessions,
      5,
      "endDate keeps the epoch-coerced rows (parity with hydrate)"
    );
    assert.equal(throughYear.earliestSessionAt, "2026-03-10T10:00:00.000Z");
    assert.equal(throughYear.latestSessionAt, "2026-03-11T10:00:00.000Z");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ids and search usage requests bypass aggregateUsage (FEA-1834 §7)", async () => {
  const { db, dir } = await openTempDb();

  try {
    await insertSession(db, {
      id: "keep",
      harness: "claude",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-10T10:00:00.000Z",
    });
    await insertSession(db, {
      id: "other",
      harness: "codex",
      billingMode: "api",
      status: "completed",
      startedAt: "2026-03-11T10:00:00.000Z",
    });
    await insertToken(
      db,
      {
        sessionId: "keep",
        model: "m1",
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      "2026-03-10T10:05:00.000Z"
    );

    const realSource = db.syncSource as AgentSessionSyncSource;
    const realAggregate = realSource.aggregateUsage;
    assert.ok(
      typeof realAggregate === "function",
      "the SQLite sync source must expose aggregateUsage"
    );

    const aggregateCalls: AgentSessionUsageAggregateFilters[] = [];
    const spied: AgentSessionSyncSource = {
      ...realSource,
      aggregateUsage: (filters) => {
        aggregateCalls.push(filters);
        return realAggregate(filters);
      },
    };

    const idsRequest: SharedAgentSessionsListRequest = { ids: ["keep"] };
    const scoped = await getSharedAgentSessionUsage(spied, idsRequest);
    assert.equal(
      aggregateCalls.length,
      0,
      "ids request must bypass aggregateUsage"
    );
    assert.equal(scoped.totalSessions, 1, "ids request summarizes only 'keep'");

    await getSharedAgentSessionUsage(spied, { search: "keep" });
    assert.equal(
      aggregateCalls.length,
      0,
      "search request must bypass aggregateUsage"
    );

    await getSharedAgentSessionUsage(spied, {});
    assert.equal(aggregateCalls.length, 1, "plain request uses aggregateUsage");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
