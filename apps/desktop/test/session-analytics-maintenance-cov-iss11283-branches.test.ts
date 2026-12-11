import { describe, expect, it } from "vitest";
import {
  backfillSessionAnalytics,
  backfillSessionTurnBuckets,
  recomputeHeadlessSessionAnalytics,
  recomputeHeadlessTurnBuckets,
  recomputeImportedAgentTurnAnalytics,
  recomputeLegacyMessageAgentTurnBuckets,
  recomputeLegacySessionAnalyticsCost,
} from "../src/main/database/session-analytics-maintenance.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

type Store = OpenTestPrisma["db"];

const ERROR_CLASS_PREFIX = /^\w*Error: /;

async function insertSession(
  store: Store,
  id: string,
  metadata: string | null
): Promise<void> {
  await store.query("INSERT INTO sessions (id, metadata) VALUES ($1, $2)", [
    id,
    metadata,
  ]);
}

async function insertSessionAnalytics(
  store: Store,
  sessionId: string,
  overrides: { isHuman?: number; agentTurns?: number; estCost?: number } = {}
): Promise<void> {
  await store.query(
    `INSERT INTO session_analytics (session_id, is_human, agent_turns, est_cost)
     VALUES ($1, $2, $3, $4)`,
    [
      sessionId,
      overrides.isHuman ?? 0,
      overrides.agentTurns ?? 0,
      overrides.estCost ?? 0,
    ]
  );
}

async function insertHumanTurnBucket(
  store: Store,
  sessionId: string
): Promise<void> {
  await store.query(
    `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
     VALUES ($1, $2, 'human', 1)`,
    [sessionId, "2025-06-01T00:00:00Z"]
  );
}

function loggedDetails(logs: string[], prefix: string): string[] {
  return logs
    .filter((message) => message.startsWith(prefix))
    .map((message) => message.slice(prefix.length));
}

function collectLogs(): { log: (message: string) => void; logs: string[] } {
  const logs: string[] = [];
  return { log: (message) => logs.push(message), logs };
}

describe("backfillSessionTurnBuckets: catch ternary over a real write failure", () => {
  it("logs error.message when the write's token_events read hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s1", "{}");
      await store.query("DROP TABLE token_events");
      const { log, logs } = collectLogs();

      await backfillSessionTurnBuckets(prisma, log);

      const details = loggedDetails(
        logs,
        "session-turn-bucket backfill failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining("SQLITE_ERROR: no such table: token_events"),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("recomputeHeadlessTurnBuckets: catch ternary over a real write failure", () => {
  it("logs error.message when the write's token_events read hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s2", '{"entrypoint":"sdk-x"}');
      await insertHumanTurnBucket(store, "s2");
      await store.query("DROP TABLE token_events");
      const { log, logs } = collectLogs();

      await recomputeHeadlessTurnBuckets(prisma, log);

      const details = loggedDetails(
        logs,
        "headless turn-bucket recompute failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining("SQLITE_ERROR: no such table: token_events"),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("backfillSessionAnalytics: catch ternary over a real write failure", () => {
  it("logs error.message when the rollup write's agent_component_session_usage step hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s3", "{}");
      await store.query("DROP TABLE agent_component_session_usage");
      const { log, logs } = collectLogs();

      await backfillSessionAnalytics(prisma, log);

      const details = loggedDetails(
        logs,
        "session-analytics backfill failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining(
          "SQLITE_ERROR: no such table: agent_component_session_usage"
        ),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("recomputeHeadlessSessionAnalytics: catch ternary over a real write failure", () => {
  it("logs error.message when the rollup write's agent_component_session_usage step hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s4", '{"entrypoint":"sdk-x"}');
      await insertSessionAnalytics(store, "s4", { isHuman: 1 });
      await store.query("DROP TABLE agent_component_session_usage");
      const { log, logs } = collectLogs();

      await recomputeHeadlessSessionAnalytics(prisma, log);

      const details = loggedDetails(
        logs,
        "headless session-analytics recompute failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining(
          "SQLITE_ERROR: no such table: agent_component_session_usage"
        ),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("recomputeImportedAgentTurnAnalytics: catch ternary over a real write failure", () => {
  it("logs error.message when the rollup write's agent_component_session_usage step hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s5", '{"assistantMessages":5}');
      await insertSessionAnalytics(store, "s5", { agentTurns: 0 });
      await store.query("DROP TABLE agent_component_session_usage");
      const { log, logs } = collectLogs();

      await recomputeImportedAgentTurnAnalytics(prisma, log);

      const details = loggedDetails(
        logs,
        "imported agent-turn recompute failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining(
          "SQLITE_ERROR: no such table: agent_component_session_usage"
        ),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("recomputeLegacySessionAnalyticsCost: catch ternary over a real write failure", () => {
  it("logs error.message when the rollup write's agent_component_session_usage step hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s6", "{}");
      await insertSessionAnalytics(store, "s6", { estCost: 0 });
      await store.query("DROP TABLE agent_component_session_usage");
      const { log, logs } = collectLogs();

      await recomputeLegacySessionAnalyticsCost(prisma, log);

      const details = loggedDetails(
        logs,
        "legacy analytics cost recompute failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining(
          "SQLITE_ERROR: no such table: agent_component_session_usage"
        ),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});

describe("recomputeLegacyMessageAgentTurnBuckets: derives-nothing filter and catch ternary", () => {
  it("skips a candidate whose messages derive zero turn buckets (does not count it as done)", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s7", '{"messages":[{}]}');
      const { log, logs } = collectLogs();

      await recomputeLegacyMessageAgentTurnBuckets(prisma, log);

      expect(logs).toEqual([]);
      const rows = await store.query(
        "SELECT session_id FROM session_turn_bucket WHERE session_id = $1",
        ["s7"]
      );
      expect(rows.rows.length).toBe(0);
    } finally {
      await close();
    }
  });

  it("does not touch an existing stored bucket when the current derivation is empty (never treats empty as delete)", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(store, "s9", '{"messages":[{}]}');
      await insertHumanTurnBucket(store, "s9");
      const { log, logs } = collectLogs();

      await recomputeLegacyMessageAgentTurnBuckets(prisma, log);

      expect(logs).toEqual([]);
      const rows = await store.query<{ turn_kind: string }>(
        "SELECT turn_kind FROM session_turn_bucket WHERE session_id = $1",
        ["s9"]
      );
      expect(rows.rows).toEqual([{ turn_kind: "human" }]);
    } finally {
      await close();
    }
  });

  it("logs error.message when the write's rebuild step hits a dropped table", async () => {
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await insertSession(
        store,
        "s8",
        '{"messages":[{"role":"human","timestamp":"2025-06-01T00:00:00Z"}]}'
      );
      await store.query("DROP TABLE session_turn_bucket");
      const { log, logs } = collectLogs();

      await recomputeLegacyMessageAgentTurnBuckets(prisma, log);

      const details = loggedDetails(
        logs,
        "legacy-message agent turn-bucket recompute failed for 1 session(s): "
      );
      expect(details).toEqual([
        expect.stringContaining(
          "SQLITE_ERROR: no such table: session_turn_bucket"
        ),
      ]);
      expect(details[0]).not.toMatch(ERROR_CLASS_PREFIX);
    } finally {
      await close();
    }
  });
});
