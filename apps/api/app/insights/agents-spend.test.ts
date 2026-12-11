import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: Array.from(strings),
      values,
    }),
  },
}));

import { withDb } from "@repo/database";
import { fetchAgentsSpendBreakdowns } from "./agents-spend";

const SCOPE_SQL = { strings: ["a.organization_id = $1"], values: ["org-1"] };
const START = new Date("2026-01-01T00:00:00.000Z");
const END = new Date("2026-01-31T00:00:00.000Z");

type BreakdownRow = {
  field: "model" | "outcome";
  model: string | null;
  outcome: string | null;
  cost: number;
};

function outcomeRow(outcome: string, cost: number): BreakdownRow {
  return { field: "outcome", model: null, outcome, cost };
}

function modelRow(model: string, cost: number): BreakdownRow {
  return { field: "model", model, outcome: null, cost };
}

async function runSpendBreakdowns(rows: BreakdownRow[]) {
  const queries: unknown[] = [];
  const db = {
    $queryRaw: (query: unknown) => {
      queries.push(query);
      return Promise.resolve(rows);
    },
  };
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
  const breakdowns = await fetchAgentsSpendBreakdowns(
    SCOPE_SQL as never,
    START,
    END
  );
  return { ...breakdowns, queries };
}

describe("fetchAgentsSpendBreakdowns", () => {
  it("splits spend across ended-clean, ended-with-error, still-running and not-recorded", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow(SpendOutcome.Clean, 120.5),
      outcomeRow(SpendOutcome.Errored, 30.25),
      outcomeRow(SpendOutcome.Running, 12),
      outcomeRow(SpendOutcome.Unknown, 9.25),
    ]);

    expect(spendByOutcome).toEqual([
      { key: SpendOutcome.Clean, label: "Ended clean", value: 120.5 },
      { key: SpendOutcome.Errored, label: "Ended with error", value: 30.25 },
      { key: SpendOutcome.Running, label: "Still running", value: 12 },
      { key: SpendOutcome.Unknown, label: "Not recorded", value: 9.25 },
    ]);
  });

  it("never gives a still-running session an ended verdict", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow(SpendOutcome.Running, 77),
    ]);

    const spendFor = (key: string) =>
      spendByOutcome.find((bucket) => bucket.key === key)?.value;
    expect(spendFor(SpendOutcome.Running)).toBe(77);
    expect(spendFor(SpendOutcome.Clean)).toBe(0);
    expect(spendFor(SpendOutcome.Errored)).toBe(0);
  });

  it("keeps a never-recorded outcome in its own bucket rather than folding it into clean", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow(SpendOutcome.Unknown, 42),
    ]);

    const spendFor = (key: string) =>
      spendByOutcome.find((bucket) => bucket.key === key)?.value;
    expect(spendFor(SpendOutcome.Unknown)).toBe(42);
    expect(spendFor(SpendOutcome.Clean)).toBe(0);
    expect(spendFor(SpendOutcome.Errored)).toBe(0);
  });

  it("degrades an unrecognised outcome value to not-recorded rather than minting a bucket", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow("something-new", 5),
    ]);

    expect(spendByOutcome.map((bucket) => bucket.key)).toEqual([
      SpendOutcome.Clean,
      SpendOutcome.Errored,
      SpendOutcome.Running,
      SpendOutcome.Unknown,
    ]);
    expect(
      spendByOutcome.find((bucket) => bucket.key === SpendOutcome.Unknown)
        ?.value
    ).toBe(5);
  });

  it("emits all four buckets in a stable order even when the period has no spend", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([]);

    expect(spendByOutcome.map((bucket) => bucket.key)).toEqual([
      SpendOutcome.Clean,
      SpendOutcome.Errored,
      SpendOutcome.Running,
      SpendOutcome.Unknown,
    ]);
    expect(spendByOutcome.every((bucket) => bucket.value === 0)).toBe(true);
  });

  it("allocates cents so the buckets conserve the period's total spend exactly", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow(SpendOutcome.Clean, 0.004),
      outcomeRow(SpendOutcome.Errored, 0.004),
      outcomeRow(SpendOutcome.Running, 0.004),
    ]);

    const total = spendByOutcome.reduce((sum, b) => sum + b.value, 0);
    expect(total).toBeCloseTo(0.01, 10);
  });

  it("conserves the total for ordinary multi-bucket spend too", async () => {
    const { spendByOutcome } = await runSpendBreakdowns([
      outcomeRow(SpendOutcome.Clean, 10.333),
      outcomeRow(SpendOutcome.Errored, 10.333),
      outcomeRow(SpendOutcome.Running, 10.334),
    ]);

    const total = spendByOutcome.reduce((sum, b) => sum + b.value, 0);
    expect(total).toBeCloseTo(31, 10);
  });

  it("reads both spend breakdowns from ONE statement so the siblings share a snapshot", async () => {
    const { queries, modelBreakdown, spendByOutcome } =
      await runSpendBreakdowns([
        modelRow("sonnet", 10),
        outcomeRow(SpendOutcome.Clean, 10),
      ]);

    expect(queries).toHaveLength(1);
    expect(modelBreakdown).toHaveLength(1);
    expect(spendByOutcome).toHaveLength(4);
  });

  it("ranks the model breakdown by spend, descending, rounded to cents", async () => {
    const { modelBreakdown } = await runSpendBreakdowns([
      modelRow("haiku", 1.006),
      modelRow("opus", 40),
      modelRow("sonnet", 12.5),
    ]);

    expect(modelBreakdown).toEqual([
      { key: "opus", label: "opus", value: 40 },
      { key: "sonnet", label: "sonnet", value: 12.5 },
      { key: "haiku", label: "haiku", value: 1.01 },
    ]);
  });

  it("breaks equal-spend models on the model name, ascending", async () => {
    const { modelBreakdown } = await runSpendBreakdowns([
      modelRow("sonnet", 5),
      modelRow("opus", 5),
      modelRow("haiku", 5),
    ]);

    expect(modelBreakdown.map((bucket) => bucket.key)).toEqual([
      "haiku",
      "opus",
      "sonnet",
    ]);
  });

  it("still ranks by spend before the name, so the tiebreak cannot reorder unequal models", async () => {
    const { modelBreakdown } = await runSpendBreakdowns([
      modelRow("zeta", 40),
      modelRow("alpha", 1),
    ]);

    expect(modelBreakdown.map((bucket) => bucket.key)).toEqual([
      "zeta",
      "alpha",
    ]);
  });

  it("scopes the read to the caller's window and scope predicate", async () => {
    const { queries } = await runSpendBreakdowns([]);

    expect(queries).toHaveLength(1);
    const query = queries[0] as { values: unknown[] };
    expect(query.values).toContain(START);
    expect(query.values).toContain(END);
    expect(query.values).toContain(SCOPE_SQL);
  });
});
