import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPLETENESS_GATE_MARKER,
  ROLLUP_STATE_READ_MARKER,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-markers";
import {
  collectSqlValues,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} from "@/lib/observability/fixed-window-emission-throttle";
import {
  readMaterializedBranchEventAggregates,
  refreshBranchAnalyticsRollupBatchTx,
} from "./branch-analytics-rollup";
import {
  BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS,
  BranchAnalyticsRollupReadStatus,
  BranchAnalyticsRollupState,
  BranchAnalyticsRollupUnavailableReason,
} from "./branch-analytics-rollup-contract";
import {
  BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
  branchAnalyticsRollupUnavailableThrottle,
} from "./branch-analytics-rollup-unavailable-telemetry";

const mocks = vi.hoisted(() => ({ logError: vi.fn() }));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, info: vi.fn(), warn: vi.fn() },
}));

const ORGANIZATION_ID = "11111111-1111-7111-8111-111111111111";
const SESSION_ID = "22222222-2222-7222-8222-222222222222";
const EVENT_ID = "33333333-3333-7333-8333-333333333333";
const NOW = new Date("2026-09-02T15:00:00.000Z");
const EVENT_CREATED_AT = new Date("2026-09-02T14:58:00.000Z");

describe("Branch analytics rollup read", () => {
  it("trusts a fresh unbounded state without scanning live token events", async () => {
    const { db, queryRaw } = buildReadClient({
      state: freshState(),
      aggregateRows: [],
    });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(result).toEqual({
      status: BranchAnalyticsRollupReadStatus.Available,
      rows: [],
    });
    expect(queryRaw).toHaveBeenCalledTimes(3);
    expect(
      queryRaw.mock.calls.map((call) => renderSql(call[0])).join("\n")
    ).not.toContain('SUM(event.input_tokens) AS "sumInputTokens"');
  });

  it("answers a date-windowed read from the buckets the window covers", async () => {
    const { db, queryRaw } = buildReadClient({
      state: freshState(),
      aggregateRows: [],
    });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      { startDate: new Date("2026-09-02T14:00:00.000Z") },
      NOW
    );

    expect(result).toEqual({
      status: BranchAnalyticsRollupReadStatus.Available,
      rows: [],
    });
    const bucketSql = queryRaw.mock.calls
      .map((call) => renderSql(call[0]))
      .find((sql) => sql.includes("deduplicated_buckets AS MATERIALIZED"));
    expect(bucketSql).toContain("rollup.bucket_start >=");
    expect(bucketSql).toContain("UNION ALL");
  });

  it("refuses a window too narrow to hold a whole bucket", async () => {
    const { db, queryRaw } = buildReadClient({
      state: freshState(),
      aggregateRows: [],
    });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      {
        startDate: new Date("2026-09-02T06:00:00.000Z"),
        endDate: new Date("2026-09-02T18:00:00.000Z"),
      },
      NOW
    );

    expect(result).toEqual({
      status: BranchAnalyticsRollupReadStatus.Unavailable,
      reason: BranchAnalyticsRollupUnavailableReason.DateWindowUnsupported,
      state: freshState(),
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("reads deduplicated aggregate rows from the materialized table", async () => {
    const aggregateRows = [
      {
        agentSessionId: SESSION_ID,
        sumInputTokens: 10n,
        sumOutputTokens: 3n,
        sumCacheReadTokens: 2n,
        sumCacheWriteTokens: 1n,
        sumEstimatedCost: { toString: () => "1.25" },
        minInputTokens: 10n,
        minOutputTokens: 3n,
        minCacheReadTokens: 2n,
        minCacheWriteTokens: 1n,
        minEstimatedCost: { toString: () => "1.25" },
        estimatedCostCount: 1n,
        eventCount: 1n,
      },
    ];
    const { db, queryRaw } = buildReadClient({
      state: freshState(),
      aggregateRows,
    });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(result).toEqual({
      status: BranchAnalyticsRollupReadStatus.Available,
      rows: aggregateRows,
    });
    const aggregateSql = queryRaw.mock.calls
      .map((call) => renderSql(call[0]))
      .find((statement) =>
        statement.includes("deduplicated_buckets AS MATERIALIZED")
      );
    expect(aggregateSql).toBeDefined();
    const sql = aggregateSql ?? "";
    expect(sql).toContain("deduplicated_buckets AS MATERIALIZED");
    expect(sql).toContain("JOIN branch_analytics_session_rollups rollup");
    expect(sql).toContain("MAX(rollup.input_tokens)");
    expect(sql).toContain(
      "GROUP BY rollup.session_artifact_id, rollup.bucket_start"
    );
    expect(sql).not.toContain("rollup.bucket_start >=");
    expect(sql).not.toContain("rollup.bucket_start <=");
    expect(sql).not.toContain("JOIN agent_session_token_events event");
  });

  it("falls back when a fresh state is missing requested source rows", async () => {
    const { db, queryRaw } = buildReadClient({
      state: freshState(),
      aggregateRows: [],
      incompleteMaterializedRows: [{ agentSessionId: SESSION_ID }],
    });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(result).toMatchObject({
      status: BranchAnalyticsRollupReadStatus.Unavailable,
      reason: BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
    });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    const completenessSql = renderSql(queryRaw.mock.calls[1]?.[0]);
    expect(completenessSql).toContain("ORDER BY event.event_created_at DESC");
    expect(completenessSql).toContain(
      "materialized_watermark.source_max_event_created_at < event.event_created_at"
    );
    expect(completenessSql).toContain("event.created_at <=");
    expect(completenessSql).not.toContain("event.input_tokens >= 0");
    expect(completenessSql).not.toContain("COUNT(");
    expect(completenessSql).not.toContain("GROUP BY");
  });

  it("refuses stale, pending, error, and malformed freshness states", async () => {
    const states = [
      {
        state: { ...freshState(), state: BranchAnalyticsRollupState.Pending },
        reason: BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
      },
      {
        state: { ...freshState(), state: BranchAnalyticsRollupState.Error },
        reason: BranchAnalyticsRollupUnavailableReason.StateError,
      },
      {
        state: {
          ...freshState(),
          asOf: new Date("2026-09-02T14:44:59.000Z"),
        },
        reason: BranchAnalyticsRollupUnavailableReason.StaleClock,
      },
      {
        state: { ...freshState(), lagSeconds: 901 },
        reason: BranchAnalyticsRollupUnavailableReason.LagExceeded,
      },
      {
        state: { ...freshState(), lagSeconds: -1 },
        reason: BranchAnalyticsRollupUnavailableReason.LagUnknown,
      },
    ];

    for (const scenario of states) {
      const { result, queryRaw } = await readUnavailableState(scenario.state);
      expect(result).toMatchObject({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: scenario.reason,
      });
      expect(queryRaw).toHaveBeenCalledTimes(1);
    }
  });
});

describe("Branch analytics rollup unavailable log (ISS-14636)", () => {
  beforeEach(() => {
    branchAnalyticsRollupUnavailableThrottle.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs a refused read once, carrying the decision's own inputs", async () => {
    const { db } = buildReadClient({
      state: {
        ...freshState(),
        state: BranchAnalyticsRollupState.Pending,
        asOf: new Date(NOW.getTime() - 60_000),
        lagSeconds: 42,
      },
      aggregateRows: [],
    });

    await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(mocks.logError.mock.calls).toEqual([
      [
        BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
        {
          organizationId: ORGANIZATION_ID,
          unavailableReason:
            BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
          sessionCount: 1,
          windowed: false,
          lagSeconds: 42,
          asOfAgeMs: 60_000,
          occurrences: 1,
        },
      ],
    ]);
  });

  it("omits the freshness fields an organization with no rollup state does not have", async () => {
    const { db } = buildReadClient({ state: undefined, aggregateRows: [] });

    await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(mocks.logError.mock.calls).toEqual([
      [
        BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
        {
          organizationId: ORGANIZATION_ID,
          unavailableReason: BranchAnalyticsRollupUnavailableReason.Missing,
          sessionCount: 1,
          windowed: false,
          occurrences: 1,
        },
      ],
    ]);
  });

  it("logs the refusals decided after the state gate", async () => {
    const narrowWindow = buildReadClient({
      state: freshState(),
      aggregateRows: [],
    });
    await readMaterializedBranchEventAggregates(
      narrowWindow.db,
      ORGANIZATION_ID,
      [SESSION_ID],
      {
        startDate: new Date("2026-09-02T06:00:00.000Z"),
        endDate: new Date("2026-09-02T18:00:00.000Z"),
      },
      NOW
    );
    const missingRows = buildReadClient({
      state: freshState(),
      aggregateRows: [],
      incompleteMaterializedRows: [{ agentSessionId: SESSION_ID }],
    });
    await readMaterializedBranchEventAggregates(
      missingRows.db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(
      mocks.logError.mock.calls.map(([event, fields]) => [
        event,
        fields.unavailableReason,
        fields.windowed,
      ])
    ).toEqual([
      [
        BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
        BranchAnalyticsRollupUnavailableReason.DateWindowUnsupported,
        true,
      ],
      [
        BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
        BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
        false,
      ],
    ]);
  });

  it("logs nothing for a read the rollup serves", async () => {
    const { db } = buildReadClient({ state: freshState(), aggregateRows: [] });

    const result = await readMaterializedBranchEventAggregates(
      db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(result.status).toBe(BranchAnalyticsRollupReadStatus.Available);
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it("flushes a refused burst's suppressed count on the next served read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const refused = buildReadClient({
      state: { ...freshState(), state: BranchAnalyticsRollupState.Pending },
      aggregateRows: [],
    });
    for (let read = 0; read < 3; read += 1) {
      await readMaterializedBranchEventAggregates(
        refused.db,
        ORGANIZATION_ID,
        [SESSION_ID],
        undefined,
        NOW
      );
    }
    vi.setSystemTime(NOW.getTime() + FIXED_WINDOW_EMISSION_WINDOW_MS + 1);
    const served = buildReadClient({ state: freshState(), aggregateRows: [] });
    await readMaterializedBranchEventAggregates(
      served.db,
      ORGANIZATION_ID,
      [SESSION_ID],
      undefined,
      NOW
    );

    expect(mocks.logError.mock.calls.map(([, fields]) => fields)).toEqual([
      expect.objectContaining({ occurrences: 1 }),
      {
        organizationId: ORGANIZATION_ID,
        unavailableReason:
          BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
        occurrences: 2,
        aggregated: true,
        flushedBy: EmissionRollupCause.Expiry,
      },
    ]);
  });

  it("bounds emission per (org, reason), so neither spends the other's budget", async () => {
    const otherOrganizationId = "66666666-6666-7666-8666-666666666666";
    const reads = [
      {
        organizationId: ORGANIZATION_ID,
        state: BranchAnalyticsRollupState.Pending,
      },
      {
        organizationId: ORGANIZATION_ID,
        state: BranchAnalyticsRollupState.Pending,
      },
      {
        organizationId: ORGANIZATION_ID,
        state: BranchAnalyticsRollupState.Error,
      },
      {
        organizationId: otherOrganizationId,
        state: BranchAnalyticsRollupState.Pending,
      },
    ];
    for (const read of reads) {
      const { db } = buildReadClient({
        state: { ...freshState(), ...read },
        aggregateRows: [],
      });
      await readMaterializedBranchEventAggregates(
        db,
        read.organizationId,
        [SESSION_ID],
        undefined,
        NOW
      );
    }

    expect(
      mocks.logError.mock.calls.map(([, fields]) => [
        fields.organizationId,
        fields.unavailableReason,
      ])
    ).toEqual([
      [
        ORGANIZATION_ID,
        BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
      ],
      [ORGANIZATION_ID, BranchAnalyticsRollupUnavailableReason.StateError],
      [
        otherOrganizationId,
        BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
      ],
    ]);
  });
});

describe("Branch analytics rollup producer", () => {
  it("consults the session refresh queue on every batch and never walks a receive-time event cursor", async () => {
    const otherSessionId = "55555555-5555-7555-8555-555555555555";
    const { tx, executeRaw, queryRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [
        { agentSessionId: SESSION_ID, needsBackfill: true },
        { agentSessionId: otherSessionId, needsBackfill: true },
      ],
      sessionLimit: 3,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 2n,
    });

    const summary = await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 3,
      now: NOW,
    });

    expect(summary).toMatchObject({
      organizationId: ORGANIZATION_ID,
      sessionsRefreshed: 2,
      upsertedRows: 2,
      complete: true,
      lagSeconds: 0,
    });
    const issuedSql = queryRaw.mock.calls.map((call) => renderSql(call[0]));
    expect(
      issuedSql.some((sql) => sql.includes("ORDER BY event.created_at ASC"))
    ).toBe(false);
    expect(
      issuedSql.some((sql) => sql.includes("(event.created_at, event.id) >"))
    ).toBe(false);
    const stateValues = collectSqlValues(executeRaw.mock.calls[1]?.[0]);
    expect(stateValues).toEqual(
      expect.arrayContaining([BranchAnalyticsRollupState.Fresh, NOW])
    );
    expect(stateValues).not.toContain(EVENT_ID);
  });

  it("drops a malformed session's rows and keeps it out of the refresh queue", async () => {
    const { tx, executeRaw, queryRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [],
      sessionLimit: 3,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      malformedSessionCount: 1n,
      purgedRows: 1n,
      upsertedRows: 0n,
    });

    const summary = await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 3,
      now: NOW,
    });

    const deleteCall = queryRaw.mock.calls.find((call) =>
      renderSql(call[0]).includes(
        "DELETE FROM branch_analytics_session_rollups"
      )
    );
    expect(renderSql(deleteCall?.[0])).toContain("USING session_watermarks");
    expect(renderSql(deleteCall?.[0])).not.toContain("array_agg");
    expect(summary.deletedRows).toBe(1);
    const queueCall = queryRaw.mock.calls.find((call) =>
      renderSql(call[0]).includes("eligible_sessions AS MATERIALIZED")
    );
    expect(renderSql(queueCall?.[0])).toContain("END AS malformed");
    expect(renderSql(queueCall?.[0])).toContain("AND NOT session.malformed");
    expect(renderSql(queueCall?.[0])).toContain("event.input_tokens < 0");
    const stateValues = collectSqlValues(executeRaw.mock.calls.at(-1)?.[0]);
    expect(stateValues).toContain(BranchAnalyticsRollupState.Fresh);
    expect(stateValues).not.toContain(BranchAnalyticsRollupState.Error);
  });

  it("queues a session whose rollup is missing or behind its newest source event", async () => {
    const otherSessionId = "55555555-5555-7555-8555-555555555555";
    const { tx, executeRaw, queryRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [
        { agentSessionId: SESSION_ID, needsBackfill: true },
        { agentSessionId: otherSessionId, needsBackfill: true },
      ],
      sessionLimit: 3,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 2n,
    });

    await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 3,
      now: NOW,
    });

    const refreshQueueSql = queryRaw.mock.calls
      .map((call) => renderSql(call[0]))
      .find((sql) => sql.includes("eligible_sessions AS MATERIALIZED"));
    expect(refreshQueueSql).toContain(`WHERE eligible.missing
      OR eligible.synced
      OR (
        eligible.received
        AND (
          eligible.materialized_max_event_created_at < eligible.source_max_event_created_at
          OR eligible.materialized_event_count < eligible.source_event_count
        )
      )`);
    expect(refreshQueueSql).toContain('"needsBackfill" DESC');
    expect(refreshQueueSql).toContain("al.metadata->>'linkKind'");
    expect(collectSqlValues(queryRaw.mock.calls[0]?.[0])).toEqual(
      expect.arrayContaining([
        BranchParticipationKind.Wrote,
        BranchParticipationKind.Reviewed,
        LinkType.RelatesTo,
        SessionArtifactLinkKind.SessionPr,
        SessionArtifactLinkKind.SessionBranch,
        SessionArtifactLinkKind.SessionPrSet,
      ])
    );
    expect(sessionIdsFromSql(executeRaw.mock.calls[0]?.[0])).toEqual([
      SESSION_ID,
      otherSessionId,
    ]);
  });

  it("re-materializes a session synced since its rows were written, with no periodic re-sweep of the rest (ISS-12779)", async () => {
    const { tx, queryRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [
        { agentSessionId: SESSION_ID, needsBackfill: false },
      ],
      sessionLimit: 3,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 1n,
    });

    await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 3,
      now: NOW,
    });

    const refreshQueueCall = queryRaw.mock.calls.find((call) =>
      renderSql(call[0]).includes("eligible_sessions AS MATERIALIZED")
    )?.[0];
    const refreshQueueSql = renderSql(refreshQueueCall);
    expect(
      refreshQueueSql.split(syncedSinceTerm("materialized.as_of"))
    ).toHaveLength(2);
    expect(refreshQueueSql).toContain(
      "WHEN changed.missing OR changed.received OR changed.synced"
    );
    expect(refreshQueueSql).toContain("OR eligible.synced");
    expect(
      collectSqlValues(refreshQueueCall).filter(
        (value) => value instanceof Date && value < NOW
      )
    ).toEqual([]);
  });

  it("stays complete when only re-synced rows fill the bound, so a sync burst never forces the whole org back to pending", async () => {
    const queued = [
      "aaaaaaaa-1111-7111-8111-111111111111",
      "bbbbbbbb-2222-7222-8222-222222222222",
    ];
    const { tx, executeRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [
        { agentSessionId: queued[0] as string, needsBackfill: true },
        { agentSessionId: queued[1] as string, needsBackfill: false },
      ],
      sessionLimit: 2,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 2n,
    });

    const summary = await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 2,
      now: NOW,
    });

    expect(summary).toMatchObject({ sessionsRefreshed: 2, complete: true });
    expect(collectSqlValues(executeRaw.mock.calls[1]?.[0])).toEqual(
      expect.arrayContaining([BranchAnalyticsRollupState.Fresh, NOW])
    );
  });

  it("bounds the source watermark and the aggregate at the batch cutoff, so an event received after it cannot be materialized under the older as_of", async () => {
    const { tx, queryRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: [{ agentSessionId: SESSION_ID, needsBackfill: true }],
      sessionLimit: 3,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 1n,
    });

    await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 3,
      now: NOW,
    });

    const refreshQueueSql = queryRaw.mock.calls
      .map((call) => renderSql(call[0]))
      .find((sql) => sql.includes("eligible_sessions AS MATERIALIZED"));
    expect(refreshQueueSql).toMatch(sourceHistoryCutoffWhere);
    expect(refreshQueueSql).toMatch(sourceNewestCutoffWhere);

    const upsertCall = queryRaw.mock.calls.find((call) =>
      renderSql(call[0]).includes("event_buckets AS MATERIALIZED")
    );
    expect(renderSql(upsertCall?.[0])).toContain("event.created_at <= ");
    expect(collectSqlValues(upsertCall?.[0])).toEqual(
      expect.arrayContaining([NOW])
    );
  });

  it("stays pending while the session refresh queue still fills its bound", async () => {
    const queued = [
      "aaaaaaaa-1111-7111-8111-111111111111",
      "bbbbbbbb-2222-7222-8222-222222222222",
    ];
    const { tx, executeRaw } = buildRefreshTx({
      state: freshState(),
      sessionRefreshRows: queued.map((agentSessionId) => ({
        agentSessionId,
        needsBackfill: true,
      })),
      sessionLimit: 2,
      materializedThroughEventCreatedAt: EVENT_CREATED_AT,
      sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
      upsertedRows: 2n,
    });

    const summary = await refreshBranchAnalyticsRollupBatchTx(tx, {
      organizationId: ORGANIZATION_ID,
      sessionLimit: 2,
      now: NOW,
    });

    expect(summary).toMatchObject({
      sessionsRefreshed: 2,
      complete: false,
    });
    expect(collectSqlValues(executeRaw.mock.calls[1]?.[0])).toEqual(
      expect.arrayContaining([BranchAnalyticsRollupState.Pending, null])
    );
  });
});

async function readUnavailableState(state: MockRollupState) {
  const { db, queryRaw } = buildReadClient({
    state,
    aggregateRows: [],
  });

  const result = await readMaterializedBranchEventAggregates(
    db,
    ORGANIZATION_ID,
    [SESSION_ID],
    undefined,
    NOW
  );

  return { queryRaw, result };
}

function buildReadClient(input: {
  state: MockRollupState | undefined;
  aggregateRows: unknown[];
  incompleteMaterializedRows?: { agentSessionId: string }[];
}) {
  const queryRaw = vi.fn((statement: unknown) => {
    const sql = renderSql(statement);
    if (sql.includes(ROLLUP_STATE_READ_MARKER)) {
      return Promise.resolve(input.state ? [input.state] : []);
    }
    if (sql.includes(COMPLETENESS_GATE_MARKER)) {
      return Promise.resolve(input.incompleteMaterializedRows ?? []);
    }
    if (sql.includes("deduplicated_buckets AS MATERIALIZED")) {
      return Promise.resolve(input.aggregateRows);
    }
    throw new Error(`Unexpected Branch analytics rollup read SQL: ${sql}`);
  });
  return {
    db: { $queryRaw: queryRaw } as Parameters<
      typeof readMaterializedBranchEventAggregates
    >[0],
    queryRaw,
  };
}

function buildRefreshTx(input: {
  state: MockRollupState | undefined;
  sessionRefreshRows?: MockSessionRefreshRow[];
  sessionLimit: number;
  sourceWatermarkEventCreatedAt: Date | null;
  materializedThroughEventCreatedAt: Date | null;
  malformedSessionCount?: bigint;
  purgedRows?: bigint;
  upsertedRows: number | bigint;
}) {
  const queryRaw = vi.fn((statement: unknown) => {
    const sql = renderSql(statement);
    if (sql.includes(ROLLUP_STATE_READ_MARKER)) {
      return Promise.resolve(input.state ? [input.state] : []);
    }
    if (sql.includes('AS "sourceWatermarkEventCreatedAt"')) {
      return Promise.resolve([
        {
          sourceWatermarkEventCreatedAt: input.sourceWatermarkEventCreatedAt,
          sessionRefreshBatch: input.sessionRefreshRows ?? [],
          malformedSessionCount: input.malformedSessionCount ?? 0n,
          purgedRows: input.purgedRows ?? 0n,
        },
      ]);
    }
    if (sql.includes("INSERT INTO branch_analytics_session_rollups")) {
      return Promise.resolve([{ upsertedRows: input.upsertedRows }]);
    }
    if (sql.includes("MAX(source_max_event_created_at)")) {
      return Promise.resolve([
        {
          materializedThroughEventCreatedAt:
            input.materializedThroughEventCreatedAt,
        },
      ]);
    }
    throw new Error(`Unexpected Branch analytics rollup refresh SQL: ${sql}`);
  });
  const executeRaw = vi.fn((statement: unknown) => {
    const sql = renderSql(statement);
    if (sql.includes("DELETE FROM branch_analytics_session_rollups")) {
      return Promise.resolve(1);
    }
    if (sql.includes("INSERT INTO branch_analytics_rollup_states")) {
      return Promise.resolve(1);
    }
    throw new Error(`Unexpected Branch analytics rollup write SQL: ${sql}`);
  });
  return {
    tx: { $executeRaw: executeRaw, $queryRaw: queryRaw } as Parameters<
      typeof refreshBranchAnalyticsRollupBatchTx
    >[0],
    executeRaw,
    queryRaw,
  };
}

function freshState(): MockRollupState {
  return {
    organizationId: ORGANIZATION_ID,
    state: BranchAnalyticsRollupState.Fresh,
    sourceWatermarkEventCreatedAt: EVENT_CREATED_AT,
    materializedThroughEventCreatedAt: EVENT_CREATED_AT,
    asOf: NOW,
    lagSeconds: 0,
    backfillCompletedAt: NOW,
  };
}

type MockRollupState = {
  organizationId: string;
  state: string;
  sourceWatermarkEventCreatedAt: Date | null;
  materializedThroughEventCreatedAt: Date | null;
  asOf: Date | null;
  lagSeconds: number | bigint | null;
  backfillCompletedAt: Date | null;
};

type MockSessionRefreshRow = {
  agentSessionId: string;
  needsBackfill?: boolean;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sessionIdsFromSql(statement: unknown): string[] {
  return collectSqlValues(statement).filter(
    (value): value is string =>
      typeof value === "string" &&
      value !== ORGANIZATION_ID &&
      UUID_PATTERN.test(value)
  );
}

const sourceHistoryCutoffWhere =
  /WHERE event.agent_session_id = session\.id\s+AND event.created_at <= /;
const sourceNewestCutoffWhere =
  /WHERE event\.agent_session_id = changed\.id\s+AND event\.created_at <= [^\n]+\s+ORDER BY event\.event_created_at DESC/;

function syncedSinceTerm(materializedAsOf: string): string {
  return `(
    eligible.last_synced_at > ${materializedAsOf}
      - ${BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS} * INTERVAL '1 millisecond'
  )`;
}
