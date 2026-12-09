import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection.js";
import { test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import { emptyAttributionCache } from "./attribution-test-helpers.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-20T12:00:00.000Z";
const COMMAND_PATTERN = /ls -la/;
const OUTPUT_PATTERN = /total 8/;
const STRING_INPUT_PATTERN = /ls -la \/tmp/;
const ARRAY_INPUT_PATTERN = /ls/;

async function importAndProjectTools(
  sessionId: string,
  toolUses: Parameters<typeof makeSession>[0]["toolUses"]
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tool-detail-"));
  const db = await openTestDb(dir);
  try {
    await db.importer.importSession(
      makeSession({
        sessionId,
        startedAt: NOW,
        endedAt: "2026-07-20T12:05:00.000Z",
        toolUses,
      }),
      "claude"
    );

    const eventRows = await db.events.getBySession(sessionId);
    const toolEvent = eventRows.find((row) => row.toolName);
    if (!toolEvent) {
      throw new Error("expected a persisted tool event");
    }

    const [session] = await db.syncSource.loadSyncedSessions(
      [sessionId],
      emptyAttributionCache()
    );
    if (!session) {
      throw new Error("expected the session to hydrate");
    }

    const items = projectAgentSessionTurnItemsFromEvents({
      sessionId,
      harness: session.harness ?? "claude",
      primaryModel: session.model ?? null,
      humanActor: { name: "Me", color: "#64748B" },
      agents: session.agents,
      events: session.events,
      metadata: session.metadata,
    });
    const tools = items.find((item) => item.type === "tools");
    if (tools?.type !== "tools") {
      throw new Error("expected a tools turn");
    }
    return { db, dir, toolEvent, tools };
  } catch (error) {
    await db.close();
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

test("imported tool call carries non-empty input + result into the trace tool row (bug 019f881c)", async () => {
  const { db, dir, toolEvent, tools } = await importAndProjectTools(
    "tool-detail-e2e",
    [
      {
        name: "Bash",
        kind: "builtin",
        timestamp: NOW,
        input: { command: "ls -la", description: "list files" },
        output: "total 8\ndrwxr-xr-x  4 me  staff  128 ...",
      },
    ]
  );
  try {
    const data = JSON.parse(toolEvent.data ?? "{}") as Record<string, unknown>;
    assert.ok(data.tool_input, "persisted data.tool_input is present");
    assert.ok(data.tool_response, "persisted data.tool_response is present");
    const toolInput = data.tool_input as Record<string, unknown>;
    assert.equal(toolInput.command, "ls -la");
    assert.equal(
      data.command,
      undefined,
      "raw input is not double-persisted to a flat top-level key"
    );

    const [bash] = tools.items;
    assert.equal(bash?.label, "Bash");
    assert.ok(bash?.input, "tool row carries non-empty input");
    assert.match(bash?.input ?? "", COMMAND_PATTERN);
    assert.ok(bash?.output, "tool row carries non-empty output");
    assert.match(bash?.output ?? "", OUTPUT_PATTERN);
    assert.ok(bash?.id, "a detail-bearing row gets a stable id");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("imported STRING-shaped tool input still reaches the trace tool row (bug 019f881c)", async () => {
  const { db, dir, toolEvent, tools } = await importAndProjectTools(
    "tool-detail-string-input",
    [
      {
        name: "Bash",
        kind: "builtin",
        timestamp: NOW,
        input: "ls -la /tmp",
        output: "total 8\ndrwxr-xr-x  4 me  staff  128 ...",
      },
    ]
  );
  try {
    const data = JSON.parse(toolEvent.data ?? "{}") as Record<string, unknown>;
    assert.equal(data.tool_input, "ls -la /tmp");

    const [bash] = tools.items;
    assert.equal(bash?.label, "Bash");
    assert.ok(
      bash?.input,
      "a string-shaped tool input still yields a non-empty trace input"
    );
    assert.match(bash?.input ?? "", STRING_INPUT_PATTERN);
    assert.ok(bash?.output, "the tool row still carries its captured output");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("imported ARRAY-shaped tool input still reaches the trace tool row (bug 019f881c)", async () => {
  const { db, dir, toolEvent, tools } = await importAndProjectTools(
    "tool-detail-array-input",
    [
      {
        name: "Bash",
        kind: "builtin",
        timestamp: NOW,
        input: ["ls", "-la", "/tmp"],
        output: "total 8",
      },
    ]
  );
  try {
    const data = JSON.parse(toolEvent.data ?? "{}") as Record<string, unknown>;
    assert.ok(
      Array.isArray(data.tool_input),
      "array input is carried under tool_input"
    );

    const [bash] = tools.items;
    assert.ok(
      bash?.input,
      "an array-shaped tool input still yields a non-empty trace input"
    );
    assert.match(bash?.input ?? "", ARRAY_INPUT_PATTERN);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("imported tool error is preserved as an errored trace tool row (bug 019f881c)", async () => {
  const { db, dir, toolEvent, tools } = await importAndProjectTools(
    "tool-detail-error",
    [
      {
        name: "Bash",
        kind: "builtin",
        timestamp: NOW,
        input: { command: "false" },
        output: "command failed",
        isError: true,
      },
    ]
  );
  try {
    const data = JSON.parse(toolEvent.data ?? "{}") as Record<string, unknown>;
    assert.equal(data.isError, true, "persisted data.isError is set");

    const [bash] = tools.items;
    assert.equal(bash?.err, true, "the tool row is flagged as an error");
    assert.ok(bash?.output, "an errored row still carries its captured output");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("imported successful completion preserves explicit false and result time", async () => {
  const resultTimestamp = "2026-06-07T12:00:01.000Z";
  const { db, dir, toolEvent } = await importAndProjectTools(
    "tool-detail-success-completion",
    [
      {
        name: "Read",
        kind: "builtin",
        timestamp: NOW,
        input: { file_path: "src/index.ts" },
        output: "contents",
        resultTimestamp,
      },
    ]
  );
  try {
    const data = JSON.parse(toolEvent.data ?? "{}") as Record<string, unknown>;
    assert.equal(data.isError, false);
    assert.equal(data.resultTimestamp, resultTimestamp);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
