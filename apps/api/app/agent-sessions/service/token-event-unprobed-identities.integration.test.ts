import type { SyncedAgentSessionTokenEvent } from "@repo/api/src/types/agent-session";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, describe, expect, it } from "vitest";
import {
  availableSourceIdentity as available,
  createTokenEventSyncContext,
  sourceIdentityTokenEvent as event,
  FIRST_EVENT_AT,
  readTokenEventRows as readRows,
  syncTokenEvents as sync,
  type TokenEventSyncContext,
} from "@/__tests__/support/agent-sessions/token-event-source-identity.test-fixtures";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import {
  explainAnalyzeRolledBackStatement,
  relationScans,
} from "@/__tests__/utils/explain-plan";

const organizations = createCommittedTestOrganizationTracker();
const TARGET_SESSION = "ext-iss14750-target";
const CROWD_SESSION = "ext-iss14750-crowd";
const PARITY_SESSION = "ext-iss14750-parity";
const TARGET_LEGACY_ROWS = 20;
const TARGET_AVAILABLE_ROWS = 20;
const TARGET_STORED_ROWS = TARGET_LEGACY_ROWS + TARGET_AVAILABLE_ROWS;
const CROWD_LEGACY_ROWS = 5000;
const PROBE_CLAUSES = 2;
const PROBE_SECOND = 100;
const TOKEN_EVENT_INSERT = /INSERT INTO agent_session_token_events/i;

const LEGACY: TokenSourceIdentity = {
  availability: TokenSourceIdentityAvailability.Unavailable,
  reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
};
const MALFORMED: TokenSourceIdentity = {
  availability: TokenSourceIdentityAvailability.Unavailable,
  reason: TokenSourceIdentityUnavailableReason.Malformed,
};

describe.skipIf(!keys().DATABASE_URL)(
  "token events without an available source identity (ISS-14750)",
  () => {
    afterAll(() => organizations.cleanup());

    it(`a non-available row never reaches the dedupe probe, so a chunk holding one legacy row reads at most ${PROBE_CLAUSES * TARGET_STORED_ROWS} token-event rows beside ${CROWD_LEGACY_ROWS} rows sharing the legacy identity`, async () => {
      const context = await seedSharedLegacyCorpus();
      const probe = [
        event("probe-legacy", PROBE_SECOND, { sourceIdentity: LEGACY }),
        event("probe-new-a", PROBE_SECOND + 1),
        event("probe-new-b", PROBE_SECOND + 2),
        event("probe-hit", PROBE_SECOND + 3, {
          sourceIdentity: available(`available-${TARGET_LEGACY_ROWS}-entry`),
        }),
      ];

      const { statements } = await observeStatements(() =>
        joinAmbientTransactionForSessionSyncWrites(() =>
          sync(context, TARGET_SESSION, "2026-11-09T22:00:00.000Z", probe)
        )
      );

      const inserts = matching(statements, TOKEN_EVENT_INSERT);
      expect(inserts).toHaveLength(1);
      const [insert] = inserts;
      if (!insert) {
        throw new Error("the chunk issued no token-event insert");
      }
      const rowsRead = relationScans(
        await explainAnalyzeRolledBackStatement(insert),
        "agent_session_token_events"
      ).reduce(
        (total, scan) =>
          total +
          ((scan["Actual Rows"] ?? 0) + (scan["Rows Removed by Filter"] ?? 0)) *
            (scan["Actual Loops"] ?? 0),
        0
      );
      expect(rowsRead).toBeLessThanOrEqual(PROBE_CLAUSES * TARGET_STORED_ROWS);
    });

    it("stores the same rows for a chunk mixing available hits, new available rows, legacy, malformed and absent identities", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createTokenEventSyncContext();
        const stored = [
          event("stored-available", 0),
          event("stored-legacy", 1, { sourceIdentity: LEGACY }),
        ];
        await sync(context, PARITY_SESSION, "2026-11-09T21:00:00.000Z", stored);
        const storedIds = new Set(
          (await readRows(context, PARITY_SESSION)).map((row) => row.id)
        );
        const inserted = [
          event("legacy", 2, { sourceIdentity: LEGACY }),
          event("available-new", 4),
          event("malformed", 5, { sourceIdentity: MALFORMED }),
          event("no-identity", 6, { sourceIdentity: undefined }),
          event("twice-first", 7, { sourceIdentity: available("twice-entry") }),
        ];

        await sync(context, PARITY_SESSION, "2026-11-09T21:30:00.000Z", [
          ...stored,
          ...inserted,
          event("available-hit", 3, {
            sourceIdentity: available("stored-available-entry"),
          }),
          event("twice-second", 8, {
            sourceIdentity: available("twice-entry"),
          }),
        ]);

        const rows = await readRows(context, PARITY_SESSION);
        expect(byExternalId(rows.map(toStoredShape))).toEqual(
          byExternalId([...stored, ...inserted].map(toExpectedShape))
        );
        const added = rows.filter((row) => !storedIds.has(row.id));
        expect(
          [...added]
            .sort((left, right) => (left.id < right.id ? -1 : 1))
            .map((row) => row.externalEventId)
        ).toEqual(inserted.map((row) => row.externalEventId));
      });
    });
  }
);

async function seedSharedLegacyCorpus(): Promise<TokenEventSyncContext> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss14750-machine"
  );
  const context = { organizationId, userId: user.id, computeTargetId };
  await sync(context, TARGET_SESSION, "2026-11-09T21:00:00.000Z", [
    ...Array.from({ length: TARGET_LEGACY_ROWS }, (_, index) =>
      event(`legacy-${index}`, index, { sourceIdentity: LEGACY })
    ),
    ...Array.from({ length: TARGET_AVAILABLE_ROWS }, (_, index) =>
      event(
        `available-${TARGET_LEGACY_ROWS + index}`,
        TARGET_LEGACY_ROWS + index
      )
    ),
  ]);
  await sync(context, CROWD_SESSION, "2026-11-09T21:00:00.000Z", [
    event("crowd-seed", 0, { sourceIdentity: LEGACY }),
  ]);
  const [crowdSeed] = await readRows(context, CROWD_SESSION);
  if (!crowdSeed) {
    throw new Error("the crowd session stored no token event");
  }
  await withDb(async (db) => {
    await db.agentSessionTokenEvent.createMany({
      data: Array.from({ length: CROWD_LEGACY_ROWS }, (_, index) => ({
        id: v7(),
        agentSessionId: crowdSeed.agentSessionId,
        externalEventId: `crowd-${index}`,
        model: "claude-opus-4",
        eventCreatedAt: new Date(FIRST_EVENT_AT + (index + 1) * 1000),
        sourceIdentity: LEGACY,
      })),
    });
    await db.$executeRawUnsafe("ANALYZE agent_session_token_events");
  });
  return context;
}

function toStoredShape(
  row: Awaited<ReturnType<typeof readRows>>[number]
): StoredShape {
  return {
    externalEventId: row.externalEventId,
    sourceIdentity: row.sourceIdentity,
    eventCreatedAt: row.eventCreatedAt.toISOString(),
    usage: [
      row.inputTokens,
      row.outputTokens,
      row.cacheReadTokens,
      row.cacheWriteTokens,
    ].map(Number),
    estimatedCost: row.estimatedCost?.toString() ?? null,
  };
}

function toExpectedShape(sent: SyncedAgentSessionTokenEvent): StoredShape {
  return {
    externalEventId: sent.externalEventId,
    sourceIdentity: sent.sourceIdentity ?? null,
    eventCreatedAt: sent.createdAt,
    usage: [
      sent.inputTokens,
      sent.outputTokens,
      sent.cacheReadTokens,
      sent.cacheWriteTokens,
    ],
    estimatedCost: sent.estimatedCostUsd?.toString() ?? null,
  };
}

function byExternalId(rows: readonly StoredShape[]): StoredShape[] {
  return [...rows].sort((left, right) =>
    left.externalEventId < right.externalEventId ? -1 : 1
  );
}

type StoredShape = {
  externalEventId: string;
  sourceIdentity: unknown;
  eventCreatedAt: string;
  usage: number[];
  estimatedCost: string | null;
};
