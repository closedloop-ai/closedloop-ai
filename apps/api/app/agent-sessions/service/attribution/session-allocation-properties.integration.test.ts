import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import type {
  UsageObservation,
  UsageProof,
} from "@repo/lib/allocation/allocation-contract";
import { describe, expect, it } from "vitest";
import {
  type AllocationFixtureInput,
  allocateFixture,
} from "@/__tests__/support/agent-sessions/attribution/allocation-fixture.test-db";

const CASES = 150;
const PRICE_KEYS = ["opus", "sonnet", "haiku", "unpriced-model"];
const CATEGORIES = ["input", "output", "cache_read", "cache_write"];
const RATE: Record<string, number> = { opus: 15, sonnet: 3, haiku: 1 };
const UNPRICED = new Set(["unpriced-model"]);

function generator(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 2 ** 32;
    return state / 2 ** 32;
  };
  const int = (max: number) => Math.floor(next() * (max + 1));
  const pick = <T>(items: readonly T[]) => items[int(items.length - 1)] as T;
  return { next, int, pick };
}

function session(seed: number): AllocationFixtureInput {
  const { int, pick, next } = generator(seed);
  const recipients = Array.from({ length: int(4) }, (_, i) => `r${i}`);
  const units: UsageObservation[] = Array.from(
    { length: 1 + int(14) },
    (_, i) => ({
      sourceKey: `s${i}`,
      agentId: null,
      priceKey: pick(PRICE_KEYS),
      category: pick(CATEGORIES),
      tokens: int(5) === 0 ? 0 : int(5_000_000),
      atMs: 0,
      requestKeys: [],
    })
  );
  const proofs: UsageProof[] =
    recipients.length === 0
      ? []
      : units
          .filter((unit) => unit.tokens > 0 && next() < 0.4)
          .map((unit) => ({
            sourceKey: unit.sourceKey,
            recipientKey: pick(recipients),
            tokens: unit.tokens,
            method: UsageAssociationMethod.RequestReceipt,
          }));
  return {
    units,
    proofs,
    recipients,
    unpricedPriceKeys: UNPRICED,
    microsPerToken: (priceKey) => RATE[priceKey] ?? 0,
  };
}

async function forEachSession(
  check: (input: AllocationFixtureInput) => Promise<void>
) {
  for (let seed = 1; seed <= CASES; seed++) {
    await check(session(seed));
  }
}

describe("allocation properties", () => {
  it("conserves every bucket's tokens across proven, estimated and unattributed", async () => {
    await forEachSession(async (input) => {
      const { allocation } = await allocateFixture(input);
      for (const bucket of allocation.buckets) {
        const placed = bucket.shares.reduce(
          (sum, share) => sum + share.provenTokens + share.estimatedTokens,
          bucket.unattributedTokens
        );
        expect(placed).toBe(bucket.totalTokens);
      }
    });
  });

  it("keeps every proven token as proven, never estimated", async () => {
    await forEachSession(async (input) => {
      const { allocation } = await allocateFixture(input);
      for (const recipient of allocation.recipients) {
        const proven = input.proofs
          .filter((proof) => proof.recipientKey === recipient.recipientKey)
          .reduce((sum, proof) => sum + proof.tokens, 0);
        expect(recipient.provenTokens).toBe(proven);
      }
    });
  });

  it("gives a zero-proven recipient nothing while another recipient is proven", async () => {
    await forEachSession(async (input) => {
      const { allocation } = await allocateFixture(input);
      if (!allocation.recipients.some((r) => r.provenTokens > 0)) {
        return;
      }
      for (const recipient of allocation.recipients) {
        if (recipient.provenTokens === 0) {
          expect(recipient.estimatedTokens).toBe(0);
        }
      }
    });
  });

  it("does not depend on input order, and repeats exactly", async () => {
    await forEachSession(async (input) => {
      const first = await allocateFixture(input);
      const shuffled = await allocateFixture({
        ...input,
        units: [...input.units].reverse(),
        proofs: [...input.proofs].reverse(),
        recipients: [...input.recipients].reverse(),
      });
      expect(shuffled.allocation).toEqual(first.allocation);
      expect(shuffled.priced).toEqual(first.priced);
    });
  });

  it("conserves each priced model's cost and gives an unpriced one none", async () => {
    await forEachSession(async (input) => {
      const { allocation, priced } = await allocateFixture(input);
      if (priced === null) {
        return;
      }
      for (const bucket of priced.buckets) {
        const tokens = allocation.buckets
          .filter((each) => each.priceKey === bucket.priceKey)
          .reduce((sum, each) => sum + each.totalTokens, 0);
        const micros = bucket.shares.reduce(
          (sum, share) => sum + share.provenMicros + share.estimatedMicros,
          bucket.unattributedMicros
        );
        expect(micros).toBe(tokens * (RATE[bucket.priceKey] ?? 0));
      }
    });
  });
});
