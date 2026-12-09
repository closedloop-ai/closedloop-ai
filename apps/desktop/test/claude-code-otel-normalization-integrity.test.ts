import assert from "node:assert/strict";
import { MAX_AUTHORITATIVE_COST_USD } from "@repo/api/src/constants";
import { OtlpExportKind } from "@repo/shared-platform/otlp/proto-descriptor";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import {
  ClaudeCodeOtelEventName,
  ClaudeCodeToolDecision,
} from "../src/main/otel/claude-code-otel-log-signals.js";
import {
  ClaudeCodeOtelMetricName,
  normalizeClaudeCodeOtelExport,
  OtlpAggregationTemporality,
} from "../src/main/otel/claude-code-otel-normalizer.js";
import {
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
  ClaudeCodePermissionDecision,
  ClaudeCodePermissionSource,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  type NormalizedOtlpExport,
  OtlpHarness,
} from "../src/main/telemetry/otlp-http-receiver.js";
import {
  API_REQUEST_AT,
  API_REQUEST_STARTED_AT,
  apiRequestAttributesFor,
  COST_OBSERVED_AT,
  claudeLogExportOf,
  countRows,
  decodePayload,
  encodeAttributes,
  encodeLogRecords,
  encodePayload,
  MODEL,
  type OtlpAttributeValue,
  openTestDatabase,
  postOtlp,
  resourceAttributes,
  SESSION_ID,
  seedSession,
  selectRows,
  startWiredReceiver,
  TOOL_DECISION_AT,
  TOOL_NAME,
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const FOREIGN_SERVICE_NAME = "some-other-cli";
const FOREIGN_MODEL = "not-a-claude-model";
const FIRST_COLLIDING_INPUT_TOKENS = 11;
const FIRST_COLLIDING_OUTPUT_TOKENS = 22;
const SECOND_COLLIDING_INPUT_TOKENS = 3300;
const SECOND_COLLIDING_OUTPUT_TOKENS = 4400;
const REPEATED_INPUT_TOKENS = 7;
const ZONELESS_STAMP_MODEL = "zoneless-stamp-model";
const OFFSET_STAMP_MODEL = "offset-stamp-model";
const ZONELESS_EVENT_TIMESTAMP = "2026-06-18T19:00:05.000";
const OFFSET_EVENT_TIMESTAMP = "2026-06-18T14:00:05.000-05:00";
const AMBIGUOUS_RECORD_AT = "2026-06-18T20:30:00.000Z";
const FALLBACK_STARTED_AT = "2026-06-18T20:29:57.500Z";

test("ISS-7352: a co-batched non-Claude resource is not persisted as Claude data", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeCoBatchedForeignAndClaudeLogs()
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const apiRows = await selectRows(db, ClaudeCodeOtelTableName.ApiRequest);
    assert.equal(apiRows.length, 1);
    assert.equal(apiRows[0]?.model, MODEL);
    assert.notEqual(apiRows[0]?.model, FOREIGN_MODEL);
  } finally {
    await cleanup();
  }
});

test("ISS-7352: colliding cost data points are summed, not overwritten", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCollidingCostDataPoints()
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.CostEvent);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.cost_usd), 1);
  } finally {
    await cleanup();
  }
});

test("ISS-7352: a corrupt cost data point is refused, not netted against a valid one", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(encodeCorruptCostDataPoints())
  );

  const costs = signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.CostUsage
  );
  assert.equal(costs.length, 1);
  assert.equal(costs[0]?.costUsd, 1);
  assert.equal(unusable, 2, "both corrupt points are reported, not absorbed");
});

test("ISS-7229: an unstorable cost point is refused, not summed into the session total", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(encodeUnstorableCostDataPoints())
  );

  const costs = signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.CostUsage
  );
  assert.equal(costs.length, 1);
  assert.equal(costs[0]?.costUsd, 1);
  assert.equal(unusable, 1, "the unstorable point is reported, not absorbed");
});

test("ISS-7229: a large but storable cost point is kept", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(encodeLargeStorableCostDataPoint())
  );

  const costs = signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.CostUsage
  );
  assert.equal(costs.length, 1);
  assert.equal(costs[0]?.costUsd, MAX_AUTHORITATIVE_COST_USD - 1);
  assert.equal(unusable, 0);
});

test("ISS-7352: colliding api_request records do not overwrite each other", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeCollidingApiRequests()
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ApiRequest);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.tokens_input), FIRST_COLLIDING_INPUT_TOKENS);
    assert.equal(Number(rows[0]?.tokens_output), FIRST_COLLIDING_OUTPUT_TOKENS);
  } finally {
    await cleanup();
  }
});

test("ISS-7352: a key collision is reported unusable, an identical repeat is not", () => {
  const differing = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeCollidingApiRequests())
  );
  assert.equal(
    differing.signals.filter(
      (signal) => signal.type === ClaudeCodeOtelSignalType.ApiRequest
    ).length,
    1
  );
  assert.equal(differing.unusable, 1, "the refused record is reported");

  const identical = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeRepeatedApiRequest())
  );
  assert.equal(
    identical.signals.filter(
      (signal) => signal.type === ClaudeCodeOtelSignalType.ApiRequest
    ).length,
    1
  );
  assert.equal(
    identical.unusable,
    0,
    "a harmless repeat is not a data problem"
  );
});

test("ISS-7352: colliding tool_decision records do not overwrite each other", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeCollidingToolDecisions()
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PermissionEvent);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.decision, ClaudeCodePermissionDecision.Allow);
    assert.equal(rows[0]?.source, ClaudeCodePermissionSource.Config);
  } finally {
    await cleanup();
  }
});

test("ISS-7352: a colliding tool_decision is reported unusable, an identical repeat is not", () => {
  const differing = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeCollidingToolDecisions())
  );
  assert.equal(
    differing.signals.filter(
      (signal) => signal.type === ClaudeCodeOtelSignalType.PermissionDecision
    ).length,
    1
  );
  assert.equal(differing.unusable, 1, "the refused decision is reported");

  const repeated = toolDecisionRecord(ClaudeCodeToolDecision.Accept);
  const identical = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeLogRecords([repeated, repeated]))
  );
  assert.equal(
    identical.signals.filter(
      (signal) => signal.type === ClaudeCodeOtelSignalType.PermissionDecision
    ).length,
    1
  );
  assert.equal(
    identical.unusable,
    0,
    "a harmless repeat is not a data problem"
  );
});

test("ISS-7352: a present-but-invalid token count drops its row instead of reading 0", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeInvalidTokenCountEvents())
  );

  const apiRequests = signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.ApiRequest
  );
  assert.equal(apiRequests.length, 1);
  assert.equal(apiRequests[0]?.model, MODEL);
  assert.equal(apiRequests[0]?.inputTokens, 0);
  assert.equal(apiRequests[0]?.outputTokens, 0);
  assert.equal(unusable, 3);
});

test("ISS-7352: an unrecognized permission source degrades instead of dropping the decision", () => {
  const { signals } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeFutureSourceToolDecision())
  );

  const decisions = signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.PermissionDecision
  );
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0]?.decision, ClaudeCodePermissionDecision.Deny);
  assert.equal(decisions[0]?.source, ClaudeCodePermissionSource.Unknown);
});

test("ISS-7352: a zone-less event.timestamp is refused, an offset one is trusted", () => {
  const { signals } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeAmbiguouslyStampedApiRequests())
  );

  const startedAtByModel = new Map(
    signals
      .filter((signal) => signal.type === ClaudeCodeOtelSignalType.ApiRequest)
      .map((signal) => [signal.model, signal.startedAt])
  );

  assert.equal(
    startedAtByModel.get(ZONELESS_STAMP_MODEL),
    FALLBACK_STARTED_AT,
    "a zone-less stamp falls back to timeUnixNano instead of being guessed"
  );
  assert.equal(
    startedAtByModel.get(OFFSET_STAMP_MODEL),
    API_REQUEST_STARTED_AT,
    "an explicit offset is unambiguous and is still trusted over timeUnixNano"
  );
});

test("ISS-7352: the db-host facade refuses a token_usage signal", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const before = await countRows(db, ClaudeCodeOtelTableName.CostEvent);
    const summary = await db.claudeCodeOtel.persistSignals([
      {
        type: ClaudeCodeOtelSignalType.TokenUsage,
        sessionId: SESSION_ID,
        model: MODEL,
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      } as unknown as Parameters<
        typeof db.claudeCodeOtel.persistSignals
      >[0][number],
    ]);

    assert.deepEqual(summary, { accepted: 0, rejected: 1 });
    assert.equal(
      await countRows(db, ClaudeCodeOtelTableName.CostEvent),
      before
    );
    const tokenRows = await db.tokenUsage.getBySession(SESSION_ID);
    assert.equal(tokenRows.length, 0, "transcript-owned totals are untouched");
  } finally {
    await cleanup();
  }
});

function encodeCoBatchedForeignAndClaudeLogs(): Buffer {
  return encodePayload(OtlpExportKind.Logs, {
    resourceLogs: [
      {
        resource: {
          attributes: encodeAttributes({
            "service.name": FOREIGN_SERVICE_NAME,
          }),
        },
        scopeLogs: [
          {
            logRecords: [
              {
                timeUnixNano: unixNano(API_REQUEST_AT),
                attributes: encodeAttributes(
                  apiRequestAttributesFor(FOREIGN_MODEL)
                ),
              },
            ],
          },
        ],
      },
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeLogs: [
          {
            logRecords: [
              {
                timeUnixNano: unixNano(API_REQUEST_AT),
                attributes: encodeAttributes(apiRequestAttributesFor(MODEL)),
              },
            ],
          },
        ],
      },
    ],
  });
}

function encodeCollidingCostDataPoints(): Buffer {
  const dataPoint = (cost: number, terminalType: string) => ({
    timeUnixNano: unixNano(COST_OBSERVED_AT),
    asDouble: cost,
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      "terminal.type": terminalType,
    }),
  });
  return encodePayload(OtlpExportKind.Metrics, {
    resourceMetrics: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeMetrics: [
          {
            metrics: [
              {
                name: ClaudeCodeOtelMetricName.CostUsage,
                sum: {
                  isMonotonic: true,
                  aggregationTemporality: OtlpAggregationTemporality.Delta,
                  dataPoints: [
                    dataPoint(0.25, "iTerm.app"),
                    dataPoint(0.75, "vscode"),
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

function encodeInvalidTokenCountEvents(): Buffer {
  const event = (
    model: string,
    counts: Record<string, OtlpAttributeValue>
  ) => ({
    timeUnixNano: unixNano(API_REQUEST_AT),
    attributes: encodeAttributes({
      ...apiRequestAttributesFor(model),
      ...counts,
    }),
  });
  return encodeLogRecords([
    event("fractional-count-model", {
      [ClaudeCodeOtelAttributeKey.InputTokens]: 1.5,
    }),
    event("negative-count-model", {
      [ClaudeCodeOtelAttributeKey.OutputTokens]: -5,
    }),
    event(MODEL, {}),
    {
      timeUnixNano: unixNano(API_REQUEST_AT),
      attributes: [
        ...encodeAttributes(apiRequestAttributesFor("empty-anyvalue-model")),
        { key: ClaudeCodeOtelAttributeKey.InputTokens, value: {} },
      ],
    },
  ]);
}

function encodeCorruptCostDataPoints(): Buffer {
  const dataPoint = (cost: number, querySource: string) => ({
    timeUnixNano: unixNano(COST_OBSERVED_AT),
    asDouble: cost,
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      query_source: querySource,
    }),
  });
  return encodePayload(OtlpExportKind.Metrics, {
    resourceMetrics: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeMetrics: [
          {
            metrics: [
              {
                name: ClaudeCodeOtelMetricName.CostUsage,
                sum: {
                  isMonotonic: true,
                  aggregationTemporality: OtlpAggregationTemporality.Delta,
                  dataPoints: [
                    dataPoint(1, "user"),
                    dataPoint(-0.4, "subagent"),
                    dataPoint(Number.NaN, "main"),
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

function encodeUnstorableCostDataPoints(): Buffer {
  return encodeCostDataPoints([
    [1, "user"],
    [1e100, "subagent"],
  ]);
}

function encodeLargeStorableCostDataPoint(): Buffer {
  return encodeCostDataPoints([[MAX_AUTHORITATIVE_COST_USD - 1, "user"]]);
}

function encodeCostDataPoints(points: [number, string][]): Buffer {
  return encodePayload(OtlpExportKind.Metrics, {
    resourceMetrics: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeMetrics: [
          {
            metrics: [
              {
                name: ClaudeCodeOtelMetricName.CostUsage,
                sum: {
                  isMonotonic: true,
                  aggregationTemporality: OtlpAggregationTemporality.Delta,
                  dataPoints: points.map(([cost, querySource]) => ({
                    timeUnixNano: unixNano(COST_OBSERVED_AT),
                    asDouble: cost,
                    attributes: encodeAttributes({
                      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
                      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
                      query_source: querySource,
                    }),
                  })),
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

function encodeCollidingApiRequests(): Buffer {
  return encodeLogRecords([
    apiRequestRecord(
      FIRST_COLLIDING_INPUT_TOKENS,
      FIRST_COLLIDING_OUTPUT_TOKENS
    ),
    apiRequestRecord(
      SECOND_COLLIDING_INPUT_TOKENS,
      SECOND_COLLIDING_OUTPUT_TOKENS
    ),
  ]);
}

function encodeRepeatedApiRequest(): Buffer {
  const record = apiRequestRecord(REPEATED_INPUT_TOKENS, REPEATED_INPUT_TOKENS);
  return encodeLogRecords([record, record]);
}

function apiRequestRecord(inputTokens: number, outputTokens: number): object {
  return {
    timeUnixNano: unixNano(API_REQUEST_AT),
    attributes: encodeAttributes({
      ...apiRequestAttributesFor(MODEL),
      [ClaudeCodeOtelAttributeKey.InputTokens]: inputTokens,
      [ClaudeCodeOtelAttributeKey.OutputTokens]: outputTokens,
    }),
  };
}

function encodeCollidingToolDecisions(): Buffer {
  return encodeLogRecords([
    toolDecisionRecord(ClaudeCodeToolDecision.Accept),
    toolDecisionRecord(ClaudeCodeToolDecision.Reject),
  ]);
}

function toolDecisionRecord(decision: ClaudeCodeToolDecision): object {
  return {
    timeUnixNano: unixNano(TOOL_DECISION_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ToolDecision,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: TOOL_DECISION_AT,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.ToolName]: TOOL_NAME,
      [ClaudeCodeOtelAttributeKey.Decision]: decision,
      [ClaudeCodeOtelAttributeKey.Source]: ClaudeCodePermissionSource.Config,
    }),
  };
}

function claudeMetricExportOf(body: Buffer): NormalizedOtlpExport {
  return {
    kind: OtlpExportKind.Metrics,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodePayload(OtlpExportKind.Metrics, body),
  };
}

function encodeFutureSourceToolDecision(): Buffer {
  return encodeLogRecords([
    {
      timeUnixNano: unixNano(TOOL_DECISION_AT),
      attributes: encodeAttributes({
        [ClaudeCodeOtelAttributeKey.EventName]:
          ClaudeCodeOtelEventName.ToolDecision,
        [ClaudeCodeOtelAttributeKey.EventTimestamp]: TOOL_DECISION_AT,
        [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
        [ClaudeCodeOtelAttributeKey.ToolName]: TOOL_NAME,
        [ClaudeCodeOtelAttributeKey.Decision]: ClaudeCodeToolDecision.Reject,
        [ClaudeCodeOtelAttributeKey.Source]: "sandbox_policy_from_the_future",
      }),
    },
  ]);
}

function encodeAmbiguouslyStampedApiRequests(): Buffer {
  const event = (model: string, stamp: string) => ({
    timeUnixNano: unixNano(AMBIGUOUS_RECORD_AT),
    attributes: encodeAttributes({
      ...apiRequestAttributesFor(model),
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: stamp,
    }),
  });
  return encodeLogRecords([
    event(ZONELESS_STAMP_MODEL, ZONELESS_EVENT_TIMESTAMP),
    event(OFFSET_STAMP_MODEL, OFFSET_EVENT_TIMESTAMP),
  ]);
}
