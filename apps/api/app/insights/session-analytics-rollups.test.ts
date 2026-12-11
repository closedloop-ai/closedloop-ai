import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import { LossClass, ModelVerdict } from "@repo/api/src/types/session-analytics";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  foldBehavioralCauses,
  foldPeople,
  foldSystemicCauses,
  foldTotals,
  foldTrend,
  MIN_BASELINE_SESSIONS,
  toLostSessionRows,
} from "./lost-work";
import type {
  LossPersonGridRow,
  LossTrendGridRow,
  LostSessionCandidate,
} from "./lost-work-queries";
import type { SignalGridRow } from "./session-analytics-sql";
import {
  foldModelRows,
  foldOutcomeRows,
  foldWasteEstimate,
  MIN_GRADED_SESSIONS,
} from "./tokenops-waste";
import type {
  ModelMedianRow,
  ModelSpendGridRow,
  SpendGridRow,
} from "./tokenops-waste-queries";

const CENTS = 2;
const TENTHS = 1;
const MINUTES_PER_HOUR = 60;

function gridRow(overrides: Partial<SignalGridRow> = {}): SignalGridRow {
  return {
    endsWithError: null,
    hasWallClock: true,
    minutes: 60,
    producedArtifact: false,
    sessions: 1,
    status: SESSION_STATUS.INACTIVE,
    throttleSource: null,
    ...overrides,
  };
}

const GRID: SignalGridRow[] = [
  gridRow({
    endsWithError: false,
    minutes: 300,
    producedArtifact: true,
    sessions: 5,
  }),
  gridRow({
    endsWithError: true,
    minutes: 120,
    sessions: 3,
    status: SESSION_STATUS.ERROR,
  }),
  gridRow({
    endsWithError: true,
    minutes: 90,
    sessions: 2,
    status: SESSION_STATUS.INACTIVE,
  }),
  gridRow({
    endsWithError: true,
    minutes: 200,
    sessions: 4,
    status: SESSION_STATUS.ERROR,
    throttleSource: "usage_limit",
  }),
  gridRow({
    endsWithError: true,
    minutes: 45,
    sessions: 1,
    status: SESSION_STATUS.ERROR,
    throttleSource: "provider_rate_limit",
  }),
  gridRow({ endsWithError: null, minutes: 75, sessions: 2 }),
  gridRow({ endsWithError: false, minutes: 40, sessions: 2 }),
  gridRow({
    endsWithError: true,
    hasWallClock: false,
    minutes: 0,
    sessions: 1,
  }),
];

describe("lost-work totals reconcile with the rows that make them up", () => {
  const totals = foldTotals(GRID);

  it("splits every minute of wall-clock into productive or exactly one loss class", () => {
    const split =
      totals.productiveMinutes +
      totals.minutesByClass[LossClass.Actionable] +
      totals.minutesByClass[LossClass.Systemic] +
      totals.minutesByClass[LossClass.Unattributed];
    expect(split).toBe(totals.totalMinutes);
  });

  it("counts every session in the window exactly once", () => {
    const expected = GRID.reduce((sum, row) => sum + row.sessions, 0);
    expect(totals.sessionCount).toBe(expected);
  });

  it("keeps a clean session with no artifact out of the loss classes entirely", () => {
    expect(totals.minutesByClass[LossClass.Unattributed]).toBe(75);
  });

  it("ranks systemic causes against their own class, naming each source", () => {
    const causes = foldSystemicCauses(GRID);
    expect(causes.map((cause) => cause.label)).toEqual([
      "Usage limit",
      "Provider rate limit",
    ]);
    const summed = causes.reduce((sum, cause) => sum + cause.minutes, 0);
    expect(summed).toBe(totals.minutesByClass[LossClass.Systemic]);
  });

  it("ranks behavioral causes against the coachable class only", () => {
    const causes = foldBehavioralCauses(GRID);
    const summed = causes.reduce((sum, cause) => sum + cause.minutes, 0);
    expect(summed).toBe(totals.minutesByClass[LossClass.Actionable]);
    expect(causes.map((cause) => cause.label)).toEqual([
      "Ended with error, no artifact",
    ]);
  });

  it("emits an explicit zero for a day with no sessions", () => {
    const days = [
      "2026-07-20",
      "2026-07-21",
      "2026-07-22",
      "2026-07-23",
      "2026-07-24",
    ];
    const sparse: LossTrendGridRow[] = GRID.flatMap((row) => [
      { ...row, day: "2026-07-20" },
      { ...row, day: "2026-07-24" },
    ]);

    const points = foldTrend(sparse, days);

    expect(points.map((point) => point.date)).toEqual(days);
    for (const date of ["2026-07-21", "2026-07-22", "2026-07-23"]) {
      const gap = points.find((point) => point.date === date);
      expect(gap?.values[LossClass.Actionable]).toBe(0);
      expect(gap?.values[LossClass.Systemic]).toBe(0);
      expect(gap?.values[LossClass.Unattributed]).toBe(0);
    }
    const chartedActionable = points.reduce(
      (sum, point) => sum + point.values[LossClass.Actionable],
      0
    );
    expect(chartedActionable).toBeGreaterThan(0);
  });

  it("sums the trend series back to the class totals it is split from", () => {
    const day = "2026-07-20";
    const other = "2026-07-21";
    const trendRows: LossTrendGridRow[] = GRID.flatMap((row) => [
      { ...row, day },
      { ...row, day: other },
    ]);
    const points = foldTrend(trendRows, [day, other]);
    expect(points).toHaveLength(2);
    for (const lossClass of [
      LossClass.Actionable,
      LossClass.Systemic,
      LossClass.Unattributed,
    ]) {
      const charted = points.reduce(
        (sum, point) => sum + point.values[lossClass],
        0
      );
      expect(charted).toBeCloseTo(
        (totals.minutesByClass[lossClass] * 2) / MINUTES_PER_HOUR,
        TENTHS
      );
    }
  });
});

function personRow(
  overrides: Partial<LossPersonGridRow> = {}
): LossPersonGridRow {
  return {
    ...gridRow(),
    engineer: "Dana Whitaker",
    isEarly: false,
    userId: "user-1",
    ...overrides,
  };
}

describe("the person table never lets a rate be read as a total", () => {
  it("sums every person's session count back to the denominator on screen", () => {
    const rows: LossPersonGridRow[] = [
      personRow({ endsWithError: true, minutes: 120, sessions: 3 }),
      personRow({
        endsWithError: null,
        engineer: "Marcus Iyer",
        minutes: 60,
        sessions: 2,
        userId: "user-2",
      }),
    ];
    const people = foldPeople(rows);
    const summed = people.reduce((sum, row) => sum + row.sessionCount, 0);
    expect(summed).toBe(5);
  });

  it("returns a null baseline rather than a zero when a half is too thin", () => {
    const rows: LossPersonGridRow[] = [
      personRow({ isEarly: true, sessions: 1 }),
      personRow({ isEarly: false, sessions: 1 }),
    ];
    const [person] = foldPeople(rows);
    expect(person.baselineDeltaPts).toBeNull();
  });

  it("reports a real zero delta when a person genuinely held steady", () => {
    const half = MIN_BASELINE_SESSIONS;
    const rows: LossPersonGridRow[] = [
      personRow({ endsWithError: true, isEarly: true, sessions: half }),
      personRow({ endsWithError: true, isEarly: false, sessions: half }),
    ];
    const [person] = foldPeople(rows);
    expect(person.baselineDeltaPts).toBe(0);
  });

  it("names the class of a dominant cause so it cannot read as coachable", () => {
    const rows: LossPersonGridRow[] = [
      personRow({
        endsWithError: true,
        minutes: 400,
        sessions: 4,
        status: SESSION_STATUS.ERROR,
        throttleSource: "usage_limit",
      }),
      personRow({
        endsWithError: true,
        minutes: 30,
        sessions: 1,
        status: SESSION_STATUS.INACTIVE,
      }),
    ];
    const [person] = foldPeople(rows);
    expect(person.dominantCause).toBe("Usage limit");
    expect(person.dominantCauseClass).toBe(LossClass.Systemic);
  });

  it("keeps a real zero distinct from an absent value on a person row", () => {
    const rows: LossPersonGridRow[] = [
      personRow({
        endsWithError: true,
        minutes: 200,
        sessions: 2,
        throttleSource: "usage_limit",
      }),
    ];
    const [person] = foldPeople(rows);
    expect(person.actionableMinutes).toBe(0);
    expect(person.systemicMinutes).toBeGreaterThan(0);
  });
});

function candidate(
  overrides: Partial<LostSessionCandidate> = {}
): LostSessionCandidate {
  return {
    endsWithError: true,
    engineer: "Dana Whitaker",
    id: "session-1",
    minutes: 42,
    name: "Fix flaky gateway auth test",
    producedArtifact: false,
    repositoryFullName: "closedloop-ai/closedloop-ai",
    startedAt: new Date("2026-07-20T09:00:00.000Z"),
    status: SESSION_STATUS.ERROR,
    throttleSource: null,
    ...overrides,
  };
}

describe("the lost-sessions table shows only what the classifier calls lost", () => {
  it("drops a candidate the SQL prefilter admitted but the classifier rejects", () => {
    const rows = toLostSessionRows(
      [
        candidate(),
        candidate({ endsWithError: false, id: "session-2" }),
        candidate({ id: "session-3", producedArtifact: true }),
      ],
      12
    );
    expect(rows.map((row) => row.id)).toEqual(["session-1"]);
  });

  it("labels each row with its class and a named cause", () => {
    const [row] = toLostSessionRows(
      [candidate({ throttleSource: "api_error" })],
      12
    );
    expect(row.lossClass).toBe(LossClass.Systemic);
    expect(row.cause).toBe("Provider API error");
  });

  it("stops at the row limit", () => {
    const many = Array.from({ length: 20 }, (_unused, index) =>
      candidate({ id: `session-${index}` })
    );
    expect(toLostSessionRows(many, 12)).toHaveLength(12);
  });
});

function spendRow(overrides: Partial<SpendGridRow> = {}): SpendGridRow {
  return {
    endsWithError: null,
    hasWallClock: true,
    producedArtifact: false,
    sessions: 1,
    status: SESSION_STATUS.INACTIVE,
    usd: 10,
    ...overrides,
  };
}

const SPEND_GRID: SpendGridRow[] = [
  spendRow({
    endsWithError: false,
    producedArtifact: true,
    sessions: 5,
    usd: 250,
  }),
  spendRow({ endsWithError: true, sessions: 4, usd: 180 }),
  spendRow({ endsWithError: null, sessions: 2, usd: 60 }),
];

describe("tokenops estimates stay visibly separate from the facts", () => {
  const outcomes = foldOutcomeRows(SPEND_GRID);
  const waste = foldWasteEstimate(SPEND_GRID);

  it("splits total spend into exactly the three outcome buckets", () => {
    expect(outcomes).toHaveLength(3);
    const summed = outcomes.reduce((sum, row) => sum + row.usd, 0);
    expect(summed).toBeCloseTo(490, CENTS);
  });

  it("never folds outcome-unknown spend into clean or errored", () => {
    const unknown = outcomes.find(
      (row) => row.outcome === SpendOutcome.Unknown
    );
    expect(unknown?.usd).toBeCloseTo(60, CENTS);
  });

  it("keeps the recoverable-waste range inside the spend it was derived from", () => {
    expect(waste.lowUsd).toBeGreaterThan(0);
    expect(waste.lowUsd).toBeLessThan(waste.highUsd);
    expect(waste.highUsd).toBeLessThanOrEqual(waste.errorOutcomeUsd);
  });

  it("excludes outcome-unknown spend from the estimate and reports the amount", () => {
    const unknownUsd =
      outcomes.find((row) => row.outcome === SpendOutcome.Unknown)?.usd ?? 0;
    expect(waste.excludedUnknownUsd).toBeCloseTo(unknownUsd, CENTS);
  });

  it("counts only outcome-unknown sessions that LOST the work as excluded", () => {
    const withHealthyUnknown = [
      ...SPEND_GRID,
      spendRow({
        endsWithError: null,
        producedArtifact: true,
        sessions: 3,
        usd: 500,
      }),
    ];
    const estimate = foldWasteEstimate(withHealthyUnknown);
    const unknownSplit =
      foldOutcomeRows(withHealthyUnknown).find(
        (row) => row.outcome === SpendOutcome.Unknown
      )?.usd ?? 0;

    expect(unknownSplit).toBeCloseTo(560, CENTS);
    expect(estimate.excludedUnknownUsd).toBeCloseTo(60, CENTS);
  });

  it("does not count a still-running session's spend as ended clean", () => {
    const rows = [
      spendRow({
        endsWithError: false,
        producedArtifact: false,
        sessions: 2,
        status: SESSION_STATUS.ACTIVE,
        usd: 75,
      }),
    ];
    const split = foldOutcomeRows(rows);
    const clean = split.find((row) => row.outcome === SpendOutcome.Clean);
    const unknown = split.find((row) => row.outcome === SpendOutcome.Unknown);
    expect(clean?.usd).toBeCloseTo(0, CENTS);
    expect(unknown?.usd).toBeCloseTo(75, CENTS);
  });

  it("sends the recovery assumption with the estimate rather than leaving it to the render site", () => {
    expect(waste.lowRate).toBeGreaterThan(0);
    expect(waste.highRate).toBeGreaterThan(waste.lowRate);
  });
});

function modelRow(
  overrides: Partial<ModelSpendGridRow> = {}
): ModelSpendGridRow {
  return {
    ...spendRow(),
    model: "claude-sonnet-4.6",
    tokens: 1_000_000,
    ...overrides,
  };
}

describe("model right-sizing grades against the fleet, never a magic absolute", () => {
  const graded = MIN_GRADED_SESSIONS;
  const rows: ModelSpendGridRow[] = [
    modelRow({
      endsWithError: false,
      producedArtifact: true,
      sessions: graded,
      tokens: 20_000_000,
      usd: 200,
    }),
    modelRow({ endsWithError: true, sessions: 2, tokens: 2_000_000, usd: 20 }),
    modelRow({
      endsWithError: false,
      model: "claude-haiku-4.2",
      producedArtifact: true,
      sessions: graded,
      tokens: 20_000_000,
      usd: 20,
    }),
    modelRow({
      endsWithError: true,
      model: "claude-haiku-4.2",
      sessions: graded,
      tokens: 10_000_000,
      usd: 40,
    }),
    modelRow({
      endsWithError: false,
      model: "gpt-5.4-mini",
      producedArtifact: true,
      sessions: 3,
      tokens: 500_000,
      usd: 5,
    }),
  ];
  const medians: ModelMedianRow[] = [
    {
      medianTokens: 4_000_000,
      medianWorkTokens: 1_500_000,
      model: "claude-sonnet-4.6",
    },
    {
      medianTokens: 3_000_000,
      medianWorkTokens: 1_200_000,
      model: "claude-haiku-4.2",
    },
    {
      medianTokens: 2_000_000,
      medianWorkTokens: 100_000,
      model: "gpt-5.4-mini",
    },
  ];
  const models = foldModelRows(rows, medians);

  it("withholds a verdict, and a confidence, from a model with too few sessions", () => {
    const trial = models.find((row) => row.model === "gpt-5.4-mini");
    expect(trial?.verdict).toBe(ModelVerdict.Ungraded);
    expect(trial?.confidencePct).toBeUndefined();
    expect(Object.hasOwn(trial ?? {}, "confidencePct")).toBe(false);
  });

  it("reports a real zero for a model that had no failed sessions", () => {
    const trial = models.find((row) => row.model === "gpt-5.4-mini");
    expect(trial?.errorOutcomeUsd).toBe(0);
    expect(trial?.usd).toBeGreaterThan(0);
  });

  it("grades every model with enough sessions and no others", () => {
    for (const row of models) {
      const isGraded = row.verdict !== ModelVerdict.Ungraded;
      expect(isGraded).toBe(row.sessions >= MIN_GRADED_SESSIONS);
    }
  });

  it("actually exercises more than one verdict", () => {
    const verdicts = new Set(models.map((row) => row.verdict));
    expect(verdicts.size).toBeGreaterThan(1);
    expect(verdicts.has(ModelVerdict.Underpowered)).toBe(true);
    expect(verdicts.has(ModelVerdict.Ungraded)).toBe(true);
  });

  it("sums the model rows back to the same total spend the outcome split shows", () => {
    const modelTotal = models.reduce((sum, row) => sum + row.usd, 0);
    const outcomeTotal = foldOutcomeRows(rows).reduce(
      (sum, row) => sum + row.usd,
      0
    );
    expect(modelTotal).toBeCloseTo(outcomeTotal, CENTS);
  });
});

describe("the Over-powered verdict needs BOTH an expensive rate and small jobs", () => {
  const CHEAP_USD = 10;
  const ORDINARY_USD = 20;
  const PREMIUM_USD = 100;
  const FLEET_TOKENS = 10_000_000;

  function cleanModelRow(model: string, usd: number): ModelSpendGridRow {
    return modelRow({
      endsWithError: false,
      model,
      producedArtifact: true,
      sessions: MIN_GRADED_SESSIONS,
      tokens: FLEET_TOKENS,
      usd,
    });
  }

  const rows: ModelSpendGridRow[] = [
    cleanModelRow("cheap-small-jobs", CHEAP_USD),
    cleanModelRow("cheap-ordinary-jobs", CHEAP_USD),
    cleanModelRow("ordinary", ORDINARY_USD),
    cleanModelRow("premium-small-jobs", PREMIUM_USD),
    cleanModelRow("premium-hard-jobs", PREMIUM_USD),
  ];
  const medians: ModelMedianRow[] = [
    {
      medianTokens: 5_000_000,
      medianWorkTokens: 300_000,
      model: "cheap-small-jobs",
    },
    {
      medianTokens: 4_000_000,
      medianWorkTokens: 1_000_000,
      model: "cheap-ordinary-jobs",
    },
    { medianTokens: 3_000_000, medianWorkTokens: 1_000_000, model: "ordinary" },
    {
      medianTokens: 8_000_000,
      medianWorkTokens: 200_000,
      model: "premium-small-jobs",
    },
    {
      medianTokens: 5_500_000,
      medianWorkTokens: 5_000_000,
      model: "premium-hard-jobs",
    },
  ];
  const verdictOf = (model: string) =>
    foldModelRows(rows, medians).find((row) => row.model === model)?.verdict;

  it("grades a costly model on small jobs Over-powered", () => {
    expect(verdictOf("premium-small-jobs")).toBe(ModelVerdict.Overpowered);
  });

  it("spares a costly model that is doing genuinely large jobs", () => {
    expect(verdictOf("premium-hard-jobs")).toBe(ModelVerdict.RightSized);
  });

  it("spares a cheap model on small jobs", () => {
    expect(verdictOf("cheap-small-jobs")).toBe(ModelVerdict.RightSized);
  });

  it("reads the job-size guard off the WORK basis, not the billed one", () => {
    const row = foldModelRows(rows, medians).find(
      (item) => item.model === "premium-small-jobs"
    );
    expect(row?.medianWorkTokens).toBe(200_000);
    expect(row?.medianTokens).toBe(8_000_000);
    expect(row?.verdict).toBe(ModelVerdict.Overpowered);
  });

  it("withholds Over-powered when the job size is unknown rather than reading it as zero", () => {
    const withUnknownJobSize = medians.map((row) =>
      row.model === "premium-small-jobs"
        ? { ...row, medianWorkTokens: null }
        : row
    );
    const row = foldModelRows(rows, withUnknownJobSize).find(
      (item) => item.model === "premium-small-jobs"
    );
    expect(row?.verdict).toBe(ModelVerdict.RightSized);
  });
});

describe("the model row carries both token bases as separate wire fields", () => {
  const rows: ModelSpendGridRow[] = [
    modelRow({
      endsWithError: false,
      producedArtifact: true,
      sessions: MIN_GRADED_SESSIONS,
      tokens: 10_000_000,
      usd: 50,
    }),
  ];
  const model = "claude-sonnet-4.6";

  it("passes the billed median through on `medianTokens`, unchanged", () => {
    const row = foldModelRows(rows, [
      { medianTokens: 900_000, medianWorkTokens: 120_000, model },
    ])[0];
    expect(row.medianTokens).toBe(900_000);
  });

  it("carries the work median on `medianWorkTokens`", () => {
    const row = foldModelRows(rows, [
      { medianTokens: 900_000, medianWorkTokens: 120_000, model },
    ])[0];
    expect(row.medianWorkTokens).toBe(120_000);
  });

  it("OMITS `medianWorkTokens` when there is no work median, rather than sending 0", () => {
    const row = foldModelRows(rows, [
      { medianTokens: 900_000, medianWorkTokens: null, model },
    ])[0];
    expect(Object.hasOwn(row, "medianWorkTokens")).toBe(false);
    expect(row.medianWorkTokens).toBeUndefined();
  });

  it("OMITS `medianWorkTokens` for a model the median read returned no row for", () => {
    const row = foldModelRows(rows, [])[0];
    expect(Object.hasOwn(row, "medianWorkTokens")).toBe(false);
    expect(row.medianTokens).toBe(0);
  });
});
