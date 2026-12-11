import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import { ClaudeCodeOtelEventName } from "../src/main/otel/claude-code-otel-log-signals.js";
import {
  ClaudeCodeOtelMetricName,
  normalizeClaudeCodeOtelExport,
  OtlpAggregationTemporality,
} from "../src/main/otel/claude-code-otel-normalizer.js";
import {
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import { persistClaudeCodeOtelSignals } from "../src/main/otel/claude-code-persistence.js";
import {
  CONTENT_SENTINEL,
  type CounterPoint,
  claudeLogExportOf,
  encodeAttributes,
  encodeCounterPoints,
  encodeLogRecords,
  MODEL,
  NOW,
  type OtlpAttributeValue,
  openTestDatabase,
  postOtlp,
  SESSION_ID,
  type SqliteDb,
  seedSession,
  startWiredReceiver,
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const IDENTITY_AT = "2026-06-18T19:00:41.000Z";
const LATER_AT = "2026-06-18T19:00:43.000Z";
const METRIC_AT = "2026-06-18T19:00:45.000Z";
const ORGANIZATION_ID = "org_01HZYIDENTITY";
const OTHER_ORGANIZATION_ID = "org_01HZYOTHERORG";
const ACCOUNT_UUID = "4b9d2f10-0000-4000-8000-0000000000f1";
const ACCOUNT_ID = "acct_01HZYIDENTITY";
const IDENTITY_SOURCE = "oauth";
const TERMINAL_TYPE = "iTerm.app";
const APP_VERSION = "2.0.31";
const APP_ENTRYPOINT = "cli";
const UNCLAIMED_EVENT_NAME = "some_event_this_lane_does_not_claim";

test("ISS-7352 item F: an export's identifiers reach the session identity row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([apiRequestRecord(IDENTITY_AT, fullIdentity())])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await identityRows(db);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.session_id, SESSION_ID);
    assert.equal(row?.observed_at, IDENTITY_AT);
    assert.equal(row?.organization_id, ORGANIZATION_ID);
    assert.equal(row?.user_account_uuid, ACCOUNT_UUID);
    assert.equal(row?.user_account_id, ACCOUNT_ID);
    assert.equal(row?.identity_source, IDENTITY_SOURCE);
    assert.equal(row?.terminal_type, TERMINAL_TYPE);
    assert.equal(row?.app_version, APP_VERSION);
    assert.equal(row?.app_entrypoint, APP_ENTRYPOINT);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: `user.email` and `user.groups` reach neither a signal nor a row", async () => {
  const record = apiRequestRecord(IDENTITY_AT, {
    ...fullIdentity(),
    "user.email": CONTENT_SENTINEL,
    "user.groups": CONTENT_SENTINEL,
  });

  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeLogRecords([record]))
  );
  assert.ok(
    !JSON.stringify(normalized.signals).includes(CONTENT_SENTINEL),
    "an excluded person-identifying attribute reached a normalized signal"
  );
  assert.equal(identitySignalsOf(normalized.signals).length, 1);

  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([record])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await identityRows(db);
    assert.equal(rows.length, 1);
    assert.ok(
      !JSON.stringify(rows).includes(CONTENT_SENTINEL),
      "an excluded person-identifying attribute reached the identity row"
    );
    assert.equal(rows[0]?.organization_id, ORGANIZATION_ID);
    assert.equal(rows[0]?.user_account_uuid, ACCOUNT_UUID);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: a session that resolves no identifier gets NO row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([apiRequestRecord(IDENTITY_AT, {})])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    assert.equal((await identityRows(db)).length, 0);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: two readings of one session are UNIONed, not last-wins", () => {
  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord(IDENTITY_AT, {
          [ClaudeCodeOtelAttributeKey.UserAccountUuid]: ACCOUNT_UUID,
        }),
        apiRequestRecord(LATER_AT, {
          [ClaudeCodeOtelAttributeKey.OrganizationId]: ORGANIZATION_ID,
        }),
      ])
    )
  );

  const identities = identitySignalsOf(normalized.signals);
  assert.equal(identities.length, 1);
  const identity = identities[0];
  assert.equal(identity?.userAccountUuid, ACCOUNT_UUID);
  assert.equal(identity?.organizationId, ORGANIZATION_ID);
  assert.equal(identity?.observedAt, IDENTITY_AT);
});

test("ISS-7352 item F: the metric path harvests identity too", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/metrics",
        encodeCounterPoints(
          ClaudeCodeOtelMetricName.LinesOfCode,
          [identityCarryingPoint()],
          OtlpAggregationTemporality.Delta
        )
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await identityRows(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.organization_id, ORGANIZATION_ID);
    assert.equal(rows[0]?.observed_at, METRIC_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: an unclaimed record contributes no identity", () => {
  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        {
          timeUnixNano: unixNano(IDENTITY_AT),
          attributes: encodeAttributes({
            [ClaudeCodeOtelAttributeKey.EventName]: UNCLAIMED_EVENT_NAME,
            [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
            ...fullIdentity(),
          }),
        },
      ])
    )
  );

  assert.equal(identitySignalsOf(normalized.signals).length, 0);
});

test("ISS-7352 item F: across SEPARATE exports the row UNIONs complementary identifiers", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const first = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord(LATER_AT, {
            [ClaudeCodeOtelAttributeKey.UserAccountUuid]: ACCOUNT_UUID,
            [ClaudeCodeOtelAttributeKey.AppVersion]: APP_VERSION,
          }),
        ])
      );
      assert.equal(first.status, 200);
      await settled(1);

      const second = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord(IDENTITY_AT, {
            [ClaudeCodeOtelAttributeKey.OrganizationId]: ORGANIZATION_ID,
            [ClaudeCodeOtelAttributeKey.TerminalType]: TERMINAL_TYPE,
          }),
        ])
      );
      assert.equal(second.status, 200);
      await settled(2);
    } finally {
      await receiver.stop();
    }

    const rows = await identityRows(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.user_account_uuid, ACCOUNT_UUID);
    assert.equal(rows[0]?.app_version, APP_VERSION);
    assert.equal(rows[0]?.organization_id, ORGANIZATION_ID);
    assert.equal(rows[0]?.terminal_type, TERMINAL_TYPE);
    assert.equal(rows[0]?.user_account_id, null);
    assert.equal(rows[0]?.identity_source, null);
    assert.equal(rows[0]?.app_entrypoint, null);
    assert.equal(rows[0]?.observed_at, LATER_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: across exports a DISAGREEING identifier cannot rewrite the row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const first = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord(IDENTITY_AT, {
            [ClaudeCodeOtelAttributeKey.OrganizationId]: ORGANIZATION_ID,
          }),
        ])
      );
      assert.equal(first.status, 200);
      await settled(1);

      const second = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          apiRequestRecord(LATER_AT, {
            [ClaudeCodeOtelAttributeKey.OrganizationId]: OTHER_ORGANIZATION_ID,
            [ClaudeCodeOtelAttributeKey.UserAccountUuid]: ACCOUNT_UUID,
          }),
        ])
      );
      assert.equal(second.status, 200);
      await settled(2);
    } finally {
      await receiver.stop();
    }

    const rows = await identityRows(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.organization_id, ORGANIZATION_ID);
    assert.equal(rows[0]?.user_account_uuid, ACCOUNT_UUID);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: WITHIN a batch a disagreeing identifier does not win either", () => {
  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord(IDENTITY_AT, {
          [ClaudeCodeOtelAttributeKey.OrganizationId]: ORGANIZATION_ID,
        }),
        apiRequestRecord(LATER_AT, {
          [ClaudeCodeOtelAttributeKey.OrganizationId]: OTHER_ORGANIZATION_ID,
          [ClaudeCodeOtelAttributeKey.UserAccountUuid]: ACCOUNT_UUID,
        }),
      ])
    )
  );

  const identities = identitySignalsOf(normalized.signals);
  assert.equal(identities.length, 1);
  assert.equal(identities[0]?.organizationId, ORGANIZATION_ID);
  assert.equal(identities[0]?.userAccountUuid, ACCOUNT_UUID);
});

test("ISS-7352 item F: the db-host boundary REFUSES an identity with no identifier", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);

    const refused = await persistClaudeCodeOtelSignals(
      {
        prisma: db.prisma,
        events: [
          {
            type: ClaudeCodeOtelSignalType.SessionIdentity,
            sessionId: SESSION_ID,
            observedAt: IDENTITY_AT,
          },
        ],
      },
      { now: () => NOW }
    );

    assert.deepEqual(refused, { accepted: 0, rejected: 1 });
    assert.equal((await identityRows(db)).length, 0);

    const admitted = await persistClaudeCodeOtelSignals(
      {
        prisma: db.prisma,
        events: [
          {
            type: ClaudeCodeOtelSignalType.SessionIdentity,
            sessionId: SESSION_ID,
            observedAt: IDENTITY_AT,
            organizationId: ORGANIZATION_ID,
          },
        ],
      },
      { now: () => NOW }
    );

    assert.deepEqual(admitted, { accepted: 1, rejected: 0 });
    assert.equal((await identityRows(db)).length, 1);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item F: identity takes its instant from a zoned event.timestamp", () => {
  const normalized = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        apiRequestRecord(IDENTITY_AT, {
          ...fullIdentity(),
          [ClaudeCodeOtelAttributeKey.EventTimestamp]: LATER_AT,
        }),
      ])
    )
  );

  const identities = identitySignalsOf(normalized.signals);
  assert.equal(identities.length, 1);
  assert.equal(identities[0]?.observedAt, LATER_AT);
});

function fullIdentity(): Record<string, OtlpAttributeValue> {
  return {
    [ClaudeCodeOtelAttributeKey.OrganizationId]: ORGANIZATION_ID,
    [ClaudeCodeOtelAttributeKey.UserAccountUuid]: ACCOUNT_UUID,
    [ClaudeCodeOtelAttributeKey.UserAccountId]: ACCOUNT_ID,
    [ClaudeCodeOtelAttributeKey.IdentitySource]: IDENTITY_SOURCE,
    [ClaudeCodeOtelAttributeKey.TerminalType]: TERMINAL_TYPE,
    [ClaudeCodeOtelAttributeKey.AppVersion]: APP_VERSION,
    [ClaudeCodeOtelAttributeKey.AppEntrypoint]: APP_ENTRYPOINT,
  };
}

function apiRequestRecord(
  at: string,
  extra: Record<string, OtlpAttributeValue>
) {
  return {
    timeUnixNano: unixNano(at),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.ApiRequest,
      [ClaudeCodeOtelAttributeKey.EventTimestamp]: at,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      [ClaudeCodeOtelAttributeKey.CostUsd]: 1.25,
      [ClaudeCodeOtelAttributeKey.DurationMs]: 1000,
      ...extra,
    }),
  };
}

function identityCarryingPoint(): CounterPoint {
  return {
    value: 12,
    observedAt: METRIC_AT,
    attributes: {
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      [ClaudeCodeOtelAttributeKey.Model]: MODEL,
      [ClaudeCodeOtelAttributeKey.MeasurementType]: "added",
      ...fullIdentity(),
    },
  };
}

function identitySignalsOf(
  signals: ReturnType<typeof normalizeClaudeCodeOtelExport>["signals"]
) {
  return signals.filter(
    (signal) => signal.type === ClaudeCodeOtelSignalType.SessionIdentity
  );
}

function identityRows(db: SqliteDb): Promise<Record<string, unknown>[]> {
  return db.prisma.client.$queryRawUnsafe<Record<string, unknown>[]>(
    `SELECT * FROM ${ClaudeCodeOtelTableName.SessionIdentity}`
  );
}
