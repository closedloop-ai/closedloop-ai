import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { createWiredStoreIntegrityProbe } from "../src/main/database/store-integrity-wiring.js";
import type {
  StoreIntegrityDiagnostics,
  StoreIntegrityIssue,
} from "../src/main/telemetry/telemetry-protocol.js";

const NOW = "2026-06-22T00:00:00.000Z";
const T1 = "2026-06-20T10:00:00.000Z";
const MODEL = "claude-sonnet-4-5";

type OpenStore = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function openStore(prefix: string): Promise<{
  db: OpenStore;
  runOnce: () => Promise<StoreIntegrityDiagnostics>;
  cleanup: () => Promise<void>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  const probe = createWiredStoreIntegrityProbe({
    agentDatabase: db,
    emit: () => {},
    getIngestProgress: () => ({ preparing: false, total: 0, processed: 0 }),
    log: () => {},
  });
  return {
    db,
    runOnce: () => probe.runOnce(),
    cleanup: async () => {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function seedAgreeingPair(
  db: OpenStore,
  sessionId: string,
  input: number
): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
     VALUES ($1, $2, $3, $4, $4, $5)`,
    sessionId,
    sessionId,
    "completed",
    T1,
    "claude"
  );
  await db.run(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
     VALUES ($1, $2, $3, 0, 0, 0)`,
    sessionId,
    MODEL,
    input
  );
  await db.run(
    `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
     VALUES ($1, $2, $3, $4, 0, 0, 0)`,
    sessionId,
    MODEL,
    T1,
    input
  );
}

function parityIssues(diag: StoreIntegrityDiagnostics): StoreIntegrityIssue[] {
  return diag.issues.filter((issue) => issue.check === "token_parity");
}

test("ISS-5342: a negative token total in the real store is reported, not swallowed", async () => {
  const store = await openStore("token-parity-negative-");
  try {
    await seedAgreeingPair(store.db, "s-ok", 300);

    const clean = await store.runOnce();
    assert.ok(
      clean.checksRun.includes("token_parity"),
      "the parity check runs against a healthy store"
    );
    assert.deepEqual(parityIssues(clean), []);

    await seedAgreeingPair(store.db, "s-negative", -500);

    const corrupt = await store.runOnce();

    assert.equal(corrupt.healthy, false);
    assert.ok(
      corrupt.checksRun.includes("token_parity"),
      "the check is recorded as RUN — the corruption came from it, not instead of it"
    );
    assert.deepEqual(parityIssues(corrupt), [
      {
        check: "token_parity",
        category: "token_total_out_of_range",
        object: "usage_input_tokens",
        objectType: "unknown",
      },
      {
        check: "token_parity",
        category: "token_total_out_of_range",
        object: "events_input_tokens",
        objectType: "unknown",
      },
    ]);
  } finally {
    await store.cleanup();
  }
});

test("ISS-5342: a one-sided negative total is corruption, not a store divergence", async () => {
  const store = await openStore("token-parity-one-sided-");
  try {
    await seedAgreeingPair(store.db, "s-ok", 300);
    await store.db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $2, $3, $4, $4, $5)`,
      "s-usage-only",
      "Usage only",
      "completed",
      T1,
      "claude"
    );
    await store.db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
       VALUES ($1, $2, -500, 0, 0, 0)`,
      "s-usage-only",
      MODEL
    );

    const diag = await store.runOnce();

    assert.equal(diag.healthy, false);
    assert.ok(diag.checksRun.includes("token_parity"));
    const issues = parityIssues(diag);
    assert.deepEqual(
      issues.filter((issue) => issue.category === "token_total_out_of_range"),
      [
        {
          check: "token_parity",
          category: "token_total_out_of_range",
          object: "usage_input_tokens",
          objectType: "unknown",
        },
      ]
    );
    assert.equal(
      issues.some(
        (issue) =>
          issue.category === "token_store_divergence" &&
          issue.object === "input_tokens"
      ),
      false
    );
    assert.ok(
      issues.some(
        (issue) =>
          issue.category === "token_store_divergence" &&
          issue.object === "token_events"
      )
    );
  } finally {
    await store.cleanup();
  }
});
