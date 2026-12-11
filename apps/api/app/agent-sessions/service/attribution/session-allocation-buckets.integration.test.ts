import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import type {
  AllocationUnit,
  UsageObservation,
  UsageProof,
} from "@repo/lib/allocation/allocation-contract";
import { describe, expect, it } from "vitest";
import {
  type AllocationFixtureInput,
  allocateFixture,
} from "@/__tests__/support/agent-sessions/attribution/allocation-fixture.test-db";
import { allocationDayShares } from "@/__tests__/support/agent-sessions/attribution/allocation-payload.test-db";
import type { AllocationDayShare } from "./session-allocation-buckets";

const DAY_ONE = Date.UTC(2026, 9, 20, 9, 30);
const DAY_TWO = Date.UTC(2026, 9, 21, 14, 15);
const DAY_THREE = Date.UTC(2026, 9, 22, 1, 5);
const PLAN = "11111111-1111-7111-8111-111111111111";
const BRANCH = "22222222-2222-7222-8222-222222222222";
const MICROS_PER_TOKEN = 3;

function unit(
  sourceKey: string,
  atMs: number,
  tokens: number,
  overrides: Partial<AllocationUnit> = {}
): UsageObservation {
  return {
    sourceKey,
    agentId: null,
    priceKey: "model-a",
    category: "input",
    tokens,
    atMs,
    requestKeys: [],
    ...overrides,
  };
}

function proof(
  sourceKey: string,
  recipientKey: string,
  tokens: number
): UsageProof {
  return {
    sourceKey,
    recipientKey,
    tokens,
    method: UsageAssociationMethod.RequestReceipt,
  };
}

const AWKWARD_UNITS: UsageObservation[] = [
  unit("e1", DAY_ONE, 97),
  unit("e2", DAY_TWO, 311),
  unit("e3", DAY_TWO, 593),
  unit("e4", DAY_THREE, 101),
];
const AWKWARD_PROOFS: UsageProof[] = [
  proof("e1", PLAN, 97),
  proof("e2", BRANCH, 311),
];
const AWKWARD_TOTAL_TOKENS = 97 + 311 + 593 + 101;

async function place(input: {
  units: UsageObservation[];
  proofs: UsageProof[];
  recipients: string[];
  unpricedPriceKeys?: Set<string>;
  microsPerToken?: AllocationFixtureInput["microsPerToken"];
}) {
  const fixture = await allocateFixture({
    ...input,
    microsPerToken: input.microsPerToken ?? MICROS_PER_TOKEN,
  });
  if (fixture.priced === null) {
    throw new Error("fixture priced nothing");
  }
  return {
    allocation: fixture.allocation,
    priced: fixture.priced,
    rows: await allocationDayShares(fixture),
  };
}

function sumBy(
  rows: readonly AllocationDayShare[],
  recipientKey: string,
  read: (row: AllocationDayShare) => number | null
): number {
  return rows
    .filter((row) => row.recipientKey === recipientKey)
    .reduce((total, row) => total + (read(row) ?? 0), 0);
}

describe("allocationDayShares agrees with the kernel it projects", () => {
  it("sums each recipient's day rows back to the kernel's own session totals", async () => {
    const { allocation, priced, rows } = await place({
      units: AWKWARD_UNITS,
      proofs: AWKWARD_PROOFS,
      recipients: [PLAN, BRANCH],
    });

    for (const expected of allocation.recipients) {
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.provenTokens)
      ).toBe(expected.provenTokens);
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.estimatedTokens)
      ).toBe(expected.estimatedTokens);
    }
    for (const expected of priced.recipients) {
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.provenCostMicros)
      ).toBe(expected.provenMicros);
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.estimatedCostMicros)
      ).toBe(expected.estimatedMicros);
    }
  });

  it("conserves the session's measured tokens and per-event cost (AC-4)", async () => {
    const { allocation, priced, rows } = await place({
      units: AWKWARD_UNITS,
      proofs: AWKWARD_PROOFS,
      recipients: [PLAN, BRANCH],
    });

    const storedTokens = rows.reduce(
      (total, row) => total + row.provenTokens + row.estimatedTokens,
      0
    );
    expect(storedTokens + allocation.unattributedTokens).toBe(
      allocation.totalTokens
    );
    expect(allocation.totalTokens).toBe(AWKWARD_TOTAL_TOKENS);

    const storedMicros = rows.reduce(
      (total, row) =>
        total + (row.provenCostMicros ?? 0) + (row.estimatedCostMicros ?? 0),
      0
    );
    expect(storedMicros + priced.unattributedMicros).toBe(priced.totalMicros);
    expect(priced.totalMicros).toBe(AWKWARD_TOTAL_TOKENS * MICROS_PER_TOKEN);
  });

  it("places a recipient's proven tokens on the day its own source event fell", async () => {
    const { rows } = await place({
      units: [unit("e1", DAY_ONE, 100), unit("e2", DAY_TWO, 300)],
      proofs: [proof("e1", PLAN, 100), proof("e2", BRANCH, 300)],
      recipients: [PLAN, BRANCH],
    });

    const planRows = rows.filter((row) => row.recipientKey === PLAN);
    expect(planRows).toHaveLength(1);
    expect(planRows[0]?.bucketStart.toISOString()).toBe(
      "2026-10-20T00:00:00.000Z"
    );
    expect(planRows[0]?.provenTokens).toBe(100);

    const branchRows = rows.filter((row) => row.recipientKey === BRANCH);
    expect(branchRows).toHaveLength(1);
    expect(branchRows[0]?.bucketStart.toISOString()).toBe(
      "2026-10-21T00:00:00.000Z"
    );
  });

  it("puts no estimated share on a day whose usage was entirely proven", async () => {
    const { rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100),
        unit("e2", DAY_TWO, 300),
        unit("e3", DAY_THREE, 600),
      ],
      proofs: [proof("e1", PLAN, 100), proof("e2", BRANCH, 300)],
      recipients: [PLAN, BRANCH],
    });

    const dayOne = rows.filter(
      (row) => row.bucketStart.toISOString() === "2026-10-20T00:00:00.000Z"
    );
    expect(dayOne).not.toHaveLength(0);
    for (const row of dayOne) {
      expect(row.estimatedTokens).toBe(0);
    }
    const dayThree = rows.filter(
      (row) => row.bucketStart.toISOString() === "2026-10-22T00:00:00.000Z"
    );
    expect(
      dayThree.reduce((total, row) => total + row.estimatedTokens, 0)
    ).toBe(600);
  });

  it("gives a zero-proven recipient no share while another is proven", async () => {
    const { rows } = await place({
      units: [unit("e1", DAY_ONE, 100), unit("e2", DAY_TWO, 400)],
      proofs: [proof("e1", PLAN, 100)],
      recipients: [PLAN, BRANCH],
    });

    expect(rows.some((row) => row.recipientKey === BRANCH)).toBe(false);
    expect(
      rows.reduce(
        (total, row) => total + row.provenTokens + row.estimatedTokens,
        0
      )
    ).toBe(500);
  });

  it("places a recipient's proven cost on the days of its own events, within one model", async () => {
    const { rows } = await place({
      units: [unit("e1", DAY_ONE, 100), unit("e2", DAY_TWO, 300)],
      proofs: [proof("e1", PLAN, 100), proof("e2", PLAN, 300)],
      recipients: [PLAN],
    });

    expect(
      rows.map((row) => [
        row.bucketStart.toISOString().slice(0, 10),
        row.provenCostMicros,
      ])
    ).toEqual([
      ["2026-10-20", 300],
      ["2026-10-21", 900],
    ]);
  });

  it("places a day's proven cost by its own events' cost, never by their tokens", async () => {
    const { rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100),
        unit("e2", DAY_TWO, 100, { category: "output" }),
      ],
      proofs: [proof("e1", PLAN, 100), proof("e2", PLAN, 100)],
      recipients: [PLAN],
      microsPerToken: (_priceKey, unit) => (unit.sourceKey === "e1" ? 3 : 15),
    });

    expect(
      rows.map((row) => [
        row.bucketStart.toISOString().slice(0, 10),
        row.provenCostMicros,
      ])
    ).toEqual([
      ["2026-10-20", 300],
      ["2026-10-21", 1500],
    ]);
  });

  it("places a day's estimated cost by its own events' cost, never by their tokens", async () => {
    const { rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100),
        unit("e2", DAY_TWO, 100, { category: "output" }),
      ],
      proofs: [],
      recipients: [PLAN],
      microsPerToken: (_priceKey, unit) => (unit.sourceKey === "e1" ? 3 : 15),
    });

    expect(
      rows.map((row) => [
        row.bucketStart.toISOString().slice(0, 10),
        row.estimatedCostMicros,
      ])
    ).toEqual([
      ["2026-10-20", 300],
      ["2026-10-21", 1500],
    ]);
  });

  it("splits one day across price buckets without blending their rates", async () => {
    const { allocation, priced, rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100, { priceKey: "model-a", category: "input" }),
        unit("e2", DAY_ONE, 100, { priceKey: "model-b", category: "output" }),
        unit("e3", DAY_TWO, 200, { priceKey: "model-a", category: "input" }),
      ],
      proofs: [proof("e1", PLAN, 100), proof("e2", BRANCH, 100)],
      recipients: [PLAN, BRANCH],
    });

    const dayOneRows = rows.filter(
      (row) => row.bucketStart.toISOString() === "2026-10-20T00:00:00.000Z"
    );
    expect(dayOneRows).toHaveLength(2);
    for (const expected of priced.recipients) {
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.provenCostMicros)
      ).toBe(expected.provenMicros);
    }
    expect(allocation.recipients).toHaveLength(2);
  });

  it("keeps cost null, never zero, for a session nothing priced", async () => {
    const units = [unit("e1", DAY_ONE, 100), unit("e2", DAY_TWO, 300)];
    const fixture = await allocateFixture({
      units,
      proofs: [proof("e1", PLAN, 100)],
      recipients: [PLAN],
      priced: false,
    });
    const rows = await allocationDayShares(fixture);

    expect(rows).not.toHaveLength(0);
    for (const row of rows) {
      expect(row.provenCostMicros).toBeNull();
      expect(row.estimatedCostMicros).toBeNull();
      expect(row.provenTokens + row.estimatedTokens).toBeGreaterThan(0);
    }
    expect(
      rows.reduce(
        (total, row) => total + row.provenTokens + row.estimatedTokens,
        0
      )
    ).toBe(400);
  });

  it("holds every token when a remainder cannot divide evenly", async () => {
    const { allocation, rows } = await place({
      units: [
        unit("e1", DAY_ONE, 1),
        unit("e2", DAY_ONE, 1),
        unit("e3", DAY_TWO, 33),
        unit("e4", DAY_THREE, 67),
      ],
      proofs: [proof("e1", PLAN, 1), proof("e2", BRANCH, 1)],
      recipients: [PLAN, BRANCH],
    });

    expect(
      rows.reduce(
        (total, row) => total + row.provenTokens + row.estimatedTokens,
        0
      ) + allocation.unattributedTokens
    ).toBe(allocation.totalTokens);
    for (const expected of allocation.recipients) {
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.estimatedTokens)
      ).toBe(expected.estimatedTokens);
    }
  });

  it("does not depend on the order the units and proofs arrive in", async () => {
    const units = [
      unit("e1", DAY_ONE, 100),
      unit("e2", DAY_TWO, 300),
      unit("e3", DAY_THREE, 600),
    ];
    const proofs = [proof("e1", PLAN, 100), proof("e2", BRANCH, 300)];
    const forward = await place({ units, proofs, recipients: [PLAN, BRANCH] });
    const reversed = await place({
      units: [...units].reverse(),
      proofs: [...proofs].reverse(),
      recipients: [BRANCH, PLAN],
    });

    expect(reversed.rows).toEqual(forward.rows);
  });

  it("keeps a day's micros when that day's token share rounded to zero", async () => {
    const { allocation, priced, rows } = await place({
      units: [
        unit("p1", DAY_ONE, 1),
        unit("p2", DAY_ONE, 1),
        unit("u1", DAY_TWO, 1),
        unit("u2", DAY_THREE, 1),
      ],
      proofs: [proof("p1", PLAN, 1), proof("p2", BRANCH, 1)],
      recipients: [PLAN, BRANCH],
    });

    for (const expected of priced.recipients) {
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.estimatedCostMicros)
      ).toBe(expected.estimatedMicros);
      expect(
        sumBy(rows, expected.recipientKey, (row) => row.provenCostMicros)
      ).toBe(expected.provenMicros);
    }
    const storedMicros = rows.reduce(
      (total, row) =>
        total + (row.provenCostMicros ?? 0) + (row.estimatedCostMicros ?? 0),
      0
    );
    expect(storedMicros + priced.unattributedMicros).toBe(priced.totalMicros);
    expect(priced.totalMicros).toBe(4 * MICROS_PER_TOKEN);
    const storedTokens = rows.reduce(
      (total, row) => total + row.provenTokens + row.estimatedTokens,
      0
    );
    expect(storedTokens + allocation.unattributedTokens).toBe(
      allocation.totalTokens
    );
    expect(
      rows.filter(
        (row) =>
          row.provenTokens === 0 &&
          row.estimatedTokens === 0 &&
          (row.provenCostMicros ?? 0) + (row.estimatedCostMicros ?? 0) > 0
      ).length
    ).toBeGreaterThan(0);
  });

  it("stores null cost for a day whose own usage was never priced", async () => {
    const unpricedKey = "model-unpriced";
    const { rows } = await place({
      units: [
        unit("p1", DAY_ONE, 100),
        unit("u1", DAY_TWO, 100, { priceKey: unpricedKey }),
      ],
      proofs: [proof("p1", PLAN, 100), proof("u1", PLAN, 100)],
      recipients: [PLAN],
      unpricedPriceKeys: new Set([unpricedKey]),
    });

    const dayOne = rows.find(
      (row) => row.bucketStart.toISOString() === "2026-10-20T00:00:00.000Z"
    );
    const dayTwo = rows.find(
      (row) => row.bucketStart.toISOString() === "2026-10-21T00:00:00.000Z"
    );

    expect(dayOne?.provenTokens).toBe(100);
    expect(dayOne?.provenCostMicros).not.toBeNull();
    expect(dayTwo?.provenTokens).toBe(100);
    expect(dayTwo?.provenCostMicros).toBeNull();
    expect(dayTwo?.estimatedCostMicros).toBeNull();
  });

  it("nulls only the unpriced recipient's cost when one day holds both", async () => {
    const unpricedKey = "model-unpriced";
    const { rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100),
        unit("e2", DAY_ONE, 100, { priceKey: unpricedKey }),
      ],
      proofs: [proof("e1", PLAN, 100), proof("e2", BRANCH, 100)],
      recipients: [PLAN, BRANCH],
      unpricedPriceKeys: new Set([unpricedKey]),
    });

    const planRow = rows.find((row) => row.recipientKey === PLAN);
    const branchRow = rows.find((row) => row.recipientKey === BRANCH);
    expect(planRow?.bucketStart).toEqual(branchRow?.bucketStart);
    expect(planRow?.provenTokens).toBe(100);
    expect(branchRow?.provenTokens).toBe(100);

    expect(planRow?.provenCostMicros).not.toBeNull();
    expect(branchRow?.provenCostMicros).toBeNull();
    expect(branchRow?.estimatedCostMicros).toBeNull();
  });

  it("stores the priced part as a number when one day is mixed", async () => {
    const unpricedKey = "model-unpriced";
    const { priced, rows } = await place({
      units: [
        unit("e1", DAY_ONE, 100),
        unit("e2", DAY_ONE, 100, { priceKey: unpricedKey }),
      ],
      proofs: [proof("e1", PLAN, 100), proof("e2", PLAN, 100)],
      recipients: [PLAN],
      unpricedPriceKeys: new Set([unpricedKey]),
    });

    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.provenTokens).toBe(200);
    expect(row?.provenCostMicros).not.toBeNull();
    expect(row?.provenCostMicros).toBe(
      priced.recipients.find((each) => each.recipientKey === PLAN)?.provenMicros
    );
    expect(row?.provenCostMicros).toBe(100 * MICROS_PER_TOKEN);
  });

  it("retains session usage as unattributed when there is no recipient", async () => {
    const { allocation, rows } = await place({
      units: [unit("e1", DAY_ONE, 100), unit("e2", DAY_TWO, 300)],
      proofs: [],
      recipients: [],
    });

    expect(rows).toHaveLength(0);
    expect(allocation.unattributedTokens).toBe(400);
  });
});
