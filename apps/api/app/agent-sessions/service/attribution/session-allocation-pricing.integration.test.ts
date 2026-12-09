import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { seedAllocationFixture } from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { allocateSessionUsage } from "./session-allocation-service";

const tracker = createCommittedTestOrganizationTracker();
const PRICED_MODEL = "claude-sonnet-4-20250514";
const UNPRICEABLE_MODEL = "not-a-real-model";
const AT = new Date("2026-10-16T12:00:00.000Z");

type PricedEvent = {
  id: string;
  model?: string;
  input?: bigint;
  output?: bigint;
  cacheRead?: bigint;
  cacheWrite?: bigint;
  cost?: string | null;
};

async function priceSession(events: readonly PricedEvent[]) {
  const fixture = await seedAllocationFixture(await tracker.create());
  await withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: fixture.agentSessionId,
        externalEventId: event.id,
        model: event.model ?? PRICED_MODEL,
        inputTokens: event.input ?? 100n,
        outputTokens: event.output ?? 50n,
        cacheReadTokens: event.cacheRead ?? 0n,
        cacheWriteTokens: event.cacheWrite ?? 0n,
        estimatedCost:
          event.cost === null
            ? null
            : new Prisma.Decimal(event.cost ?? "0.001050"),
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "claude-message",
          sourceRecordIds: [`msg_${event.id}`],
        },
        eventCreatedAt: AT,
      })),
    })
  );
  const result = await allocateSessionUsage(fixture);
  if (!result.ok) {
    throw new Error(`fixture did not price: ${result.error.kind}`);
  }
  const buckets = new Map(
    (result.value.priced?.buckets ?? []).map((bucket) => [
      bucket.priceKey,
      bucket.shares.reduce(
        (sum, share) => sum + share.provenMicros + share.estimatedMicros,
        bucket.unattributedMicros
      ),
    ])
  );
  return {
    totalMicros: result.value.coverage.allocatedCostMicros,
    micros: (priceKey: string) => buckets.get(priceKey) ?? 0,
  };
}

describe.skipIf(!keys().DATABASE_URL)(
  "allocation pricing from stored events",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("allocates a model the stored cost of its events, whatever their token categories", async () => {
      const priced = await priceSession([
        {
          id: "evt-a",
          model: UNPRICEABLE_MODEL,
          input: 300n,
          output: 10n,
          cacheRead: 900n,
          cost: "0.004000",
        },
        {
          id: "evt-b",
          model: UNPRICEABLE_MODEL,
          input: 5n,
          output: 400n,
          cacheWrite: 20n,
          cost: "0.009000",
        },
      ]);

      expect(priced.micros(UNPRICEABLE_MODEL)).toBe(13_000);
      expect(priced.totalMicros).toBe(13_000);
    });

    it("allocates each model its own stored cost in a session that mixes two models", async () => {
      const session = await priceSession([
        { id: "evt-priced", input: 1000n, output: 200n, cost: "0.006000" },
        {
          id: "evt-other",
          model: UNPRICEABLE_MODEL,
          input: 700n,
          output: 80n,
          cacheRead: 4000n,
          cost: "0.002500",
        },
      ]);

      expect(session.micros(PRICED_MODEL)).toBe(6000);
      expect(session.micros(UNPRICEABLE_MODEL)).toBe(2500);
    });

    it("counts a stored cost on an event whose every token count is zero", async () => {
      const priced = await priceSession([
        {
          id: "evt-tokens",
          model: UNPRICEABLE_MODEL,
          input: 400n,
          output: 60n,
          cost: "0.003000",
        },
        {
          id: "evt-search",
          model: UNPRICEABLE_MODEL,
          input: 0n,
          output: 0n,
          cacheRead: 0n,
          cacheWrite: 0n,
          cost: "0.001000",
        },
      ]);

      expect(priced.micros(UNPRICEABLE_MODEL)).toBe(4000);
      expect(priced.totalMicros).toBe(4000);
    });

    it("sums stored costs exactly, skipping an event that lacks one, and has no total when none has one", async () => {
      expect(
        (await priceSession([{ id: "a" }, { id: "b", cost: "0.000001" }]))
          .totalMicros
      ).toBe(1051);
      expect(
        (await priceSession([{ id: "a" }, { id: "b", cost: null }])).totalMicros
      ).toBe(1050);
      expect((await priceSession([{ id: "a", cost: null }])).totalMicros).toBe(
        null
      );
    });
  }
);
