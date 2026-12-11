import { Harness } from "@repo/api/src/types/agent-component";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
} from "@repo/api/src/types/agent-session";
import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import {
  indexNamesIn,
  sourceRowsTouchedBy,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-explain";
import {
  BATCH_AT,
  RECEIVED_BEFORE_CUTOFF,
  SEEDED_SYNCED_AT,
  seedBranch,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-fixtures";
import { REFRESH_QUEUE_MARKER } from "@/__tests__/support/branches/branch-analytics-rollup.test-markers";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import {
  readMaterializedBranchEventAggregates,
  refreshBranchAnalyticsRollupBatch,
  refreshBranchAnalyticsRollupBatchTx,
  refreshBranchAnalyticsSessionRollupsTx,
} from "@/app/branches/branch-analytics-rollup";
import {
  BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS,
  BRANCH_ANALYTICS_ROLLUP_SOURCE,
  type BranchAnalyticsRollupDateWindow,
  type BranchAnalyticsRollupReadResult,
  BranchAnalyticsRollupReadStatus,
  BranchAnalyticsRollupUnavailableReason,
} from "@/app/branches/branch-analytics-rollup-contract";
import { desktopAgentSessionsPayloadObjectSchema } from "@/lib/desktop-agent-sessions-schema";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases compare the rows the incremental and the full refresh write, not the per-batch commit boundary; BRANCH_ANALYTICS_ROLLUP_TX_TIMEOUT_MS is a production bound no ambient-wrapped case can hold"
);

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const QUIET_PASS_AT = new Date(BATCH_AT.getTime() + 7 * 60 * 60 * 1000);
const SYNC_AT = new Date(QUIET_PASS_AT.getTime() + 60_000);
const SYNCED_PASS_AT = new Date(SYNC_AT.getTime() + 60_000);

const DAY_1 = "2026-07-29";
const DAY_2 = "2026-07-30";
const DAY_3 = "2026-07-31";

const WHOLE_DAY_WINDOW: BranchAnalyticsRollupDateWindow = {
  startDate: new Date(`${DAY_1}T00:00:00.000Z`),
  endDate: new Date(`${DAY_1}T23:59:59.999Z`),
};
const PARTIAL_DAY_WINDOW: BranchAnalyticsRollupDateWindow = {
  startDate: new Date(`${DAY_1}T12:00:00.000Z`),
  endDate: new Date(`${DAY_3}T06:00:00.000Z`),
};

describeIfDb("branch analytics rollup incremental refresh (ISS-12779)", () => {
  afterAll(async () => {
    await withDb((db) => db.$executeRaw`ANALYZE agent_session_token_events`);
  });

  it("writes what a full re-aggregation writes after late-arriving and edited events, and never re-aggregates a session nothing changed", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const [writtenBranch, sharedBranch, quietBranch] = await Promise.all([
        seedBranch(organizationId, "iss12779-written"),
        seedBranch(organizationId, "iss12779-shared"),
        seedBranch(organizationId, "iss12779-quiet"),
      ]);
      const seedSession = (label: string, branchArtifactId: string) =>
        linkValidSessionToBranch({
          organizationId,
          userId: user.id,
          branchArtifactId,
          label,
          linkKind: SessionArtifactLinkKind.SessionPr,
          lastSyncedAt: SEEDED_SYNCED_AT,
        });
      const edited = await seedSession("iss12779-edited", writtenBranch);
      await linkSessionToBranch(organizationId, edited, sharedBranch);
      const late = await seedSession("iss12779-late", sharedBranch);
      const untouched = await seedSession("iss12779-untouched", quietBranch);
      const malformed = await seedSession("iss12779-malformed", writtenBranch);
      const sessions = [edited, late, untouched, malformed];

      await seedEvents(edited, [
        { id: "e1", at: `${DAY_1}T10:00:00.000Z`, cost: 1.25 },
        { id: "e2", at: `${DAY_1}T15:00:00.000Z`, cost: null },
        { id: "e3", at: `${DAY_2}T09:00:00.000Z`, cost: 0.5 },
        { id: "e4", at: `${DAY_3}T23:59:59.999Z`, cost: 2 },
      ]);
      await seedEvents(late, [
        { id: "l1", at: `${DAY_2}T18:00:00.000Z`, cost: 0.75 },
        { id: "l2", at: `${DAY_3}T02:00:00.000Z`, cost: 0.25 },
      ]);
      await seedEvents(untouched, [
        { id: "u1", at: `${DAY_1}T08:00:00.000Z`, cost: 3 },
        { id: "u2", at: `${DAY_3}T20:00:00.000Z`, cost: 4 },
      ]);
      await seedEvents(malformed, [
        { id: "m1", at: `${DAY_2}T11:00:00.000Z`, cost: 1 },
      ]);

      const first = await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: BATCH_AT,
      });
      expect(first.sessionsRefreshed).toBe(sessions.length);

      const quiet = await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: QUIET_PASS_AT,
      });
      expect(quiet.sessionsRefreshed).toBe(0);
      expect(await readSessionAsOf(organizationId)).toEqual(
        new Map(sessions.map((id) => [id, BATCH_AT.getTime()]))
      );

      await repriceEvent(edited, "e1", 1.75);
      await repriceEvent(edited, "e2", 0.4);
      await seedEvents(late, [
        {
          id: "l3",
          at: `${DAY_1}T21:00:00.000Z`,
          cost: 0.6,
          receivedAt: SYNC_AT,
        },
      ]);
      await repriceEvent(malformed, "m1", -1);
      await stampSynced([edited, late, malformed], SYNC_AT);

      const synced = await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: SYNCED_PASS_AT,
      });
      expect(synced.sessionsRefreshed).toBe(2);
      expect((await readSessionAsOf(organizationId)).get(untouched)).toBe(
        BATCH_AT.getTime()
      );

      const servable = [edited, late, untouched];
      const incremental = await readEverything(
        organizationId,
        servable,
        sessions
      );

      await withDb.tx((tx) =>
        refreshBranchAnalyticsSessionRollupsTx(tx, {
          organizationId,
          sessionArtifactIds: sessions,
          asOf: SYNCED_PASS_AT,
        })
      );
      const full = await readEverything(organizationId, servable, sessions);

      expect(incremental).toEqual(full);
      expect(costOf(incremental.unwindowed, edited)).toBe("4.65");
      expect(eventsOf(incremental.unwindowed, late)).toBe("3");
      expect(costOf(incremental.unwindowed, untouched)).toBe("7");
      expect(incremental.withMalformed).toEqual({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
      });
      expect(
        incremental.rows.filter((row) => row.session === malformed)
      ).toEqual([]);

      const pastOverlapAt = new Date(
        SYNC_AT.getTime() + BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS + 60_000
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: pastOverlapAt,
      });
      const settled = await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: new Date(pastOverlapAt.getTime() + 60_000),
      });
      expect(settled.sessionsRefreshed).toBe(0);
    });
  });

  it("re-materializes a cost correction the real sync ingest made, on the next pass", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id,
        "iss12779-ingest"
      );
      const context = { organizationId, userId: user.id, computeTargetId };
      await agentSessionsService.upsertSessions(
        context,
        buildIngestPayload(INGEST_UPDATED_AT, INGEST_FIRST_COST)
      );
      const firstSync = await withDb((db) =>
        db.sessionDetail.findFirstOrThrow({
          where: { computeTargetId, externalSessionId: INGEST_SESSION_ID },
          select: { artifactId: true, lastSyncedAt: true },
        })
      );
      const sessionArtifactId = firstSync.artifactId;
      await linkSessionToBranch(
        organizationId,
        sessionArtifactId,
        await seedBranch(organizationId, "iss12779-ingest")
      );

      const firstPassAt = new Date(
        firstSync.lastSyncedAt.getTime() +
          BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: firstPassAt,
      });

      await agentSessionsService.upsertSessions(
        context,
        buildIngestPayload(INGEST_REPRICED_UPDATED_AT, INGEST_REPRICED_COST)
      );
      const storedEvents = await withDb((db) =>
        db.agentSessionTokenEvent.findMany({
          where: { agentSessionId: sessionArtifactId },
          select: { estimatedCost: true },
        })
      );
      expect(storedEvents.map((event) => String(event.estimatedCost))).toEqual([
        String(INGEST_REPRICED_COST),
      ]);

      const secondPassAt = new Date(firstPassAt.getTime() + 60_000);
      const summary = await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: secondPassAt,
      });
      expect(summary.sessionsRefreshed).toBe(1);
      const read = await readWindow(
        organizationId,
        [sessionArtifactId],
        undefined,
        secondPassAt
      );
      expect(costOf(read, sessionArtifactId)).toBe(
        String(INGEST_REPRICED_COST)
      );
    });
  });

  it("queues a synced session without reading its history, answering its malformed probe from the partial index", async () => {
    await joinAmbientTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const session = await linkValidSessionToBranch({
        organizationId,
        userId: user.id,
        branchArtifactId: await seedBranch(organizationId, "iss12779-read"),
        label: "iss12779-read",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedEvents(
        session,
        Array.from({ length: SYNCED_HISTORY_EVENTS }, (_, index) => ({
          id: `history-${index}`,
          at: `${DAY_1}T10:00:00.000Z`,
          cost: 1,
        }))
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId,
        now: BATCH_AT,
      });
      await stampSynced([session], SYNC_AT);

      const { pass, explained } = await withDb(async (db) => {
        await db.$executeRaw`SET LOCAL enable_seqscan = off`;
        await db.$executeRaw`SET LOCAL enable_bitmapscan = off`;
        await db.$executeRaw`ANALYZE agent_session_token_events`;
        let selectionPlan: unknown;
        const refreshed = await refreshBranchAnalyticsRollupBatchTx(
          {
            $executeRaw: (statement: Prisma.Sql) => db.$executeRaw(statement),
            $queryRaw: async (statement: Prisma.Sql) => {
              if (statement.text.includes(REFRESH_QUEUE_MARKER)) {
                selectionPlan = await db.$queryRaw(
                  Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`
                );
              }
              return db.$queryRaw(statement);
            },
          } as Parameters<typeof refreshBranchAnalyticsRollupBatchTx>[0],
          { organizationId, now: SYNCED_PASS_AT }
        );
        return { pass: refreshed, explained: selectionPlan };
      });

      expect(pass.sessionsRefreshed).toBe(1);
      expect(sourceRowsTouchedBy(explained)).toBeLessThan(
        SYNCED_HISTORY_EVENTS
      );
      expect(indexNamesIn(explained)).toContain(MALFORMED_EVENTS_INDEX);
    });
  });
});

const SYNCED_HISTORY_EVENTS = 200;
const MALFORMED_EVENTS_INDEX = "agent_session_token_events_malformed_idx";

const INGEST_SESSION_ID = "iss12779-ingest-session";
const INGEST_STARTED_AT = "2026-10-01T10:00:00.000Z";
const INGEST_UPDATED_AT = "2026-10-01T10:30:00.000Z";
const INGEST_REPRICED_UPDATED_AT = "2026-10-01T10:45:00.000Z";
const INGEST_FIRST_COST = 1.5;
const INGEST_REPRICED_COST = 2.25;

type SeedEvent = {
  id: string;
  at: string;
  cost: number | null;
  receivedAt?: Date;
};

type RollupSnapshotRow = {
  session: string;
  branch: string;
  participation: string;
  method: string | null;
  bucketStart: string;
  bucketEnd: string;
  inputTokens: string;
  outputTokens: string;
  cacheReadTokens: string;
  cacheWriteTokens: string;
  estimatedCost: string | null;
  minInputTokens: string | null;
  minOutputTokens: string | null;
  minCacheReadTokens: string | null;
  minCacheWriteTokens: string | null;
  minEstimatedCost: string | null;
  estimatedCostEventCount: number;
  eventCount: number;
  sourceMinEventCreatedAt: string;
  sourceMaxEventCreatedAt: string;
};

type ReadSnapshotRow = Record<string, string | null>;

function linkSessionToBranch(
  organizationId: string,
  sessionArtifactId: string,
  branchArtifactId: string
) {
  return withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sessionArtifactId,
        targetId: branchArtifactId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
      },
      select: { id: true },
    })
  );
}

function seedEvents(sessionArtifactId: string, events: readonly SeedEvent[]) {
  return withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event, index) => ({
        agentSessionId: sessionArtifactId,
        externalEventId: `iss12779-${event.id}`,
        model: "claude-opus-5",
        inputTokens: 100 + index,
        outputTokens: 40 + index,
        cacheReadTokens: 10 * index,
        cacheWriteTokens: index,
        estimatedCost: event.cost,
        eventCreatedAt: new Date(event.at),
        createdAt: event.receivedAt ?? RECEIVED_BEFORE_CUTOFF,
      })),
    })
  );
}

function repriceEvent(sessionArtifactId: string, id: string, cost: number) {
  return withDb((db) =>
    db.agentSessionTokenEvent.update({
      where: {
        agentSessionId_externalEventId: {
          agentSessionId: sessionArtifactId,
          externalEventId: `iss12779-${id}`,
        },
      },
      data: { estimatedCost: cost },
      select: { id: true },
    })
  );
}

function stampSynced(sessionArtifactIds: readonly string[], at: Date) {
  return withDb((db) =>
    db.sessionDetail.updateMany({
      where: { artifactId: { in: [...sessionArtifactIds] } },
      data: { lastSyncedAt: at },
    })
  );
}

async function readSessionAsOf(
  organizationId: string
): Promise<Map<string, number>> {
  const rows = await withDb((db) =>
    db.branchAnalyticsSessionRollup.findMany({
      where: { organizationId, source: BRANCH_ANALYTICS_ROLLUP_SOURCE },
      select: { sessionArtifactId: true, asOf: true },
    })
  );
  const asOf = new Map<string, number>();
  for (const row of rows) {
    asOf.set(
      row.sessionArtifactId,
      Math.max(asOf.get(row.sessionArtifactId) ?? 0, row.asOf.getTime())
    );
  }
  return asOf;
}

async function readEverything(
  organizationId: string,
  servable: readonly string[],
  all: readonly string[]
) {
  return {
    rows: await readRollupSnapshot(organizationId),
    unwindowed: await readWindow(
      organizationId,
      servable,
      undefined,
      SYNCED_PASS_AT
    ),
    wholeDay: await readWindow(
      organizationId,
      servable,
      WHOLE_DAY_WINDOW,
      SYNCED_PASS_AT
    ),
    partialDay: await readWindow(
      organizationId,
      servable,
      PARTIAL_DAY_WINDOW,
      SYNCED_PASS_AT
    ),
    withMalformed: withoutState(
      await withDb((db) =>
        readMaterializedBranchEventAggregates(
          db,
          organizationId,
          all,
          undefined,
          SYNCED_PASS_AT
        )
      )
    ),
  };
}

async function readRollupSnapshot(
  organizationId: string
): Promise<RollupSnapshotRow[]> {
  const rows = await withDb((db) =>
    db.branchAnalyticsSessionRollup.findMany({
      where: { organizationId, source: BRANCH_ANALYTICS_ROLLUP_SOURCE },
    })
  );
  return rows
    .map((row) => ({
      session: row.sessionArtifactId,
      branch: row.branchArtifactId,
      participation: row.branchParticipation,
      method: row.branchParticipationMethod,
      bucketStart: row.bucketStart.toISOString(),
      bucketEnd: row.bucketEnd.toISOString(),
      inputTokens: String(row.inputTokens),
      outputTokens: String(row.outputTokens),
      cacheReadTokens: String(row.cacheReadTokens),
      cacheWriteTokens: String(row.cacheWriteTokens),
      estimatedCost: nullableString(row.estimatedCost),
      minInputTokens: nullableString(row.minInputTokens),
      minOutputTokens: nullableString(row.minOutputTokens),
      minCacheReadTokens: nullableString(row.minCacheReadTokens),
      minCacheWriteTokens: nullableString(row.minCacheWriteTokens),
      minEstimatedCost: nullableString(row.minEstimatedCost),
      estimatedCostEventCount: row.estimatedCostEventCount,
      eventCount: row.eventCount,
      sourceMinEventCreatedAt: row.sourceMinEventCreatedAt.toISOString(),
      sourceMaxEventCreatedAt: row.sourceMaxEventCreatedAt.toISOString(),
    }))
    .sort((left, right) => rowIdentity(left).localeCompare(rowIdentity(right)));
}

async function readWindow(
  organizationId: string,
  sessionIds: readonly string[],
  window: BranchAnalyticsRollupDateWindow | undefined,
  now: Date
): Promise<ReadSnapshotRow[]> {
  const result = await withDb((db) =>
    readMaterializedBranchEventAggregates(
      db,
      organizationId,
      sessionIds,
      window,
      now
    )
  );
  if (result.status !== BranchAnalyticsRollupReadStatus.Available) {
    throw new Error(`expected an available rollup read, got ${result.reason}`);
  }
  return result.rows
    .map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, nullableString(value)])
      )
    )
    .sort((left, right) =>
      String(left.agentSessionId).localeCompare(String(right.agentSessionId))
    );
}

function withoutState(result: BranchAnalyticsRollupReadResult) {
  return result.status === BranchAnalyticsRollupReadStatus.Available
    ? result
    : { status: result.status, reason: result.reason };
}

function costOf(rows: readonly ReadSnapshotRow[], sessionId: string) {
  return normalizedNumber(
    rows.find((row) => row.agentSessionId === sessionId)?.sumEstimatedCost
  );
}

function eventsOf(rows: readonly ReadSnapshotRow[], sessionId: string) {
  return normalizedNumber(
    rows.find((row) => row.agentSessionId === sessionId)?.eventCount
  );
}

function normalizedNumber(value: string | null | undefined): string | null {
  return value === null || value === undefined ? null : String(Number(value));
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function rowIdentity(row: RollupSnapshotRow): string {
  return [row.session, row.branch, row.participation, row.bucketStart].join(
    "|"
  );
}

function buildIngestPayload(
  updatedAt: string,
  firstEventCost: number
): DesktopAgentSessionsPayload {
  const session: SyncedAgentSession = {
    externalSessionId: INGEST_SESSION_ID,
    name: "ISS-12779 ingest reprice",
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss12779",
    model: "claude-opus-5",
    startedAt: INGEST_STARTED_AT,
    updatedAt,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    tokenEvents: [
      {
        externalEventId: "iss12779-ingest-event",
        model: "claude-opus-5",
        inputTokens: 120,
        outputTokens: 60,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: firstEventCost,
        createdAt: INGEST_STARTED_AT,
      },
    ],
  };
  const payload = {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "5d0c2f7e-12a9-4b8e-9c31-7a4e2b9d1f60",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  } satisfies DesktopAgentSessionsPayload;
  const parsed = desktopAgentSessionsPayloadObjectSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(
      `invalid integration payload: ${JSON.stringify(parsed.error.issues)}`
    );
  }
  return payload;
}
