import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import { normalizeClaudeCodeOtelExport } from "../src/main/otel/claude-code-otel-normalizer.js";
import {
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import { ClaudeCodeOtelSpanName } from "../src/main/otel/claude-code-otel-trace-signals.js";
import {
  CONTENT_SENTINEL,
  claudeTraceExportOf,
  encodeAttributes,
  encodeSpans,
  MODEL,
  type OtlpAttributeValue,
  openTestDatabase,
  postOtlp,
  SESSION_ID,
  seedSession,
  selectRows,
  startWiredReceiver,
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const SPAN_AT = "2026-06-18T19:00:51.000Z";
const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN_ID = "00f067aa0ba902b7";
const PARENT_SPAN_ID = "0102030405060708";
const OTHER_SPAN_ID = "a1b2c3d4e5f60718";
const TTFT_MS = 412;
const STOP_REASON = "tool_use";
const FINISH_REASONS = ["tool_use", "end_turn"];
const TOOL_SPAN_NAME = "claude_code.tool";
const STATUS_CODE_ERROR = 2;

test("ISS-7352 item D: an llm_request span persists ttft_ms, stop_reason and finish reasons", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/traces",
        encodeSpans([llmRequestSpan({})])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.LlmRequest);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.session_id, SESSION_ID);
    assert.equal(row.trace_id, TRACE_ID);
    assert.equal(row.span_id, SPAN_ID);
    assert.equal(row.parent_span_id, PARENT_SPAN_ID);
    assert.equal(row.started_at, SPAN_AT);
    assert.equal(Number(row.ttft_ms), TTFT_MS);
    assert.equal(row.stop_reason, STOP_REASON);
    assert.equal(row.finish_reasons, FINISH_REASONS.join(","));
    assert.equal(Number(row.response_has_tool_call), 1);
    assert.equal(Number(row.attempt), 2);
    assert.equal(Number(row.status_code), 200);
    assert.equal(Number(row.input_tokens), 1200);
    assert.equal(Number(row.output_tokens), 340);
    assert.equal(row.model, MODEL);
    assert.equal(row.request_id, "req_01ABC");
    assert.equal(row.workflow_run_id, "wf_01JAAA");
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: two spans under one span id with different ttft are refused, not overwritten", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(
      encodeSpans([llmRequestSpan({}), llmRequestSpan({ ttftMs: 999 })])
    )
  );

  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 1);
  const signal = result.signals[0];
  assert.equal(signal.type, ClaudeCodeOtelSignalType.LlmRequest);
  assert.equal(
    signal.type === ClaudeCodeOtelSignalType.LlmRequest
      ? signal.ttftMs
      : undefined,
    TTFT_MS
  );
});

test("ISS-7352 item D: two spans with different span ids are two rows", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/traces",
        encodeSpans([
          llmRequestSpan({}),
          llmRequestSpan({ spanId: OTHER_SPAN_ID, ttftMs: 999 }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.LlmRequest);
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((each) => Number(each.ttft_ms)).sort((a, b) => a - b),
      [TTFT_MS, 999]
    );
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: a corrupt ttft_ms fails the whole span rather than storing the rest", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(encodeSpans([llmRequestSpan({ ttftMs: -1 })]))
  );

  assert.equal(result.signals.length, 0);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item D: a malformed stop_reason fails the whole span rather than storing the rest", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(encodeSpans([llmRequestSpan({ stopReason: 7 })]))
  );

  assert.equal(result.signals.length, 0);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item D: a blank optional string is absent, not malformed", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(encodeSpans([llmRequestSpan({ stopReason: "" })]))
  );

  assert.equal(result.unusable, 0);
  assert.equal(result.signals.length, 1);
  const signal = result.signals[0];
  assert.equal(signal.type, ClaudeCodeOtelSignalType.LlmRequest);
  assert.equal("stopReason" in signal, false);
});

test("ISS-7352 item D: an empty finish_reasons list is absent, not malformed", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(encodeSpans([llmRequestSpan({ finishReasons: [] })]))
  );

  assert.equal(result.unusable, 0);
  assert.equal(result.signals.length, 1);
  const signal = result.signals[0];
  assert.equal(signal.type, ClaudeCodeOtelSignalType.LlmRequest);
  assert.equal("finishReasons" in signal, false);
});

test("ISS-7352 item D: a blank finish_reasons member fails the whole span", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(
      encodeSpans([llmRequestSpan({ finishReasons: ["tool_use", ""] })])
    )
  );

  assert.equal(result.signals.length, 0);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item D: a later export under the same span id preserves the stored row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled, summaries } = await startWiredReceiver(db);
    try {
      const first = await postOtlp(
        port,
        "/v1/traces",
        encodeSpans([llmRequestSpan({})])
      );
      assert.equal(first.status, 200);
      await settled(1);

      const conflicting = await postOtlp(
        port,
        "/v1/traces",
        encodeSpans([llmRequestSpan({ ttftMs: 999 })])
      );
      assert.equal(conflicting.status, 200);
      await settled(2);

      const retry = await postOtlp(
        port,
        "/v1/traces",
        encodeSpans([llmRequestSpan({})])
      );
      assert.equal(retry.status, 200);
      await settled(3);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.LlmRequest);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].ttft_ms), TTFT_MS);
    assert.equal(rows[0].stop_reason, STOP_REASON);
    assert.deepEqual(summaries(), [
      { accepted: 1, rejected: 0 },
      { accepted: 0, rejected: 1 },
      { accepted: 1, rejected: 0 },
    ]);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: span content and unclaimed sibling spans never reach a signal", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(
      encodeSpans([
        {
          name: TOOL_SPAN_NAME,
          traceId: Buffer.from(TRACE_ID, "hex"),
          spanId: Buffer.from(OTHER_SPAN_ID, "hex"),
          startTimeUnixNano: unixNano(SPAN_AT),
          attributes: encodeAttributes({
            "session.id": SESSION_ID,
            full_command: CONTENT_SENTINEL,
            file_path: CONTENT_SENTINEL,
          }),
        },
        {
          ...llmRequestSpan({}),
          status: { code: STATUS_CODE_ERROR, message: CONTENT_SENTINEL },
        },
      ])
    )
  );

  assert.equal(result.signals.length, 1);
  assert.equal(
    JSON.stringify(result.signals).includes(CONTENT_SENTINEL),
    false
  );
  assert.equal(result.unusable, 0);
});

test("ISS-7352 item D: colliding spans disagreeing on finish_reasons are counted", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(
      encodeSpans([
        llmRequestSpan({}),
        llmRequestSpan({ finishReasons: ["max_tokens"] }),
      ])
    )
  );

  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item D: an identical repeat of one span is collapsed uncounted", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeTraceExportOf(encodeSpans([llmRequestSpan({}), llmRequestSpan({})]))
  );

  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 0);
});

function llmRequestSpan(options: {
  ttftMs?: number;
  spanId?: string;
  finishReasons?: readonly string[];
  stopReason?: OtlpAttributeValue;
}): object {
  const attributes: Record<string, OtlpAttributeValue> = {
    [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
    [ClaudeCodeOtelAttributeKey.Model]: MODEL,
    [ClaudeCodeOtelAttributeKey.TtftMs]: options.ttftMs ?? TTFT_MS,
    [ClaudeCodeOtelAttributeKey.DurationMs]: 2500,
    [ClaudeCodeOtelAttributeKey.StopReason]: options.stopReason ?? STOP_REASON,
    [ClaudeCodeOtelAttributeKey.ResponseHasToolCall]: true,
    [ClaudeCodeOtelAttributeKey.Attempt]: 2,
    [ClaudeCodeOtelAttributeKey.Success]: true,
    [ClaudeCodeOtelAttributeKey.StatusCode]: 200,
    [ClaudeCodeOtelAttributeKey.InputTokens]: 1200,
    [ClaudeCodeOtelAttributeKey.OutputTokens]: 340,
    [ClaudeCodeOtelAttributeKey.RequestId]: "req_01ABC",
    [ClaudeCodeOtelAttributeKey.WorkflowRunId]: "wf_01JAAA",
  };
  return {
    name: ClaudeCodeOtelSpanName.LlmRequest,
    traceId: Buffer.from(TRACE_ID, "hex"),
    spanId: Buffer.from(options.spanId ?? SPAN_ID, "hex"),
    parentSpanId: Buffer.from(PARENT_SPAN_ID, "hex"),
    startTimeUnixNano: unixNano(SPAN_AT),
    attributes: [
      ...encodeAttributes(attributes),
      {
        key: ClaudeCodeOtelAttributeKey.FinishReasons,
        value: {
          arrayValue: {
            values: (options.finishReasons ?? FINISH_REASONS).map((reason) => ({
              stringValue: reason,
            })),
          },
        },
      },
    ],
  };
}

const BETA_SPAN_WIRE_KEYS = {
  TtftMs: "ttft_ms",
  StopReason: "stop_reason",
  FinishReasons: "gen_ai.response.finish_reasons",
  ResponseHasToolCall: "response.has_tool_call",
  RequestModel: "gen_ai.request.model",
  RequestContext: "llm_request.context",
  ResponseId: "gen_ai.response.id",
  AgentId: "agent_id",
  ParentAgentId: "parent_agent_id",
  WorkflowRunId: "workflow.run_id",
  WorkflowName: "workflow.name",
} as const;

test("ISS-7352 item D: the beta span's attribute keys match the wire", () => {
  for (const [member, wireKey] of Object.entries(BETA_SPAN_WIRE_KEYS)) {
    assert.equal(
      ClaudeCodeOtelAttributeKey[member as keyof typeof BETA_SPAN_WIRE_KEYS],
      wireKey
    );
  }
});
