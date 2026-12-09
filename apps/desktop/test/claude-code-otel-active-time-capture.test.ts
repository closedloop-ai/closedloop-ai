import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import { ClaudeCodeOtelEventName } from "../src/main/otel/claude-code-otel-log-signals.js";
import {
  ClaudeCodeOtelMetricName,
  normalizeClaudeCodeOtelExport,
  OtlpAggregationTemporality,
} from "../src/main/otel/claude-code-otel-normalizer.js";
import { ClaudeCodeOtelTableName } from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  API_REQUEST_AT,
  API_REQUEST_DURATION_MS,
  API_REQUEST_STARTED_AT,
  type CounterPoint,
  claudeLogExportOf,
  claudeMetricExportOf,
  encodeAttributes,
  encodeCounterPoints,
  encodeLogRecords,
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

const ACTIVE_AT = "2026-06-18T19:00:41.000Z";
const SECOND_REQUEST_AT = "2026-06-18T19:00:09.000Z";
const SECOND_REQUEST_STARTED_AT = "2026-06-18T19:00:06.500Z";

const ACTIVITY_TYPE_KEY = "type";
const USER_ACTIVITY = "user";
const CLI_ACTIVITY = "cli";
const COST_USD_MICROS_KEY = "cost_usd_micros";
const UNPUBLISHED_ACTIVITY = "background";

test("ISS-7352 item D: the user's active time and the CLI's stay two rows", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCounterPoints(
          ClaudeCodeOtelMetricName.ActiveTime,
          [activePoint(12, USER_ACTIVITY), activePoint(30, CLI_ACTIVITY)],
          OtlpAggregationTemporality.Delta
        )
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 2);
    const byType = new Map(
      rows.map((row) => [row.activity_type as string, row])
    );
    assert.equal(Number(byType.get(USER_ACTIVITY)?.seconds), 12);
    assert.equal(Number(byType.get(CLI_ACTIVITY)?.seconds), 30);
    for (const row of rows) {
      assert.equal(row.session_id, SESSION_ID);
      assert.equal(row.observed_at, ACTIVE_AT);
    }
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: two active-time points on ONE key are summed, not overwritten", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCounterPoints(
          ClaudeCodeOtelMetricName.ActiveTime,
          [activePoint(12, CLI_ACTIVITY), activePoint(8, CLI_ACTIVITY)],
          OtlpAggregationTemporality.Delta
        )
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.seconds), 20);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: a sub-second active-time interval keeps its fraction", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCounterPoints(
          ClaudeCodeOtelMetricName.ActiveTime,
          [activePoint(0.25, USER_ACTIVITY)],
          OtlpAggregationTemporality.Delta
        )
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.seconds), 0.25);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: an active-time point naming no activity type is refused", () => {
  const withoutType = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(
      encodeCounterPoints(
        ClaudeCodeOtelMetricName.ActiveTime,
        [
          { value: 9, observedAt: ACTIVE_AT, attributes: sessionOnly() },
          activePoint(4, USER_ACTIVITY),
        ],
        OtlpAggregationTemporality.Delta
      )
    )
  );

  assert.equal(withoutType.signals.length, 1);
  assert.equal(withoutType.unusable, 1);
  assert.equal(
    JSON.stringify(withoutType.signals).includes(CLI_ACTIVITY),
    false,
    "a point with no activity type was stored under an invented default"
  );
});

test("ISS-7352 item D: an active-time point naming an unpublished activity type is refused", () => {
  const unpublished = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(
      encodeCounterPoints(
        ClaudeCodeOtelMetricName.ActiveTime,
        [activePoint(9, UNPUBLISHED_ACTIVITY), activePoint(4, USER_ACTIVITY)],
        OtlpAggregationTemporality.Delta
      )
    )
  );

  assert.equal(unpublished.signals.length, 1);
  assert.equal(unpublished.unusable, 1);
  assert.equal(
    JSON.stringify(unpublished.signals).includes(UNPUBLISHED_ACTIVITY),
    false,
    "an unrecognized activity type was stored as a third bucket"
  );
});

test("ISS-7352 item D: an active-time duration past the safe-integer range is refused where the tally is", () => {
  const overflowed = normalizeClaudeCodeOtelExport(
    claudeMetricExportOf(
      encodeCounterPoints(
        ClaudeCodeOtelMetricName.ActiveTime,
        [hugePoint(), hugePoint()],
        OtlpAggregationTemporality.Delta
      )
    )
  );

  assert.equal(overflowed.signals.length, 0);
  assert.equal(overflowed.unusable, 2);
});

test("ISS-7352 item D: an api_request carries the exact integer cost beside the float", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord({ [COST_USD_MICROS_KEY]: 1_750_000 }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ApiRequest);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.cost_usd_micros), 1_750_000);
    assert.equal(Number(rows[0]?.cost_usd), 1.75);
    assert.equal(rows[0]?.started_at, API_REQUEST_STARTED_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: an api_request from a Claude Code that stamps no micros still lands", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([apiRequestRecord({})])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ApiRequest);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.cost_usd_micros, null);
    assert.equal(Number(rows[0]?.cost_usd), 1.75);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: a corrupt micros value fails its row without sinking the batch", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord({ [COST_USD_MICROS_KEY]: -5 }),
          apiRequestRecord(
            { [COST_USD_MICROS_KEY]: 90_000 },
            SECOND_REQUEST_AT
          ),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ApiRequest);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.cost_usd_micros), 90_000);
    assert.equal(rows[0]?.started_at, SECOND_REQUEST_STARTED_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item D: two api_requests differing ONLY in micros are not one repeat", () => {
  const collided = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord({ [COST_USD_MICROS_KEY]: 1_750_000 }),
        apiRequestRecord({ [COST_USD_MICROS_KEY]: 1_750_001 }),
      ])
    )
  );

  assert.equal(collided.signals.length, 1);
  assert.equal(collided.unusable, 1);
});

test("ISS-7352 item D: a genuinely identical api_request repeat is still collapsed uncounted", () => {
  const repeated = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord({ [COST_USD_MICROS_KEY]: 1_750_000 }),
        apiRequestRecord({ [COST_USD_MICROS_KEY]: 1_750_000 }),
      ])
    )
  );

  assert.equal(repeated.signals.length, 1);
  assert.equal(repeated.unusable, 0);
});

function activePoint(value: number, activityType: string): CounterPoint {
  return {
    value,
    observedAt: ACTIVE_AT,
    attributes: { ...sessionOnly(), [ACTIVITY_TYPE_KEY]: activityType },
  };
}

function hugePoint(): CounterPoint {
  return { ...activePoint(Number.MAX_VALUE, CLI_ACTIVITY), forceDouble: true };
}

function sessionOnly(): Record<string, OtlpAttributeValue> {
  return { [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID };
}

function apiRequestRecord(
  extra: Record<string, OtlpAttributeValue>,
  at: string = API_REQUEST_AT
) {
  return {
    timeUnixNano: unixNano(at),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ApiRequest,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: at,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      [ClaudeCodeOtelAttributeKey.CostUsd]: 1.75,
      [ClaudeCodeOtelAttributeKey.DurationMs]: API_REQUEST_DURATION_MS,
      [ClaudeCodeOtelAttributeKey.InputTokens]: 100,
      [ClaudeCodeOtelAttributeKey.OutputTokens]: 30,
      [ClaudeCodeOtelAttributeKey.CacheReadTokens]: 5,
      [ClaudeCodeOtelAttributeKey.CacheCreationTokens]: 2,
      ...extra,
    }),
  };
}
