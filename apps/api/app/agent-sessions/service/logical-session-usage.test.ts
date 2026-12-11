import { Harness } from "@repo/api/src/types/agent-component";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  addPopulationExtraToGroups,
  addPopulationExtraToLedgers,
  addPopulationExtraToSums,
  type PopulationExtraUsage,
} from "./logical-session-summary-usage";
import { withLogicalSessionUsage } from "./logical-session-usage";

const EXTRA = {
  inputTokens: 25n,
  outputTokens: 5n,
  cacheReadTokens: 3n,
  cacheWriteTokens: 1n,
  estimatedCost: new Prisma.Decimal("0.25"),
};

const STORED = {
  artifactId: "canonical",
  inputTokens: 100n,
  outputTokens: 10n,
  cacheReadTokens: 0n,
  cacheWriteTokens: 0n,
  estimatedCost: new Prisma.Decimal("1"),
};

function populationExtra(
  overrides: Partial<PopulationExtraUsage> = {}
): PopulationExtraUsage {
  return {
    ...EXTRA,
    billingMode: "metered",
    harness: Harness.Claude,
    repositoryFullName: null,
    assigneeId: null,
    priced: true,
    ...overrides,
  };
}

describe("ISS-12817 merged-row usage arithmetic", () => {
  it("adds a copy's extra usage to the canonical copy's stored totals", () => {
    const merged = withLogicalSessionUsage(STORED, EXTRA);

    expect(merged).toEqual({
      artifactId: "canonical",
      inputTokens: 125n,
      outputTokens: 15n,
      cacheReadTokens: 3n,
      cacheWriteTokens: 1n,
      estimatedCost: new Prisma.Decimal("1.25"),
    });
  });

  it("returns a session with no copies unchanged", () => {
    expect(withLogicalSessionUsage(STORED, undefined)).toBe(STORED);
  });

  it("keeps an unpriced canonical copy unpriced while still adding tokens", () => {
    const merged = withLogicalSessionUsage(
      { ...STORED, estimatedCost: null },
      EXTRA
    );

    expect(merged.estimatedCost).toBeNull();
    expect(merged.inputTokens).toBe(125n);
  });

  it("adds a priced merged row's extra to the summary sums and its ledger group only", () => {
    const sums = addPopulationExtraToSums(
      {
        inputTokens: 300n,
        outputTokens: null,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
        estimatedCost: new Prisma.Decimal("3"),
      },
      [populationExtra(), populationExtra({ priced: false })]
    );
    const ledgers = addPopulationExtraToLedgers(
      [
        {
          billingMode: "metered",
          _sum: { estimatedCost: new Prisma.Decimal("2") },
        },
        {
          billingMode: "subscription",
          _sum: { estimatedCost: new Prisma.Decimal("1") },
        },
      ],
      [populationExtra(), populationExtra({ priced: false })]
    );

    expect(sums.inputTokens).toBe(350n);
    expect(sums.outputTokens).toBe(10n);
    expect(sums.estimatedCost?.toString()).toBe("3.25");
    expect(
      ledgers.map((group) => group._sum.estimatedCost?.toString())
    ).toEqual(["2.25", "1"]);
  });

  it("adds a merged row's extra tokens to an Owner group's Decimal sums", () => {
    const [owner, other] = addPopulationExtraToGroups(
      [
        {
          userId: "owner-1",
          _sum: {
            inputTokens: new Prisma.Decimal("300"),
            outputTokens: new Prisma.Decimal("10"),
            cacheReadTokens: new Prisma.Decimal("0"),
            cacheWriteTokens: new Prisma.Decimal("0"),
            estimatedCost: new Prisma.Decimal("3"),
          },
        },
        {
          userId: "owner-2",
          _sum: {
            inputTokens: new Prisma.Decimal("7"),
            outputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            estimatedCost: null,
          },
        },
      ],
      [populationExtra({ assigneeId: "owner-1" })],
      (group, extra) => group.userId === extra.assigneeId
    );

    expect(owner?._sum.inputTokens?.toString()).toBe("325");
    expect(owner?._sum.outputTokens?.toString()).toBe("15");
    expect(owner?._sum.estimatedCost?.toString()).toBe("3.25");
    expect(other?._sum.inputTokens?.toString()).toBe("7");
  });
});
