import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import {
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALLOCATION_FIXTURE_DAY_ONE,
  ALLOCATION_FIXTURE_MODEL,
  type AllocationFixture,
  seedAllocationFixture,
} from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import { observeStatements } from "@/__tests__/support/db-statement-observer";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { allocateSessionUsage } from "./session-allocation-service";

const tracker = createCommittedTestOrganizationTracker();
const ASTRAL = "\u{1F600}";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13850 allocation by session id",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("hands Node the same rows and parameters for a session of 4 events as for one of 400", async () => {
      const measured: { rows: number; parameterBytes: number }[] = [];
      for (const count of [4, 400]) {
        const fixture = await seedAllocationFixture(await tracker.create());
        await insertEvents(
          fixture,
          Array.from({ length: count }, (_, index) => ({
            id: `evt-${index}`,
            sourceIdentity: available([`entry-${index}`]),
          }))
        );
        await planSegment(fixture);
        const { result, statements } = await observeStatements(() =>
          allocateSessionUsage(fixture)
        );
        expect(result.ok && result.value.unitCount).toBe(count * 2);
        expect(
          result.ok && result.value.allocation.recipients[0]?.provenTokens
        ).toBe(count * 120);
        measured.push({
          rows: statements.reduce((sum, statement) => sum + statement.rows, 0),
          parameterBytes: statements.reduce(
            (sum, statement) =>
              sum +
              statement.values.reduce<number>(
                (bytes, value) => bytes + String(value).length,
                0
              ),
            0
          ),
        });
      }

      expect(measured[1]).toEqual(measured[0]);
    });

    it("fails the read on a stored cost that is not a number, naming its event", async () => {
      const fixture = await seedAllocationFixture(await tracker.create());
      await insertEvents(fixture, [
        { id: "fine", sourceIdentity: available(["entry-1"]) },
        { id: "nan", sourceIdentity: available(["entry-2"]) },
      ]);
      await withDb(
        (db) => db.$executeRaw`
        UPDATE agent_session_token_events SET estimated_cost = 'NaN'
        WHERE agent_session_id = ${fixture.agentSessionId}::uuid
          AND external_event_id = 'nan'`
      );

      expect(await allocateSessionUsage(fixture)).toEqual({
        ok: false,
        error: {
          kind: ReconciliationFailureKind.InvalidPrice,
          sourceKey: "event:nan",
          priceKey: ALLOCATION_FIXTURE_MODEL,
        },
      });
    });

    it.each([
      ["a valid identity", available(["shared"]), true],
      [
        "an identity with a key the schema does not allow",
        { ...available(["shared"]), extra: true },
        false,
      ],
      ["a whitespace-only record id", available(["　 \t"]), false],
      ["no record id", available([]), false],
      ["65 record ids", available(Array.from({ length: 65 }, String)), false],
      [
        "a 2048-unit record id of astral characters",
        available([ASTRAL.repeat(1024)]),
        true,
      ],
      [
        "a 2050-unit record id of astral characters",
        available([ASTRAL.repeat(1025)]),
        false,
      ],
      [
        "an unavailable identity",
        {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
        },
        false,
      ],
    ])(
      "keys two events sharing %s as one source only when the identity is valid",
      async (_label, sourceIdentity, collides) => {
        const fixture = await seedAllocationFixture(await tracker.create());
        await insertEvents(fixture, [
          { id: "first", sourceIdentity },
          { id: "second", sourceIdentity },
        ]);

        const result = await allocateSessionUsage(fixture);

        expect(!result.ok && result.error.kind).toBe(
          collides ? ReconciliationFailureKind.DuplicateSource : false
        );
      }
    );
  }
);

function available(sourceRecordIds: string[]) {
  return {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: claudeTranscriptEntryUuidScheme,
    sourceRecordIds,
  };
}

function insertEvents(
  fixture: AllocationFixture,
  events: readonly { id: string; sourceIdentity: Prisma.InputJsonValue }[]
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: fixture.agentSessionId,
        externalEventId: event.id,
        model: ALLOCATION_FIXTURE_MODEL,
        inputTokens: 100n,
        outputTokens: 20n,
        estimatedCost: new Prisma.Decimal("0.000400"),
        sourceIdentity: event.sourceIdentity,
        eventCreatedAt: new Date(ALLOCATION_FIXTURE_DAY_ONE),
      })),
    })
  );
}

function planSegment(fixture: AllocationFixture): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionActivitySegment.create({
      data: {
        agentSessionId: fixture.agentSessionId,
        phase: ACTIVITY_PHASE.Plan,
        startMs: BigInt(ALLOCATION_FIXTURE_DAY_ONE - HOUR_MS),
        endMs: BigInt(ALLOCATION_FIXTURE_DAY_ONE + HOUR_MS),
        confidence: 1,
        evidenceLayers: [],
        classifierVersion: 1,
      },
      select: { id: true },
    })
  );
}

const HOUR_MS = 3_600_000;
