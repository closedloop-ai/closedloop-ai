import type { CategoryBucket } from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import { type ModelUsageDayRow, modelUsageSeries } from "./model-series";

const START = new Date("2026-08-01T00:00:00.000Z");
const END = new Date("2026-08-02T00:00:00.000Z");
const UTC = "UTC";
const FIRST_DAY = "2026-08-01";
const PROTO_KEY = "__proto__";
const SECOND_DAY = "2026-08-02";

function bucketFor(key: string, value: number): CategoryBucket {
  return { key, label: key, value };
}

function rowFor(
  model: string,
  overrides: Partial<ModelUsageDayRow> = {}
): ModelUsageDayRow {
  return { day: FIRST_DAY, model, cost: 10, tokens: 100, ...overrides };
}

function overWire(series: { points: { date: string; values: unknown }[] }) {
  return JSON.parse(JSON.stringify(series)) as {
    series: { key: string; label: string }[];
    points: { date: string; values: Record<string, number | null> }[];
  };
}

describe("modelUsageSeries — prototype-colliding model names (ISS-8233)", () => {
  it("keeps a model named __proto__ carrying its own spend instead of erasing it", () => {
    const { spend } = modelUsageSeries(
      [rowFor("__proto__", { cost: 999 })],
      [bucketFor("__proto__", 999)],
      START,
      END,
      UTC
    );

    expect(spend.series).toContainEqual({
      key: "__proto__",
      label: "__proto__",
    });
    const firstDay = spend.points.find((point) => point.date === FIRST_DAY);
    expect(firstDay?.values[PROTO_KEY]).toBe(999);
  });

  it("emits a number, not null, for a model named constructor", () => {
    const { spend } = modelUsageSeries(
      [rowFor("constructor", { cost: 12.5 })],
      [bucketFor("constructor", 12.5)],
      START,
      END,
      UTC
    );

    const wire = overWire(spend);
    const firstDay = wire.points.find((point) => point.date === FIRST_DAY);
    expect(firstDay?.values.constructor).toBe(12.5);
    expect(typeof firstDay?.values.constructor).toBe("number");
  });

  it("leaves a day with no rows empty rather than inventing a NaN for an inherited key", () => {
    const { spend, tokens } = modelUsageSeries(
      [rowFor("constructor", { cost: 12.5, tokens: 40 })],
      [bucketFor("constructor", 12.5)],
      START,
      END,
      UTC
    );

    for (const series of [spend, tokens]) {
      const emptyDay = overWire(series).points.find(
        (point) => point.date === SECOND_DAY
      );
      expect(emptyDay?.values).toEqual({});
    }
  });

  it("collapses a prototype-colliding name outside the top-N into other", () => {
    const { spend } = modelUsageSeries(
      [rowFor("sonnet", { cost: 5 }), rowFor("__proto__", { cost: 7 })],
      [bucketFor("sonnet", 5)],
      START,
      END,
      UTC
    );

    expect(spend.series).toContainEqual({ key: "other", label: "Other" });
    const firstDay = spend.points.find((point) => point.date === FIRST_DAY);
    expect(firstDay?.values.other).toBe(7);
    expect(firstDay?.values.sonnet).toBe(5);
  });
});

describe("modelUsageSeries — ordinary model names are unchanged (ISS-8233)", () => {
  it("produces the same wire bytes the plain-object fold produced", () => {
    const { spend, tokens } = modelUsageSeries(
      [
        rowFor("claude-opus-5", { cost: 1.25, tokens: 120 }),
        rowFor("claude-sonnet-5", { cost: 2.5, tokens: 80 }),
        rowFor("claude-opus-5", { day: SECOND_DAY, cost: 3, tokens: 60 }),
      ],
      [bucketFor("claude-opus-5", 4.25), bucketFor("claude-sonnet-5", 2.5)],
      START,
      END,
      UTC
    );

    expect(JSON.stringify(spend)).toBe(
      JSON.stringify({
        series: [
          { key: "claude-opus-5", label: "claude-opus-5" },
          { key: "claude-sonnet-5", label: "claude-sonnet-5" },
        ],
        points: [
          {
            date: FIRST_DAY,
            values: { "claude-opus-5": 1.25, "claude-sonnet-5": 2.5 },
          },
          { date: SECOND_DAY, values: { "claude-opus-5": 3 } },
        ],
      })
    );
    expect(JSON.stringify(tokens)).toBe(
      JSON.stringify({
        series: [
          { key: "claude-opus-5", label: "claude-opus-5" },
          { key: "claude-sonnet-5", label: "claude-sonnet-5" },
        ],
        points: [
          {
            date: FIRST_DAY,
            values: { "claude-opus-5": 120, "claude-sonnet-5": 80 },
          },
          { date: SECOND_DAY, values: { "claude-opus-5": 60 } },
        ],
      })
    );
  });
});

describe("modelUsageSeries — the top-N cap itself (ISS-8564 lock)", () => {
  it("emits at most six named series plus one residual, however many models rank", () => {
    const models = ["m-a", "m-b", "m-c", "m-d", "m-e", "m-f", "m-g", "m-h"];
    const { spend } = modelUsageSeries(
      models.map((model, index) => rowFor(model, { cost: 100 - index })),
      models.map((model, index) => bucketFor(model, 100 - index)),
      START,
      END,
      UTC
    );

    const named = spend.series.filter((entry) => entry.key !== "other");
    expect(named).toHaveLength(6);
    expect(named.map((entry) => entry.key)).toEqual([
      "m-a",
      "m-b",
      "m-c",
      "m-d",
      "m-e",
      "m-f",
    ]);
    expect(spend.series).toContainEqual({ key: "other", label: "Other" });
    const firstDay = spend.points.find((point) => point.date === FIRST_DAY);
    expect(firstDay?.values.other).toBe(94 + 93);
    expect(firstDay?.values["m-g"]).toBeUndefined();
  });
});

describe('modelUsageSeries — a model literally named "other" (ISS-8564)', () => {
  const SEVEN: [string, number][] = [
    ["claude-opus-4-5", 120],
    ["gpt-5.4", 90],
    ["other", 75],
    ["claude-sonnet-4-6", 60],
    ["gpt-5.1-codex", 45],
    ["claude-haiku-4-5", 30],
    ["legacy-tiny-model", 5],
  ];

  function seriesForSeven() {
    return modelUsageSeries(
      SEVEN.map(([model, cost]) => rowFor(model, { cost, tokens: cost * 10 })),
      SEVEN.map(([model, cost]) => bucketFor(model, cost)),
      START,
      END,
      UTC
    );
  }

  it("gives the real model its own series instead of merging it into the residual", () => {
    const { spend } = seriesForSeven();
    const firstDay = spend.points.find((point) => point.date === FIRST_DAY);

    expect(firstDay?.values.other).toBe(75);
    expect(spend.series).toContainEqual({ key: "other", label: "other" });
  });

  it("emits the residual under a key no model can carry, holding only the residual", () => {
    const { spend } = seriesForSeven();
    const firstDay = spend.points.find((point) => point.date === FIRST_DAY);
    const residual = spend.series.find(
      (entry) => entry.label === "Other models"
    );

    expect(residual).toBeDefined();
    expect(residual?.key).not.toBe("other");
    expect(firstDay?.values[residual?.key ?? ""]).toBe(5);
  });

  it("never ships two series entries with the same key", () => {
    const { spend, tokens } = seriesForSeven();

    for (const series of [spend, tokens]) {
      const keys = series.series.map((entry) => entry.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("keeps the spend and token series on the SAME residual key", () => {
    const { spend, tokens } = seriesForSeven();
    expect(tokens.series.map((entry) => entry.key)).toEqual(
      spend.series.map((entry) => entry.key)
    );
  });

  it("leaves the residual key as the bare sentinel when no model collides", () => {
    const { spend } = modelUsageSeries(
      [rowFor("claude-opus-4-5", { cost: 10 }), rowFor("tiny", { cost: 1 })],
      [bucketFor("claude-opus-4-5", 10)],
      START,
      END,
      UTC
    );
    expect(spend.series).toContainEqual({ key: "other", label: "Other" });
  });
});
