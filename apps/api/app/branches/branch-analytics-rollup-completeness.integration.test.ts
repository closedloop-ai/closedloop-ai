import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { sourceRowsTouchedBy } from "@/__tests__/support/branches/branch-analytics-rollup.test-explain";
import {
  BATCH_AT,
  buildEvent,
  RECEIVED_AFTER_CUTOFF,
  RECEIVED_BEFORE_CUTOFF,
  readAggregates,
  readAvailableAggregates,
  readRollupRows,
  SECOND_BATCH_AT,
  SEEDED_SYNCED_AT,
  type SeededEvent,
  seedLinkedBranchSession,
  seedTokenEvents,
  totalsFor,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-fixtures";
import {
  COMPLETENESS_GATE_MARKER,
  REFRESH_QUEUE_MARKER,
  SOURCE_WATERMARK_MARKER,
} from "@/__tests__/support/branches/branch-analytics-rollup.test-markers";
import {
  autoRollbackTransactionJoining,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import {
  readMaterializedBranchEventAggregates,
  refreshBranchAnalyticsRollupBatch,
  refreshBranchAnalyticsRollupBatchTx,
  refreshBranchAnalyticsSessionRollupsTx,
} from "@/app/branches/branch-analytics-rollup";
import {
  BRANCH_ANALYTICS_ROLLUP_MAX_STALENESS_MS,
  BranchAnalyticsRollupFailureCategory,
  BranchAnalyticsRollupReadStatus,
  BranchAnalyticsRollupUnavailableReason,
} from "@/app/branches/branch-analytics-rollup-contract";
import { recordBranchAnalyticsRollupFailure } from "@/app/branches/branch-analytics-rollup-write";

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases pin the completeness gate over malformed and late events, not the per-batch commit boundary or its timeout, which have no committed-fixture coverage anywhere yet"
);

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("branch analytics rollup completeness (ISS-10565)", () => {
  afterAll(async () => {
    await withDb((db) => db.$executeRaw`ANALYZE agent_session_token_events`);
  });

  it("gates a read with one source probe per session, however many events each session holds", async () => {
    await joinAmbientTransaction(async () => {
      const eventsPerSession = 40;
      const seed = await seedLinkedBranchSession({
        label: "gate-cost",
        events: manyEvents("first", eventsPerSession),
      });
      const secondSessionId = await linkValidSessionToBranch({
        organizationId: seed.organizationId,
        userId: seed.userId,
        branchArtifactId: seed.branchArtifactId,
        label: "gate-cost-second",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedTokenEvents(
        secondSessionId,
        manyEvents("second", eventsPerSession)
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      const sessionIds = [seed.sessionArtifactId, secondSessionId];

      const sourceRowsTouched = await withDb(async (db) => {
        await db.$executeRaw`SET LOCAL enable_seqscan = off`;
        await db.$executeRaw`SET LOCAL enable_bitmapscan = off`;
        await db.$executeRaw`SET LOCAL enable_sort = off`;
        let touched: number | undefined;
        const result = await readMaterializedBranchEventAggregates(
          {
            $queryRaw: async (statement: Prisma.Sql) => {
              if (statement.text.includes(COMPLETENESS_GATE_MARKER)) {
                touched = sourceRowsTouchedBy(
                  await db.$queryRaw(
                    Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`
                  )
                );
              }
              return db.$queryRaw(statement);
            },
          } as Parameters<typeof readMaterializedBranchEventAggregates>[0],
          seed.organizationId,
          sessionIds,
          undefined,
          BATCH_AT
        );
        expect(result.status).toBe(BranchAnalyticsRollupReadStatus.Available);
        return touched;
      });

      expect(sourceRowsTouched).toBe(sessionIds.length);
    });
  });

  it("re-materializes a session whose late event landed below its watermark, on the very next pass", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "out-of-order",
        events: [
          buildEvent({
            suffix: "newest-first",
            inputTokens: 100,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T11:30:00.000Z"),
          }),
        ],
      });
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });

      await seedTokenEvents(seed.sessionArtifactId, [
        buildEvent({
          suffix: "older-arrives-later",
          inputTokens: 900,
          outputTokens: 400,
          estimatedCost: 9,
          eventCreatedAt: new Date("2026-08-01T11:00:00.000Z"),
          createdAt: RECEIVED_AFTER_CUTOFF,
        }),
      ]);

      const secondPass = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: SECOND_BATCH_AT,
        sessionLimit: 1,
      });
      expect(secondPass.sessionsRefreshed).toBe(1);
      expect(secondPass.complete).toBe(true);

      const served = await readAvailableAggregates(
        seed.organizationId,
        [seed.sessionArtifactId],
        SECOND_BATCH_AT
      );
      expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
        eventCount: 2,
        inputTokens: 1000,
        estimatedCost: 10,
      });
    });
  });

  it("drops a materialized session's rows once a malformed event arrives, and keeps serving its sibling", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "turns-malformed",
        events: [
          buildEvent({
            suffix: "valid",
            inputTokens: 100,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T11:30:00.000Z"),
          }),
        ],
      });
      const siblingSessionId = await linkValidSessionToBranch({
        organizationId: seed.organizationId,
        userId: seed.userId,
        branchArtifactId: seed.branchArtifactId,
        label: "turns-malformed-sibling",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedTokenEvents(siblingSessionId, [
        buildEvent({
          suffix: "sibling",
          inputTokens: 900,
          outputTokens: 400,
          estimatedCost: 9,
          eventCreatedAt: new Date("2026-08-01T11:31:00.000Z"),
        }),
      ]);
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      expect(
        await readAvailableAggregates(
          seed.organizationId,
          [seed.sessionArtifactId, siblingSessionId],
          BATCH_AT
        )
      ).toHaveLength(2);

      await seedTokenEvents(seed.sessionArtifactId, [
        buildEvent({
          suffix: "negative-tokens-later",
          inputTokens: -5,
          outputTokens: 50,
          estimatedCost: 1,
          eventCreatedAt: new Date("2026-08-01T11:00:00.000Z"),
          createdAt: RECEIVED_AFTER_CUTOFF,
        }),
      ]);
      const secondPass = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: SECOND_BATCH_AT,
      });
      expect(secondPass.sessionsRefreshed).toBe(0);

      const refused = await readAggregates(
        seed.organizationId,
        [seed.sessionArtifactId],
        SECOND_BATCH_AT
      );
      expect(refused).toMatchObject({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
      });
      const served = await readAvailableAggregates(
        seed.organizationId,
        [siblingSessionId],
        SECOND_BATCH_AT
      );
      expect(totalsFor(served, siblingSessionId)).toMatchObject({
        eventCount: 1,
        inputTokens: 900,
      });
    });
  });

  it("writes no rollup row for a malformed session even when a caller asks for it by id", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "writer-invariant",
        events: [
          buildEvent({
            suffix: "valid",
            inputTokens: 100,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T11:30:00.000Z"),
          }),
          buildEvent({
            suffix: "negative-tokens",
            inputTokens: -5,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T11:35:00.000Z"),
          }),
        ],
      });

      const written = await withDb.tx((tx) =>
        refreshBranchAnalyticsSessionRollupsTx(tx, {
          organizationId: seed.organizationId,
          sessionArtifactIds: [seed.sessionArtifactId],
          asOf: BATCH_AT,
        })
      );
      expect(written.upsertedRows).toBe(0);
      expect(await readRollupRows(seed.organizationId)).toHaveLength(0);
    });
  });

  it("refuses a session whose every event is malformed instead of serving it as zero usage", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "all-malformed",
        events: [
          buildEvent({
            suffix: "negative-tokens",
            inputTokens: -5,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T11:30:00.000Z"),
          }),
        ],
      });
      const siblingSessionId = await linkValidSessionToBranch({
        organizationId: seed.organizationId,
        userId: seed.userId,
        branchArtifactId: seed.branchArtifactId,
        label: "all-malformed-sibling",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedTokenEvents(siblingSessionId, [
        buildEvent({
          suffix: "sibling",
          inputTokens: 900,
          outputTokens: 400,
          estimatedCost: 9,
          eventCreatedAt: new Date("2026-08-01T11:31:00.000Z"),
        }),
      ]);
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });

      const refused = await readAggregates(
        seed.organizationId,
        [seed.sessionArtifactId, siblingSessionId],
        BATCH_AT
      );
      expect(refused).toMatchObject({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
      });
      expect(
        await readAvailableAggregates(
          seed.organizationId,
          [siblingSessionId],
          BATCH_AT
        )
      ).toHaveLength(1);
    });
  });

  it.each([false, true])(
    "does not let a malformed session hold the organization stale (mixed=%s)",
    async (mixed) => {
      await joinAmbientTransaction(async () => {
        const seed = await seedLinkedBranchSession({
          label: "lag-anchor",
          events: [
            buildEvent({
              suffix: "valid",
              inputTokens: 100,
              outputTokens: 50,
              estimatedCost: 1,
              eventCreatedAt: new Date("2026-08-01T11:30:00.000Z"),
            }),
          ],
        });
        const malformedSessionId = await linkValidSessionToBranch({
          organizationId: seed.organizationId,
          userId: seed.userId,
          branchArtifactId: seed.branchArtifactId,
          label: "lag-anchor-malformed",
          linkKind: SessionArtifactLinkKind.SessionPr,
          lastSyncedAt: SEEDED_SYNCED_AT,
        });
        await seedTokenEvents(malformedSessionId, [
          buildEvent({
            suffix: "negative-tokens-newest",
            inputTokens: -5,
            outputTokens: 50,
            estimatedCost: 1,
            eventCreatedAt: new Date("2026-08-01T13:00:00.000Z"),
          }),
        ]);
        if (mixed) {
          await seedTokenEvents(malformedSessionId, [
            buildEvent({
              suffix: "valid-newest-in-malformed-session",
              inputTokens: 10,
              outputTokens: 5,
              estimatedCost: 1,
              eventCreatedAt: new Date("2026-08-01T13:01:00.000Z"),
            }),
          ]);
        }

        const pass = await refreshBranchAnalyticsRollupBatch({
          organizationId: seed.organizationId,
          now: BATCH_AT,
        });
        expect(pass.lagSeconds).toBe(0);

        const served = await readAvailableAggregates(
          seed.organizationId,
          [seed.sessionArtifactId],
          BATCH_AT
        );
        expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
          eventCount: 1,
          inputTokens: 100,
        });
      });
    }
  );

  it("materializes valid events until a malformed event reaches the same receive cutoff", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "malformed-receive-cutoff",
        events: [
          ...manyEvents("valid-at-cutoff", 1),
          buildEvent({
            suffix: "malformed-after-cutoff",
            inputTokens: -1,
            outputTokens: 0,
            estimatedCost: 0,
            eventCreatedAt: new Date("2026-08-01T09:00:00.000Z"),
            createdAt: RECEIVED_AFTER_CUTOFF,
          }),
        ],
      });
      const first = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      expect(first.upsertedRows).toBe(1);
      expect(
        await readAvailableAggregates(
          seed.organizationId,
          [seed.sessionArtifactId],
          BATCH_AT
        )
      ).toHaveLength(1);
      const second = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: SECOND_BATCH_AT,
      });
      expect(second.deletedRows).toBe(1);
      expect(await readRollupRows(seed.organizationId)).toHaveLength(0);
    });
  });

  it("returns scalar refresh evidence for a replay with thousands of malformed events", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "malformed-replay",
        events: manyEvents("before-replay", 1),
      });
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      await seedTokenEvents(
        seed.sessionArtifactId,
        manyEvents("malformed-replay", 2048).map((event) => ({
          ...event,
          inputTokens: -1,
          createdAt: RECEIVED_AFTER_CUTOFF,
        }))
      );
      let watermarkRows: unknown;
      const pass = await withDb.tx((tx) =>
        refreshBranchAnalyticsRollupBatchTx(
          {
            $executeRaw: tx.$executeRaw.bind(tx),
            $queryRaw: async (statement: Prisma.Sql) => {
              const rows = await tx.$queryRaw(statement);
              if (
                statement.text.includes('AS "sourceWatermarkEventCreatedAt"')
              ) {
                watermarkRows = rows;
              }
              return rows;
            },
          } as Parameters<typeof refreshBranchAnalyticsRollupBatchTx>[0],
          { organizationId: seed.organizationId, now: SECOND_BATCH_AT }
        )
      );
      expect(watermarkRows).toEqual([
        {
          sourceWatermarkEventCreatedAt: null,
          malformedSessionCount: 1n,
          purgedRows: 1n,
          sessionRefreshBatch: [],
        },
      ]);
      expect(pass.deletedRows).toBe(1);
      expect(pass.sessionsRefreshed).toBe(0);
      expect(await readRollupRows(seed.organizationId)).toHaveLength(0);
    });
  });

  it("re-reads only the history of a session that received an event since it was materialized or last confirmed", async () => {
    const exerciseRefreshCost = async () => {
      const activeEvents = 40;
      const quietEvents = 200;
      const seed = await seedLinkedBranchSession({
        label: "refresh-cost",
        events: manyEvents("active", activeEvents, RECEIVED_LONG_BEFORE_CUTOFF),
      });
      const quietSessionId = await linkValidSessionToBranch({
        organizationId: seed.organizationId,
        userId: seed.userId,
        branchArtifactId: seed.branchArtifactId,
        label: "refresh-cost-quiet",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedTokenEvents(
        quietSessionId,
        manyEvents("quiet", quietEvents, RECEIVED_INSIDE_OVERLAP)
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      await seedTokenEvents(seed.sessionArtifactId, [
        lateActiveEvent("active-late", RECEIVED_AFTER_CUTOFF),
      ]);
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: SECOND_BATCH_AT,
      });
      await seedTokenEvents(seed.sessionArtifactId, [
        lateActiveEvent("active-later", RECEIVED_AFTER_SECOND_BATCH),
      ]);

      const sourceRowsByStatement = await withDb(async (db) => {
        await db.$executeRaw`SET LOCAL enable_seqscan = off`;
        await db.$executeRaw`SET LOCAL enable_bitmapscan = off`;
        await db.$executeRaw`SET LOCAL enable_sort = off`;
        await db.$executeRaw`SET LOCAL enable_nestloop = off`;
        await db.$executeRaw`SET LOCAL enable_mergejoin = off`;
        await db.$executeRaw`ANALYZE agent_session_token_events`;
        const touched = new Map<string, number>();
        const pass = await refreshBranchAnalyticsRollupBatchTx(
          {
            $executeRaw: (statement: Prisma.Sql) => db.$executeRaw(statement),
            $queryRaw: async (statement: Prisma.Sql) => {
              const markers = REFRESH_PASS_SOURCE_MARKERS.filter((candidate) =>
                statement.text.includes(candidate)
              );
              if (markers.length > 0) {
                const sourceRowsTouched = sourceRowsTouchedBy(
                  await db.$queryRaw(
                    Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`
                  )
                );
                for (const marker of markers) {
                  touched.set(marker, sourceRowsTouched);
                }
              }
              return db.$queryRaw(statement);
            },
          } as Parameters<typeof refreshBranchAnalyticsRollupBatchTx>[0],
          { organizationId: seed.organizationId, now: THIRD_BATCH_AT }
        );
        expect(pass.sessionsRefreshed).toBe(1);
        return touched;
      });

      for (const marker of REFRESH_PASS_SOURCE_MARKERS) {
        expect(sourceRowsByStatement.get(marker)).toBeGreaterThanOrEqual(
          activeEvents + 2
        );
        expect(sourceRowsByStatement.get(marker)).toBeLessThan(quietEvents);
      }
      const served = await readAvailableAggregates(
        seed.organizationId,
        [seed.sessionArtifactId],
        THIRD_BATCH_AT
      );
      expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
        eventCount: activeEvents + 2,
      });
    };
    await joinAmbientTransaction(exerciseRefreshCost, { timeout: 20_000 });
  });

  it("re-materializes an event stamped before a pass's cutoff that committed after that pass read the session", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "late-commit",
        events: manyEvents("settled", 1, RECEIVED_LONG_BEFORE_CUTOFF),
      });
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });

      await seedTokenEvents(seed.sessionArtifactId, [
        buildEvent({
          suffix: "stamped-before-cutoff",
          inputTokens: 900,
          outputTokens: 400,
          estimatedCost: 9,
          eventCreatedAt: new Date("2026-08-01T09:00:00.000Z"),
          createdAt: RECEIVED_BEFORE_CUTOFF,
        }),
      ]);
      const secondPass = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: SECOND_BATCH_AT,
      });
      expect(secondPass.sessionsRefreshed).toBe(1);

      const served = await readAvailableAggregates(
        seed.organizationId,
        [seed.sessionArtifactId],
        SECOND_BATCH_AT
      );
      expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
        eventCount: 2,
        inputTokens: 910,
      });
    });
  });

  it("still finds a changed session a full batch left behind once its event is older than the overlap", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "bound-cut",
        events: manyEvents("first", 1, RECEIVED_LONG_BEFORE_CUTOFF),
      });
      const secondSessionId = await linkValidSessionToBranch({
        organizationId: seed.organizationId,
        userId: seed.userId,
        branchArtifactId: seed.branchArtifactId,
        label: "bound-cut-second",
        linkKind: SessionArtifactLinkKind.SessionPr,
        lastSyncedAt: SEEDED_SYNCED_AT,
      });
      await seedTokenEvents(
        secondSessionId,
        manyEvents("second", 1, RECEIVED_LONG_BEFORE_CUTOFF)
      );
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      await seedTokenEvents(seed.sessionArtifactId, [
        lateActiveEvent("first-late", RECEIVED_AFTER_CUTOFF),
      ]);
      await seedTokenEvents(secondSessionId, [
        lateActiveEvent("second-late", RECEIVED_AFTER_CUTOFF),
      ]);

      const bounded = await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: PAST_OVERLAP_BATCH_AT,
        sessionLimit: 1,
      });
      expect(bounded.sessionsRefreshed).toBe(1);
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: AFTER_BOUNDED_BATCH_AT,
      });

      const served = await readAvailableAggregates(
        seed.organizationId,
        [seed.sessionArtifactId, secondSessionId],
        AFTER_BOUNDED_BATCH_AT
      );
      expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
        eventCount: 2,
      });
      expect(totalsFor(served, secondSessionId)).toMatchObject({
        eventCount: 2,
      });
    });
  });

  it("keeps serving the last materialized rollup after a refresh pass fails, until it ages past the staleness ceiling, and refuses an organization that never had one", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "failed-pass",
        events: manyEvents("served", 1),
      });
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      await recordBranchAnalyticsRollupFailure(
        seed.organizationId,
        new Error("refresh transaction closed"),
        SECOND_BATCH_AT
      );
      const served = await readAvailableAggregates(
        seed.organizationId,
        [seed.sessionArtifactId],
        SECOND_BATCH_AT
      );
      expect(totalsFor(served, seed.sessionArtifactId)).toMatchObject({
        eventCount: 1,
      });

      const pastStaleness = new Date(
        BATCH_AT.getTime() + BRANCH_ANALYTICS_ROLLUP_MAX_STALENESS_MS + 60_000
      );
      await recordBranchAnalyticsRollupFailure(
        seed.organizationId,
        new Error("refresh transaction closed"),
        pastStaleness
      );
      expect(
        await readAggregates(
          seed.organizationId,
          [seed.sessionArtifactId],
          pastStaleness
        )
      ).toMatchObject({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: BranchAnalyticsRollupUnavailableReason.StaleClock,
      });

      const neverRolledUp = await seedLinkedBranchSession({
        label: "failed-first-pass",
        events: manyEvents("unserved", 1),
      });
      await recordBranchAnalyticsRollupFailure(
        neverRolledUp.organizationId,
        new Error("refresh transaction closed"),
        SECOND_BATCH_AT
      );
      expect(
        await readAggregates(
          neverRolledUp.organizationId,
          [neverRolledUp.sessionArtifactId],
          SECOND_BATCH_AT
        )
      ).toMatchObject({
        status: BranchAnalyticsRollupReadStatus.Unavailable,
        reason: BranchAnalyticsRollupUnavailableReason.StateError,
      });
    });
  });

  it("keeps the newer failure when an older one finishes after it", async () => {
    await joinAmbientTransaction(async () => {
      const seed = await seedLinkedBranchSession({
        label: "failure-order",
        events: manyEvents("served", 1),
      });
      await refreshBranchAnalyticsRollupBatch({
        organizationId: seed.organizationId,
        now: BATCH_AT,
      });
      await recordBranchAnalyticsRollupFailure(
        seed.organizationId,
        Object.assign(new Error("Transaction already closed"), {
          code: "P2028",
        }),
        SECOND_BATCH_AT
      );
      await recordBranchAnalyticsRollupFailure(
        seed.organizationId,
        new Error("refresh transaction closed"),
        OLDER_FAILURE_AT
      );

      expect(await readRollupFailure(seed.organizationId)).toEqual({
        lastErrorAt: SECOND_BATCH_AT,
        lastErrorCode: `${BranchAnalyticsRollupFailureCategory.PrismaCodePrefix}P2028`,
      });
    });
  });
});

const RECEIVED_LONG_BEFORE_CUTOFF = new Date("2026-08-01T11:00:00.000Z");
const RECEIVED_INSIDE_OVERLAP = new Date("2026-08-01T11:50:00.000Z");
const RECEIVED_AFTER_SECOND_BATCH = new Date("2026-08-01T12:10:00.000Z");
const THIRD_BATCH_AT = new Date("2026-08-01T12:12:00.000Z");
const PAST_OVERLAP_BATCH_AT = new Date("2026-08-01T12:30:00.000Z");
const AFTER_BOUNDED_BATCH_AT = new Date("2026-08-01T12:35:00.000Z");
const OLDER_FAILURE_AT = new Date("2026-08-01T12:03:00.000Z");

const REFRESH_PASS_SOURCE_MARKERS = [
  SOURCE_WATERMARK_MARKER,
  REFRESH_QUEUE_MARKER,
] as const;

function lateActiveEvent(suffix: string, createdAt: Date): SeededEvent {
  return buildEvent({
    suffix,
    inputTokens: 10,
    outputTokens: 5,
    estimatedCost: 1,
    eventCreatedAt: new Date("2026-08-01T09:00:00.000Z"),
    createdAt,
  });
}

function manyEvents(
  suffix: string,
  count: number,
  createdAt?: Date
): SeededEvent[] {
  return Array.from({ length: count }, (_, index) =>
    buildEvent({
      suffix: `${suffix}-${index}`,
      inputTokens: 10,
      outputTokens: 5,
      estimatedCost: 1,
      eventCreatedAt: new Date(Date.UTC(2026, 7, 1, 10, 0, index)),
      createdAt,
    })
  );
}

function readRollupFailure(
  organizationId: string
): Promise<{ lastErrorAt: Date | null; lastErrorCode: string | null } | null> {
  return withDb((db) =>
    db.branchAnalyticsRollupState.findUnique({
      where: { organizationId },
      select: { lastErrorAt: true, lastErrorCode: true },
    })
  );
}
