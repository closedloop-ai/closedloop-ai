import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import { ClaudeCodeOtelEventName } from "../src/main/otel/claude-code-otel-log-signals.js";
import { normalizeClaudeCodeOtelExport } from "../src/main/otel/claude-code-otel-normalizer.js";
import { ClaudeCodeOtelTableName } from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  claudeLogExportOf,
  encodeAttributes,
  encodeLogRecords,
  MODEL,
  openTestDatabase,
  postOtlp,
  SESSION_ID,
  seedSession,
  selectRows,
  startWiredReceiver,
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const DECISION_AT = "2026-06-18T19:00:07.000Z";
const ERROR_AT = "2026-06-18T19:00:11.000Z";
const REQUEST_AT = "2026-06-18T19:00:17.000Z";
const REQUEST_DURATION_MS = 1000;
const MODE_CHANGE_AT = "2026-06-18T19:00:21.000Z";
const MCP_AT = "2026-06-18T19:00:23.000Z";
const AUTH_AT = "2026-06-18T19:00:25.000Z";
const PLUGIN_AT = "2026-06-18T19:00:27.000Z";
const TOOL_RESULT_AT = "2026-06-18T19:00:29.000Z";
const PROMPT_ID = "cc7f1b2a-0000-4000-8000-00000000000a";
const OTHER_PROMPT_ID = "cc7f1b2a-0000-4000-8000-00000000000b";
const MESSAGE_UUID = "7a1c9f00-0000-4000-8000-00000000000c";
const WORKFLOW_RUN_ID = "run_01HZY";
const WORKFLOW_NAME = "nightly-review";

test("ISS-7481: two decisions proved distinct by tool_use_id are COUNTED, not silently merged", () => {
  const differing = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        toolDecisionRecord({ toolUseId: "toolu_01AAA" }),
        toolDecisionRecord({ toolUseId: "toolu_01BBB" }),
      ])
    )
  );
  assert.equal(differing.unusable, 1);
  assert.equal(differing.signals.length, 1);

  const repeated = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        toolDecisionRecord({ toolUseId: "toolu_01AAA" }),
        toolDecisionRecord({ toolUseId: "toolu_01AAA" }),
      ])
    )
  );
  assert.equal(repeated.unusable, 0);
  assert.equal(repeated.signals.length, 1);
});

test("ISS-7352 item F: two failures from different prompts at one instant are COUNTED, not swallowed", () => {
  const differing = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiErrorRecord(PROMPT_ID),
        apiErrorRecord(OTHER_PROMPT_ID),
      ])
    )
  );
  assert.equal(differing.unusable, 1);
  assert.equal(differing.signals.length, 1);

  const repeated = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([apiErrorRecord(PROMPT_ID), apiErrorRecord(PROMPT_ID)])
    )
  );
  assert.equal(repeated.unusable, 0);
  assert.equal(repeated.signals.length, 1);
});

test("ISS-7352 item F: two api_requests proved distinct by request_id are COUNTED, not swallowed", () => {
  const differing = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord("req_01AAA"),
        apiRequestRecord("req_01BBB"),
      ])
    )
  );
  assert.equal(differing.unusable, 1);
  assert.equal(differing.signals.length, 1);

  const repeated = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord("req_01AAA"),
        apiRequestRecord("req_01AAA"),
      ])
    )
  );
  assert.equal(repeated.unusable, 0);
  assert.equal(repeated.signals.length, 1);
});

test("ISS-7352 item F: an event's join keys reach its persisted row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          toolDecisionRecord({
            toolUseId: "toolu_01AAA",
            correlated: true,
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PermissionEvent);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.tool_use_id, "toolu_01AAA");
    assert.equal(row?.prompt_id, PROMPT_ID);
    assert.equal(row?.message_uuid, MESSAGE_UUID);
    assert.equal(row?.workflow_run_id, WORKFLOW_RUN_ID);
    assert.equal(row?.workflow_name, WORKFLOW_NAME);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: an absent join key is stored NULL, never an invented value", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([toolDecisionRecord({ toolUseId: "toolu_01AAA" })])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PermissionEvent);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.tool_use_id, "toolu_01AAA");
    assert.equal(row?.prompt_id, null);
    assert.equal(row?.message_uuid, null);
    assert.equal(row?.workflow_run_id, null);
    assert.equal(row?.workflow_name, null);
  } finally {
    await cleanup();
  }
});

test("ISS-7481: the collision guard is per-export, and says so", () => {
  const first = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([toolDecisionRecord({ toolUseId: "toolu_01AAA" })])
    )
  );
  const second = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([toolDecisionRecord({ toolUseId: "toolu_01BBB" })])
    )
  );

  assert.equal(first.unusable, 0);
  assert.equal(second.unusable, 0);
  assert.equal(first.signals.length, 1);
  assert.equal(second.signals.length, 1);

  const firstDecision = first.signals[0];
  const secondDecision = second.signals[0];
  if (!(firstDecision && "observedAt" in firstDecision)) {
    assert.fail("the first export did not yield a timestamped decision");
  }
  if (!(secondDecision && "observedAt" in secondDecision)) {
    assert.fail("the second export did not yield a timestamped decision");
  }
  assert.equal(firstDecision.observedAt, secondDecision.observedAt);
});

test("ISS-7352 item F: every record in the mixed export normalizes", () => {
  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeLogRecords(mixedCorrelatedExport()))
  );

  assert.equal(normalized.unusable, 0);
  assert.equal(normalized.signals.length, 8);
  for (const signal of normalized.signals) {
    if (!("promptId" in signal)) {
      assert.fail(`${signal.type} carries no event correlation`);
    }
    assert.equal(signal.promptId, PROMPT_ID);
    assert.equal(signal.messageUuid, MESSAGE_UUID);
    assert.equal(signal.workflowRunId, WORKFLOW_RUN_ID);
    assert.equal(signal.workflowName, WORKFLOW_NAME);
  }
});

function mixedCorrelatedExport() {
  return [
    toolDecisionRecord({ toolUseId: "toolu_01MIX", correlated: true }),
    correlatedApiRequestRecord(),
    correlatedApiErrorRecord(),
    permissionModeChangeRecord(),
    mcpServerConnectionRecord(),
    authEventRecord(),
    pluginEventRecord(),
    toolResultRecord(),
  ];
}

function correlatedApiRequestRecord() {
  return {
    timeUnixNano: unixNano(REQUEST_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ApiRequest,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: REQUEST_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      [ClaudeCodeOtelAttributeKey.CostUsd]: 1.25,
      [ClaudeCodeOtelAttributeKey.DurationMs]: REQUEST_DURATION_MS,
      [ClaudeCodeOtelAttributeKey.RequestId]: "req_01MIX",
      ...correlationAttributes(),
    }),
  };
}

test("ISS-7352 item F: every event table persists the join keys", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords(mixedCorrelatedExport())
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    for (const table of [
      ClaudeCodeOtelTableName.PermissionEvent,
      ClaudeCodeOtelTableName.ApiRequest,
      ClaudeCodeOtelTableName.ErrorEvent,
      ClaudeCodeOtelTableName.PermissionModeChange,
      ClaudeCodeOtelTableName.McpServerConnection,
      ClaudeCodeOtelTableName.AuthEvent,
      ClaudeCodeOtelTableName.PluginEvent,
      ClaudeCodeOtelTableName.ToolResult,
    ]) {
      const rows = await selectRows(db, table);
      assert.equal(rows.length, 1, `${table}: expected exactly one row`);
      const row = rows[0];
      assert.equal(row?.prompt_id, PROMPT_ID, `${table}: prompt_id`);
      assert.equal(row?.message_uuid, MESSAGE_UUID, `${table}: message_uuid`);
      assert.equal(
        row?.workflow_run_id,
        WORKFLOW_RUN_ID,
        `${table}: workflow_run_id`
      );
      assert.equal(
        row?.workflow_name,
        WORKFLOW_NAME,
        `${table}: workflow_name`
      );
    }
  } finally {
    await cleanup();
  }
});

function correlationAttributes() {
  return {
    [ClaudeCodeOtelAttributeKey.PromptId]: PROMPT_ID,
    [ClaudeCodeOtelAttributeKey.MessageUuid]: MESSAGE_UUID,
    [ClaudeCodeOtelAttributeKey.WorkflowRunId]: WORKFLOW_RUN_ID,
    [ClaudeCodeOtelAttributeKey.WorkflowName]: WORKFLOW_NAME,
  };
}

function correlatedApiErrorRecord() {
  return {
    timeUnixNano: unixNano(ERROR_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.ApiError,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: ERROR_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.ErrorCategory]: "overloaded",
      ...correlationAttributes(),
    }),
  };
}

function permissionModeChangeRecord() {
  return {
    timeUnixNano: unixNano(MODE_CHANGE_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.PermissionModeChanged,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: MODE_CHANGE_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.FromMode]: "default",
      [ClaudeCodeOtelAttributeKey.ToMode]: "acceptEdits",
      ...correlationAttributes(),
    }),
  };
}

function mcpServerConnectionRecord() {
  return {
    timeUnixNano: unixNano(MCP_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.McpServerConnection,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: MCP_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Status]: "connected",
      ...correlationAttributes(),
    }),
  };
}

function authEventRecord() {
  return {
    timeUnixNano: unixNano(AUTH_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.Auth,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: AUTH_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Action]: "login",
      ...correlationAttributes(),
    }),
  };
}

function pluginEventRecord() {
  return {
    timeUnixNano: unixNano(PLUGIN_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.PluginLoaded,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: PLUGIN_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      ...correlationAttributes(),
    }),
  };
}

function toolResultRecord() {
  return {
    timeUnixNano: unixNano(TOOL_RESULT_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ToolResult,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: TOOL_RESULT_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.ToolName]: "Read",
      [ClaudeCodeOtelAttributeKey.Success]: true,
      [ClaudeCodeOtelAttributeKey.ToolInputSizeBytes]: 128,
      [ClaudeCodeOtelAttributeKey.ToolResultSizeBytes]: 512,
      ...correlationAttributes(),
    }),
  };
}

function toolDecisionRecord(options: {
  toolUseId: string;
  correlated?: boolean;
}) {
  return {
    timeUnixNano: unixNano(DECISION_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ToolDecision,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: DECISION_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.ToolName]: "Read",
      [ClaudeCodeOtelAttributeKey.Decision]: "accept",
      [ClaudeCodeOtelAttributeKey.Source]: "config",
      [ClaudeCodeOtelAttributeKey.ToolUseId]: options.toolUseId,
      ...(options.correlated
        ? {
            [ClaudeCodeOtelAttributeKey.PromptId]: PROMPT_ID,
            [ClaudeCodeOtelAttributeKey.MessageUuid]: MESSAGE_UUID,
            [ClaudeCodeOtelAttributeKey.WorkflowRunId]: WORKFLOW_RUN_ID,
            [ClaudeCodeOtelAttributeKey.WorkflowName]: WORKFLOW_NAME,
          }
        : {}),
    }),
  };
}

function apiErrorRecord(promptId: string) {
  return {
    timeUnixNano: unixNano(ERROR_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.ApiError,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: ERROR_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.ErrorCategory]: "overloaded",
      [ClaudeCodeOtelAttributeKey.PromptId]: promptId,
    }),
  };
}

function apiRequestRecord(requestId: string) {
  return {
    timeUnixNano: unixNano(REQUEST_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ApiRequest,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: REQUEST_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      [ClaudeCodeOtelAttributeKey.CostUsd]: 1.25,
      [ClaudeCodeOtelAttributeKey.DurationMs]: REQUEST_DURATION_MS,
      [ClaudeCodeOtelAttributeKey.RequestId]: requestId,
    }),
  };
}
