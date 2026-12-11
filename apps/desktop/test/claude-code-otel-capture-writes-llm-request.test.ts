import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createLlmRequestOperation } from "../src/main/otel/claude-code-otel-capture-writes.js";
import {
  type ClaudeCodeLlmRequestSignal,
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  openTestDatabase,
  SESSION_ID,
  type SqliteDb,
  seedSession,
  selectRows,
} from "./helpers/claude-code-otel-fixtures.js";

const NOW = "2026-06-18T19:30:00.000Z";
const STARTED_AT = "2026-06-18T19:00:02.500Z";

const OPTIONAL_COLUMNS = [
  "parent_span_id",
  "model",
  "query_source",
  "speed",
  "request_context",
  "duration_ms",
  "ttft_ms",
  "stop_reason",
  "finish_reasons",
  "response_has_tool_call",
  "attempt",
  "success",
  "status_code",
  "request_id",
  "client_request_id",
  "response_id",
  "agent_id",
  "parent_agent_id",
  "workflow_run_id",
  "workflow_name",
] as const;

async function withOtelDb(run: (db: SqliteDb) => Promise<void>): Promise<void> {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await run(db);
  } finally {
    await cleanup();
  }
}

function minimalEvent(
  overrides: Partial<ClaudeCodeLlmRequestSignal> = {}
): ClaudeCodeLlmRequestSignal {
  return {
    type: ClaudeCodeOtelSignalType.LlmRequest,
    sessionId: SESSION_ID,
    traceId: "trace-1",
    spanId: "span-1",
    startedAt: STARTED_AT,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    ...overrides,
  };
}

async function onlyRow(db: SqliteDb): Promise<Record<string, unknown>> {
  const rows = await selectRows(db, ClaudeCodeOtelTableName.LlmRequest);
  if (rows.length !== 1 || !rows[0]) {
    throw new Error(`expected one row, got ${rows.length}`);
  }
  return rows[0];
}

describe("createLlmRequestOperation", () => {
  it("writes NULL for every optional measured column a minimal span omits", async () => {
    await withOtelDb(async (db) => {
      const written = await db.prisma.write((client) =>
        createLlmRequestOperation(client, minimalEvent(), NOW)
      );
      assert.equal(written, 1);
      const row = await onlyRow(db);
      for (const column of OPTIONAL_COLUMNS) {
        assert.equal(row[column], null, column);
      }
      assert.equal(row.session_id, SESSION_ID);
      assert.equal(Number(row.input_tokens), 10);
      assert.equal(Number(row.output_tokens), 20);
    });
  });

  it("binds false booleans as 0 and keeps every supplied value", async () => {
    await withOtelDb(async (db) => {
      await db.prisma.write((client) =>
        createLlmRequestOperation(
          client,
          minimalEvent({
            parentSpanId: "parent-span",
            model: "claude-sonnet-4-5",
            querySource: "main",
            speed: "fast",
            requestContext: "ctx",
            durationMs: 900,
            ttftMs: 120,
            stopReason: "end_turn",
            finishReasons: "stop,length",
            responseHasToolCall: false,
            attempt: 2,
            success: false,
            statusCode: 529,
            requestId: "req-1",
            clientRequestId: "creq-1",
            responseId: "resp-1",
            agentId: "agent-1",
            parentAgentId: "agent-0",
            workflowRunId: "wf-run-1",
            workflowName: "wf",
          }),
          NOW
        )
      );
      const row = await onlyRow(db);
      assert.notEqual(row.response_has_tool_call, null);
      assert.notEqual(row.success, null);
      assert.equal(Number(row.response_has_tool_call), 0);
      assert.equal(Number(row.success), 0);
      assert.deepEqual(
        {
          parentSpanId: row.parent_span_id,
          model: row.model,
          querySource: row.query_source,
          speed: row.speed,
          requestContext: row.request_context,
          durationMs: Number(row.duration_ms),
          ttftMs: Number(row.ttft_ms),
          stopReason: row.stop_reason,
          finishReasons: row.finish_reasons,
          attempt: Number(row.attempt),
          statusCode: Number(row.status_code),
          requestId: row.request_id,
          clientRequestId: row.client_request_id,
          responseId: row.response_id,
          agentId: row.agent_id,
          parentAgentId: row.parent_agent_id,
          workflowRunId: row.workflow_run_id,
          workflowName: row.workflow_name,
        },
        {
          parentSpanId: "parent-span",
          model: "claude-sonnet-4-5",
          querySource: "main",
          speed: "fast",
          requestContext: "ctx",
          durationMs: 900,
          ttftMs: 120,
          stopReason: "end_turn",
          finishReasons: "stop,length",
          attempt: 2,
          statusCode: 529,
          requestId: "req-1",
          clientRequestId: "creq-1",
          responseId: "resp-1",
          agentId: "agent-1",
          parentAgentId: "agent-0",
          workflowRunId: "wf-run-1",
          workflowName: "wf",
        }
      );
    });
  });

  it("binds true booleans as 1", async () => {
    await withOtelDb(async (db) => {
      await db.prisma.write((client) =>
        createLlmRequestOperation(
          client,
          minimalEvent({ responseHasToolCall: true, success: true }),
          NOW
        )
      );
      const row = await onlyRow(db);
      assert.equal(Number(row.response_has_tool_call), 1);
      assert.equal(Number(row.success), 1);
    });
  });
});
