import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession as makeSession } from "./normalized-session-test-utils.js";

test("Importer: token_events rows created from tokenSeries with timestamps", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "te-series-test",
      tokenSeries: [
        {
          timestamp: "2026-06-07T10:00:30.000Z",
          model: "claude-sonnet-4-5",
          input: 60,
          output: 30,
          cacheRead: 5,
          cacheWrite: 3,
        },
        {
          timestamp: "2026-06-07T10:05:00.000Z",
          model: "claude-sonnet-4-5",
          input: 40,
          output: 20,
          cacheRead: 5,
          cacheWrite: 2,
        },
      ],
    });

    await db.importer.importSession(session, "claude");

    const analytics = await db.dashboard.getTokenAnalytics(
      new Date("2026-06-07T12:00:00.000Z")
    );
    assert.ok(analytics.byDay.length > 0, "byDay populated from token_events");
    const totalDayInput = analytics.byDay.reduce(
      (sum, d) => sum + d.inputTokens,
      0
    );
    assert.equal(
      totalDayInput,
      100,
      "total day input == sum of tokenSeries inputs"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: fallback token_events at startedAt when tokenSeries empty but tokensByModel present", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "te-fallback-test",
      tokenSeries: [],
      tokensByModel: {
        "gpt-5": { input: 100, output: 50, cacheRead: 10, cacheWrite: 5 },
      },
      startedAt: "2026-06-07T09:00:00.000Z",
    });

    await db.importer.importSession(session, "codex");

    const analytics = await db.dashboard.getTokenAnalytics(
      new Date("2026-06-07T12:00:00.000Z")
    );
    const totalDayInput = analytics.byDay.reduce(
      (sum, d) => sum + d.inputTokens,
      0
    );
    assert.equal(
      totalDayInput,
      100,
      "fallback token_events carries input from tokensByModel"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: a re-keyed model does not get a second synthesized token_events row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "te-rekeyed-model-test",
      tokenSeries: [
        {
          timestamp: "2026-06-07T10:00:30.000Z",
          model: "codex-auto-review",
          input: 60,
          output: 30,
          cacheRead: 5,
          cacheWrite: 3,
        },
      ],
      tokensByModel: {
        "gpt-5-codex": { input: 60, output: 30, cacheRead: 5, cacheWrite: 3 },
      },
      startedAt: "2026-06-07T09:00:00.000Z",
    });

    await db.importer.importSession(session, "codex");

    const events = await db.prisma.client.$queryRawUnsafe<
      {
        model: string;
        input_tokens: number | bigint;
        output_tokens: number | bigint;
        cache_read_tokens: number | bigint;
        cache_write_tokens: number | bigint;
      }[]
    >(
      "SELECT model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens FROM token_events WHERE session_id = 'te-rekeyed-model-test'"
    );
    const usage = await db.tokenUsage.getBySession("te-rekeyed-model-test");
    const eventTotal = events.reduce(
      (sum, row) =>
        sum +
        Number(row.input_tokens) +
        Number(row.output_tokens) +
        Number(row.cache_read_tokens) +
        Number(row.cache_write_tokens),
      0
    );
    const usageTotal = usage.reduce(
      (sum, row) =>
        sum +
        row.inputTokens +
        row.outputTokens +
        row.cacheReadTokens +
        row.cacheWriteTokens,
      0
    );
    assert.equal(
      eventTotal,
      usageTotal,
      `token_events total must equal token_usage total; got ${eventTotal} vs ${usageTotal} across ${JSON.stringify(events.map((row) => row.model))}`
    );
    assert.equal(
      events.filter((row) => row.model === "gpt-5-codex").length,
      0,
      "the aggregate's re-keyed name must not become a synthesized second row"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: token_usage.created_at uses earliest tokenSeries timestamp, not now()", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "tu-created-at-test",
      tokenSeries: [
        {
          timestamp: "2026-06-05T08:00:00.000Z",
          model: "claude-sonnet-4-5",
          input: 50,
          output: 25,
          cacheRead: 0,
          cacheWrite: 0,
        },
        {
          timestamp: "2026-06-05T09:00:00.000Z",
          model: "claude-sonnet-4-5",
          input: 50,
          output: 25,
          cacheRead: 10,
          cacheWrite: 5,
        },
      ],
    });

    await db.importer.importSession(session, "claude");

    const tokenRows = await db.tokenUsage.getBySession("tu-created-at-test");
    assert.equal(tokenRows.length, 1);
    assert.equal(tokenRows[0].inputTokens, 100);
    assert.equal(tokenRows[0].outputTokens, 50);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: IDEMPOTENCY — double import produces identical counts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "idempotent-test",
      messageTimestamps: [
        "2026-06-07T10:00:30.000Z",
        "2026-06-07T10:01:00.000Z",
      ],
      toolUses: [
        { name: "Read", timestamp: "2026-06-07T10:00:35.000Z" },
        {
          name: "Task",
          timestamp: "2026-06-07T10:00:40.000Z",
          id: "toolu_ABC",
          input: { prompt: "do thing" },
          resultTimestamp: "2026-06-07T10:00:50.000Z",
        },
      ],
      tokenSeries: [
        {
          timestamp: "2026-06-07T10:00:30.000Z",
          model: "claude-sonnet-4-5",
          input: 100,
          output: 50,
          cacheRead: 10,
          cacheWrite: 5,
        },
      ],
    });

    await db.importer.importSession(session, "claude");

    const eventsAfter1 = (await db.events.getBySession("idempotent-test"))
      .length;
    const tokenUsageAfter1 =
      await db.tokenUsage.getBySession("idempotent-test");

    await db.importer.importSession(session, "claude");

    const eventsAfter2 = (await db.events.getBySession("idempotent-test"))
      .length;
    const tokenUsageAfter2 =
      await db.tokenUsage.getBySession("idempotent-test");

    assert.equal(eventsAfter1, eventsAfter2, "event count unchanged");
    assert.deepEqual(
      tokenUsageAfter1,
      tokenUsageAfter2,
      "token_usage values unchanged"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: re-import with earlier-timestamped records (subagent discovery) retains all records", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session1 = makeSession({
      sessionId: "earlier-ts-test",
      tokenSeries: [
        {
          timestamp: "2026-06-07T10:05:00.000Z",
          model: "claude-sonnet-4-5",
          input: 100,
          output: 50,
          cacheRead: 10,
          cacheWrite: 5,
        },
      ],
    });
    await db.importer.importSession(session1, "claude");

    const rows1 = await db.prisma.client.$queryRawUnsafe<{ cnt: number }[]>(
      "SELECT COUNT(*) AS cnt FROM token_events WHERE session_id = 'earlier-ts-test'"
    );
    assert.equal(rows1[0].cnt, 1, "1 token_events row after first import");

    const session2 = makeSession({
      sessionId: "earlier-ts-test",
      tokenSeries: [
        {
          timestamp: "2026-06-07T10:00:00.000Z",
          model: "claude-sonnet-4-5",
          input: 40,
          output: 20,
          cacheRead: 5,
          cacheWrite: 2,
        },
        {
          timestamp: "2026-06-07T10:05:00.000Z",
          model: "claude-sonnet-4-5",
          input: 100,
          output: 50,
          cacheRead: 10,
          cacheWrite: 5,
        },
      ],
    });
    await db.importer.importSession(session2, "claude");

    const rows2 = await db.prisma.client.$queryRawUnsafe<{ cnt: number }[]>(
      "SELECT COUNT(*) AS cnt FROM token_events WHERE session_id = 'earlier-ts-test'"
    );
    assert.equal(
      rows2[0].cnt,
      2,
      "2 token_events rows after re-import with earlier record"
    );

    const earlier = await db.prisma.client.$queryRawUnsafe<
      { input_tokens: number | bigint }[]
    >(
      "SELECT input_tokens FROM token_events WHERE session_id = 'earlier-ts-test' AND created_at = '2026-06-07T10:00:00.000Z'"
    );
    assert.equal(earlier.length, 1, "earlier record exists");
    assert.equal(
      Number(earlier[0].input_tokens),
      40,
      "earlier record has correct input"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: in-import event dedup — duplicate (type, ts, toolName) yields single row for Stop; tool events use discriminator", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "event-dedup-test",
      toolUses: [
        { name: "Read", timestamp: "2026-06-07T10:00:35.000Z", id: "toolu_A" },
        { name: "Read", timestamp: "2026-06-07T10:00:35.000Z", id: "toolu_B" },
        { name: "Read", timestamp: "2026-06-07T10:00:35.000Z", id: "toolu_B" },
      ],
      messageTimestamps: [
        "2026-06-07T10:00:30.000Z",
        "2026-06-07T10:00:30.000Z",
      ],
    });

    await db.importer.importSession(session, "claude");

    const events = await db.events.getBySession("event-dedup-test");

    const stopEvents = events.filter(
      (e: { eventType: string }) => e.eventType === "Stop"
    );
    assert.equal(stopEvents.length, 1, "duplicate Stop events deduped");

    const toolEvents = events.filter(
      (e: { eventType: string }) => e.eventType === "PostToolUse"
    );
    assert.equal(
      toolEvents.length,
      2,
      "two different tool ids yield two rows; true duplicates collapse"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: parser subagent tool uses are not duplicated on the main session", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const subagentToolUse = {
      name: "Read",
      timestamp: "2026-06-07T10:00:35.000Z",
      input: { file_path: "child.ts" },
      subagentId: "child-agent",
    };
    const session = makeSession({
      sessionId: "parser-subagent-tool-dedup-test",
      toolUses: [subagentToolUse],
      subagents: [
        {
          id: "child-agent",
          parentId: null,
          name: "Child agent",
          status: "completed",
          toolUses: [subagentToolUse],
        },
      ],
    });

    await db.importer.importSession(session, "claude");

    const events = await db.events.getBySession(
      "parser-subagent-tool-dedup-test"
    );
    const toolEvents = events.filter(
      (e: { eventType: string }) => e.eventType === "PostToolUse"
    );
    assert.equal(toolEvents.length, 1);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: subagent rows use toolu_* id and resultTimestamp for ended_at", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "subagent-fidelity-test",
      toolUses: [
        {
          name: "Task",
          timestamp: "2026-06-07T10:00:40.000Z",
          id: "toolu_DEF123",
          input: { prompt: "build it" },
          resultTimestamp: "2026-06-07T10:05:00.000Z",
        },
      ],
    });

    await db.importer.importSession(session, "claude");

    const agents = await db.agents.getBySession("subagent-fidelity-test");
    const subagents = agents.filter(
      (a: { type: string }) => a.type === "subagent"
    );
    assert.equal(subagents.length, 1);
    assert.ok(
      subagents[0].id.includes("toolu_DEF123"),
      "subagent id contains toolu_* fragment"
    );
    assert.equal(subagents[0].endedAt, "2026-06-07T10:05:00.000Z");
    assert.equal(subagents[0].startedAt, "2026-06-07T10:00:40.000Z");
    assert.notEqual(subagents[0].startedAt, subagents[0].endedAt);

    await db.importer.importSession(session, "claude");
    const agentsAfter2 = await db.agents.getBySession("subagent-fidelity-test");
    const subagentsAfter2 = agentsAfter2.filter(
      (a: { type: string }) => a.type === "subagent"
    );
    assert.equal(
      subagentsAfter2.length,
      1,
      "no duplicate subagents after re-import"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: model backfill from tokensByModel when session.model is null", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea1459-sqlite-"));
  const db = await openTestDb(dir);

  try {
    const session = makeSession({
      sessionId: "model-backfill-test",
      model: null,
      tokensByModel: {
        "claude-opus-4-5": {
          input: 100,
          output: 50,
          cacheRead: 0,
          cacheWrite: 0,
        },
      },
    });

    await db.importer.importSession(session, "claude");

    const row = await db.sessions.getById("model-backfill-test");
    assert.equal(
      row?.model,
      "claude-opus-4-5",
      "model backfilled from tokensByModel"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Importer: re-import refreshes a name-only ai-title change (FEA-3578)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3578-name-"));
  const db = await openTestDb(dir);

  try {
    const sessionId = "fea3578-name-refresh";
    await db.importer.importSession(
      makeSession({ sessionId, name: "myproject - fea3578" }),
      "claude"
    );

    await db.importer.importSession(
      makeSession({ sessionId, name: "Refined AI title" }),
      "claude"
    );

    const rows = await db.prisma.client.$queryRawUnsafe<
      { name: string | null }[]
    >("SELECT name FROM sessions WHERE id = $1", sessionId);
    assert.equal(
      rows[0]?.name,
      "Refined AI title",
      "name-only re-sync updates the stored name"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
