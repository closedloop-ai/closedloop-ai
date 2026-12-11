import assert from "node:assert/strict";
import { OtlpExportKind } from "@repo/shared-platform/otlp/proto-descriptor";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import {
  ClaudeCodeAttributionAttributeKey,
  ClaudeCodeAttributionSource,
} from "../src/main/otel/claude-code-otel-attribution.js";
import { ClaudeCodeOtelEventName } from "../src/main/otel/claude-code-otel-log-signals.js";
import {
  ClaudeCodeOtelMetricName,
  normalizeClaudeCodeOtelExport,
  OtlpAggregationTemporality,
} from "../src/main/otel/claude-code-otel-normalizer.js";
import {
  ClaudeCodeErrorKind,
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import { OtlpHarness } from "../src/main/telemetry/otlp-http-receiver.js";
import {
  COST_OBSERVED_AT,
  claudeLogExportOf,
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
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const ERROR_AT = "2026-06-18T19:00:11.000Z";
const MODE_CHANGE_AT = "2026-06-18T19:00:13.000Z";
const AGENT_NAME = "design-critic";
const OTHER_AGENT_NAME = "test-engineer";
const REQUEST_ID = "req_01HZY";
const CLIENT_REQUEST_ID = "cli_01HZY";
const UNIT_SEPARATOR = "\u001f";

test("ISS-7352 item E: cost points differing only in agent.name stay SEPARATE attributed rows", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCostPoints([
          {
            costUsd: 0.25,
            attributes: {
              [ClaudeCodeAttributionAttributeKey.AgentName]: AGENT_NAME,
            },
          },
          {
            costUsd: 0.75,
            attributes: {
              [ClaudeCodeAttributionAttributeKey.AgentName]: OTHER_AGENT_NAME,
            },
          },
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.CostEvent);
    assert.equal(rows.length, 2);
    const byAgent = new Map(rows.map((row) => [row.agent_name as string, row]));
    assert.equal(Number(byAgent.get(AGENT_NAME)?.cost_usd), 0.25);
    assert.equal(Number(byAgent.get(OTHER_AGENT_NAME)?.cost_usd), 0.75);
    for (const row of rows) {
      assert.equal(
        row.attribution_source,
        ClaudeCodeAttributionSource.HarnessOtel
      );
      assert.notEqual(row.attribution_key, "");
    }
    assert.notEqual(rows[0]?.id, rows[1]?.id);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 step 3: an unattributed cost point records source 'none', not a populated-looking row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCostPoints([{ costUsd: 0.5, attributes: {} }])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.CostEvent);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.attribution_source, ClaudeCodeAttributionSource.None);
    assert.equal(rows[0]?.attribution_key, "");
    assert.equal(rows[0]?.agent_name, null);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item E: speed and effort fill columns WITHOUT splitting a series", () => {
  const { signals } = normalizeClaudeCodeOtelExport({
    kind: OtlpExportKind.Metrics,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodedCostPayload([
      {
        costUsd: 0.4,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: AGENT_NAME,
          [ClaudeCodeAttributionAttributeKey.Effort]: "low",
        },
      },
      {
        costUsd: 0.6,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: AGENT_NAME,
          [ClaudeCodeAttributionAttributeKey.Effort]: "high",
        },
      },
    ]),
  });

  assert.equal(signals.length, 1);
  const [signal] = signals;
  assert.equal(signal?.type, ClaudeCodeOtelSignalType.CostUsage);
  if (signal?.type !== ClaudeCodeOtelSignalType.CostUsage) {
    return;
  }
  assert.equal(signal.costUsd, 1);
  assert.equal(signal.agentName, AGENT_NAME);
});

test("ISS-7352 item A: an api_error is PERSISTED with its taxonomy", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          {
            timeUnixNano: unixNano(ERROR_AT),
            attributes: encodeAttributes({
              [ClaudeCodeOtelAttributeKey.EventName]:
                ClaudeCodeOtelEventName.ApiError,
              [ClaudeCodeOtelAttributeKey.EventTimestamp]: ERROR_AT,
              [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
              [ClaudeCodeOtelAttributeKey.Model]: MODEL,
              [ClaudeCodeOtelAttributeKey.StatusCode]: 529,
              [ClaudeCodeOtelAttributeKey.Attempt]: 2,
              [ClaudeCodeOtelAttributeKey.ErrorCategory]: "overloaded",
              [ClaudeCodeOtelAttributeKey.DurationMs]: 1200,
              [ClaudeCodeOtelAttributeKey.RequestId]: REQUEST_ID,
              [ClaudeCodeOtelAttributeKey.ClientRequestId]: CLIENT_REQUEST_ID,
            }),
          },
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ErrorEvent);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.error_kind, ClaudeCodeErrorKind.ApiError);
    assert.equal(rows[0]?.session_id, SESSION_ID);
    assert.equal(rows[0]?.observed_at, ERROR_AT);
    assert.equal(Number(rows[0]?.status_code), 529);
    assert.equal(Number(rows[0]?.attempt), 2);
    assert.equal(rows[0]?.error_category, "overloaded");
    assert.equal(Number(rows[0]?.duration_ms), 1200);
    assert.equal(rows[0]?.request_id, REQUEST_ID);
    assert.equal(rows[0]?.client_request_id, CLIENT_REQUEST_ID);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item A: an api_refusal keeps its category and explanation flags", () => {
  const { signals } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(ERROR_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.ApiRefusal,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.RefusalCategory]: "cyber",
            [ClaudeCodeOtelAttributeKey.ServerFallbackHop]: 1,
            [ClaudeCodeOtelAttributeKey.HasCategory]: true,
            [ClaudeCodeOtelAttributeKey.HasExplanation]: false,
          }),
        },
      ])
    )
  );

  assert.equal(signals.length, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.ErrorEvent) {
    assert.fail("expected an error_event signal");
    return;
  }
  assert.equal(signal.errorKind, ClaudeCodeErrorKind.ApiRefusal);
  assert.equal(signal.refusalCategory, "cyber");
  assert.equal(signal.serverFallbackHop, 1);
  assert.equal(signal.hasCategory, true);
  assert.equal(signal.hasExplanation, false);
});

test("ISS-7352 item A: an out-of-range status_code REFUSES the record rather than storing it", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(ERROR_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.ApiError,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.StatusCode]: 99_999,
          }),
        },
      ])
    )
  );

  assert.equal(signals.length, 0);
  assert.equal(unusable, 1);
});

test("ISS-7352 item A: an ABSENT taxonomy attribute still yields a row", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(ERROR_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.InternalError,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.ErrorName]: "TypeError",
            [ClaudeCodeOtelAttributeKey.ErrorCode]: "ERR_INVALID_STATE",
          }),
        },
      ])
    )
  );

  assert.equal(unusable, 0);
  assert.equal(signals.length, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.ErrorEvent) {
    assert.fail("expected an error_event signal");
    return;
  }
  assert.equal(signal.errorKind, ClaudeCodeErrorKind.InternalError);
  assert.equal(signal.errorName, "TypeError");
  assert.equal(signal.errorCode, "ERR_INVALID_STATE");
  assert.equal(signal.statusCode, undefined);
});

test("ISS-7352 item B: a permission_mode_changed transition is PERSISTED", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          {
            timeUnixNano: unixNano(MODE_CHANGE_AT),
            attributes: encodeAttributes({
              [ClaudeCodeOtelAttributeKey.EventName]:
                ClaudeCodeOtelEventName.PermissionModeChanged,
              [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
              [ClaudeCodeOtelAttributeKey.FromMode]: "default",
              [ClaudeCodeOtelAttributeKey.ToMode]: "acceptEdits",
              [ClaudeCodeOtelAttributeKey.Trigger]: "user",
            }),
          },
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.PermissionModeChange
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.session_id, SESSION_ID);
    assert.equal(rows[0]?.observed_at, MODE_CHANGE_AT);
    assert.equal(rows[0]?.from_mode, "default");
    assert.equal(rows[0]?.to_mode, "acceptEdits");
    assert.equal(rows[0]?.trigger, "user");
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item B: a transition missing from_mode is refused, not half-recorded", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(MODE_CHANGE_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.PermissionModeChanged,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.ToMode]: "acceptEdits",
          }),
        },
      ])
    )
  );

  assert.equal(signals.length, 0);
  assert.equal(unusable, 1);
});

test("ISS-7352 item A: two DIFFERING errors on one natural key refuse the second instead of overwriting", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([errorRecordWithStatus(500), errorRecordWithStatus(529)])
    )
  );

  assert.equal(signals.length, 1);
  assert.equal(unusable, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.ErrorEvent) {
    assert.fail("expected an error_event signal");
    return;
  }
  assert.equal(signal.statusCode, 500);
});

test("ISS-7352 item A: an IDENTICAL repeat collapses without being called unusable", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([errorRecordWithStatus(529), errorRecordWithStatus(529)])
    )
  );

  assert.equal(signals.length, 1);
  assert.equal(unusable, 0);
});

test("ISS-7352 item A: a present-but-malformed boolean flag REFUSES the record", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(ERROR_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.ApiRefusal,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.RefusalCategory]: "cyber",
            [ClaudeCodeOtelAttributeKey.HasExplanation]: "maybe",
          }),
        },
      ])
    )
  );

  assert.equal(signals.length, 0);
  assert.equal(unusable, 1);
});

test("ISS-7352 item A: an integer-spelled boolean flag reads as the boolean it spells", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(ERROR_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]:
              ClaudeCodeOtelEventName.ApiRefusal,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            [ClaudeCodeOtelAttributeKey.HasCategory]: 1,
            [ClaudeCodeOtelAttributeKey.HasExplanation]: 0,
          }),
        },
      ])
    )
  );

  assert.equal(unusable, 0);
  assert.equal(signals.length, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.ErrorEvent) {
    assert.fail("expected an error_event signal");
    return;
  }
  assert.equal(signal.hasCategory, true);
  assert.equal(signal.hasExplanation, false);
});

test("ISS-7352 item E: two DIFFERENT attribution tuples cannot flatten to one key", () => {
  const { signals } = normalizeClaudeCodeOtelExport({
    kind: OtlpExportKind.Metrics,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodedCostPayload([
      {
        costUsd: 0.25,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: `x${UNIT_SEPARATOR}`,
          [ClaudeCodeAttributionAttributeKey.SkillName]: "y",
        },
      },
      {
        costUsd: 0.75,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: "x",
          [ClaudeCodeAttributionAttributeKey.SkillName]: `${UNIT_SEPARATOR}y`,
        },
      },
    ]),
  });

  assert.equal(signals.length, 2);
  const costs = signals.map((signal) =>
    signal.type === ClaudeCodeOtelSignalType.CostUsage ? signal.costUsd : null
  );
  assert.deepEqual(costs, [0.25, 0.75]);
});

test("ISS-7352 item E: merged points that DISAGREE on effort drop it rather than invent one", () => {
  const { signals } = normalizeClaudeCodeOtelExport({
    kind: OtlpExportKind.Metrics,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodedCostPayload([
      {
        costUsd: 0.4,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: AGENT_NAME,
          [ClaudeCodeAttributionAttributeKey.Speed]: "fast",
          [ClaudeCodeAttributionAttributeKey.Effort]: "low",
        },
      },
      {
        costUsd: 0.6,
        attributes: {
          [ClaudeCodeAttributionAttributeKey.AgentName]: AGENT_NAME,
          [ClaudeCodeAttributionAttributeKey.Speed]: "fast",
          [ClaudeCodeAttributionAttributeKey.Effort]: "high",
        },
      },
    ]),
  });

  assert.equal(signals.length, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.CostUsage) {
    assert.fail("expected a cost_usage signal");
    return;
  }
  assert.equal(signal.costUsd, 1);
  assert.equal(signal.effort, undefined);
  assert.ok(!("effort" in signal));
  assert.equal(signal.speed, "fast");
});

test("ISS-7352 item B: two same-instant transitions with DIFFERENT triggers refuse the second", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        modeChangeRecordWithTrigger("user"),
        modeChangeRecordWithTrigger("hook"),
      ])
    )
  );

  assert.equal(signals.length, 1);
  assert.equal(unusable, 1);
  const [signal] = signals;
  if (signal?.type !== ClaudeCodeOtelSignalType.PermissionModeChange) {
    assert.fail("expected a permission_mode_change signal");
    return;
  }
  assert.equal(signal.trigger, "user");
});

test("ISS-7352 item B: an IDENTICAL repeated transition collapses without being called unusable", () => {
  const { signals, unusable } = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        modeChangeRecordWithTrigger("user"),
        modeChangeRecordWithTrigger("user"),
      ])
    )
  );

  assert.equal(signals.length, 1);
  assert.equal(unusable, 0);
});

test("ISS-7352 item A: two same-instant refusals with different categories are BOTH persisted", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          refusalRecordWithCategory("cyber"),
          refusalRecordWithCategory("bioweapon"),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ErrorEvent);
    assert.equal(rows.length, 2);
    const categories = rows
      .map((row) => row.refusal_category as string)
      .sort((first, second) => first.localeCompare(second));
    assert.deepEqual(categories, ["bioweapon", "cyber"]);
    for (const row of rows) {
      assert.equal(row.error_kind, ClaudeCodeErrorKind.ApiRefusal);
      assert.equal(row.observed_at, ERROR_AT);
      assert.notEqual(row.occurrence_key, "");
    }
    assert.notEqual(rows[0]?.occurrence_key, rows[1]?.occurrence_key);
  } finally {
    await cleanup();
  }
});

function modeChangeRecordWithTrigger(trigger: string): object {
  return {
    timeUnixNano: unixNano(MODE_CHANGE_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.PermissionModeChanged,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.FromMode]: "default",
      [ClaudeCodeOtelAttributeKey.ToMode]: "acceptEdits",
      [ClaudeCodeOtelAttributeKey.Trigger]: trigger,
    }),
  };
}

function refusalRecordWithCategory(category: string): object {
  return {
    timeUnixNano: unixNano(ERROR_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ApiRefusal,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.RefusalCategory]: category,
      [ClaudeCodeOtelAttributeKey.HasCategory]: true,
      [ClaudeCodeOtelAttributeKey.HasExplanation]: true,
    }),
  };
}

function errorRecordWithStatus(statusCode: number): object {
  return {
    timeUnixNano: unixNano(ERROR_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.ApiError,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Attempt]: 1,
      [ClaudeCodeOtelAttributeKey.StatusCode]: statusCode,
    }),
  };
}

type CostPoint = {
  costUsd: number;
  attributes: Record<string, OtlpAttributeValue>;
};

function decodedCostPayload(points: CostPoint[]): Record<string, unknown> {
  return decodePayload(OtlpExportKind.Metrics, encodeCostPoints(points));
}

function costPayloadObject(points: CostPoint[]): object {
  return {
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
                  dataPoints: points.map((point) => ({
                    timeUnixNano: unixNano(COST_OBSERVED_AT),
                    asDouble: point.costUsd,
                    attributes: encodeAttributes({
                      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
                      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
                      ...point.attributes,
                    }),
                  })),
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

function encodeCostPoints(points: CostPoint[]): Buffer {
  return encodePayload(OtlpExportKind.Metrics, costPayloadObject(points));
}
