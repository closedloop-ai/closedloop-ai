import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import { describe, expect, it } from "vitest";
import { UsageMetric } from "../../../insights/components/overview/usage-graph-toggles";
import {
  bucketDay,
  buildTokenTrendSeries,
  buildVersionMarkers,
} from "../token-trend-chart-data";

const RE_CREATED = /created/i;
const RE_FIRST_USED = /first used/i;

const response: TokenTrendResponse = {
  slug: "skill::rtk",
  models: ["claude-opus-4-5", "gpt-5"],
  points: [
    {
      sessionId: "s1",
      sessionStartedAt: "2026-06-01T10:00:00.000Z",
      model: "claude-opus-4-5",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.1,
      runtimeMs: 1000,
      componentInvocations: 1,
      componentErrorCount: 0,
    },
    {
      sessionId: "s2",
      sessionStartedAt: "2026-06-01T14:00:00.000Z",
      model: "claude-opus-4-5",
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.02,
      runtimeMs: 500,
      componentInvocations: 1,
      componentErrorCount: 0,
    },
    {
      sessionId: "s3",
      sessionStartedAt: "2026-06-02T09:00:00.000Z",
      model: "gpt-5",
      inputTokens: 200,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.05,
      runtimeMs: 2000,
      componentInvocations: 2,
      componentErrorCount: 0,
    },
  ],
};

const versions: ComponentVersion[] = [
  {
    hash: "hashB",
    source: "repo",
    format: "md",
    createdAt: "2026-06-02T00:00:00.000Z",
    isCurrent: true,
    content: "v2",
  },
  {
    hash: "hashA",
    source: "repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content: "v1",
  },
];

describe("bucketDay", () => {
  it("date-prefixes an ISO string", () => {
    expect(bucketDay("2026-06-01T10:00:00.000Z")).toBe("2026-06-01");
  });

  it("normalizes Date / epoch without throwing", () => {
    expect(bucketDay(new Date("2026-06-01T10:00:00.000Z"))).toBe("2026-06-01");
    expect(bucketDay(Date.UTC(2026, 5, 1, 10, 0, 0))).toBe("2026-06-01");
  });

  it("falls back to a stable bucket for bad inputs", () => {
    for (const bad of [null, undefined, "", Number.NaN, new Date("nope"), {}]) {
      expect(bucketDay(bad)).toBe("unknown");
    }
  });
});

describe("buildTokenTrendSeries", () => {
  it("returns empty for undefined/empty responses", () => {
    expect(buildTokenTrendSeries(undefined, UsageMetric.Tokens)).toEqual({
      series: [],
      points: [],
    });
  });

  it("sums input+output tokens per model per day for the tokens metric", () => {
    const { series, points } = buildTokenTrendSeries(
      response,
      UsageMetric.Tokens
    );
    expect(series).toEqual([
      { key: "claude-opus-4-5", label: "claude-opus-4-5" },
      { key: "gpt-5", label: "gpt-5" },
    ]);
    expect(points.map((p) => p.date)).toEqual(["2026-06-01", "2026-06-02"]);
    expect(points[0].values["claude-opus-4-5"]).toBe(165);
    expect(points[1].values["gpt-5"]).toBe(300);
  });

  it("includes cache read+write in the tokens metric, matching the dashboard", () => {
    const cacheHeavy: TokenTrendResponse = {
      slug: "skill::rtk",
      models: ["claude-opus-4-5"],
      points: [
        {
          sessionId: "s1",
          sessionStartedAt: "2026-06-01T10:00:00.000Z",
          model: "claude-opus-4-5",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 900,
          cacheWriteTokens: 300,
          estimatedCostUsd: 0.1,
          runtimeMs: 1000,
          componentInvocations: 1,
          componentErrorCount: 0,
        },
      ],
    };
    const { points } = buildTokenTrendSeries(cacheHeavy, UsageMetric.Tokens);
    expect(points[0].values["claude-opus-4-5"]).toBe(1350);
  });

  it("sums estimated USD per model per day for the cost metric", () => {
    const { points } = buildTokenTrendSeries(response, UsageMetric.Cost);
    expect(points[0].values["claude-opus-4-5"]).toBeCloseTo(0.12);
    expect(points[1].values["gpt-5"]).toBeCloseTo(0.05);
  });

  it("does not throw when points carry non-string sessionStartedAt (crash-spiral regression)", () => {
    const dirty = {
      slug: "skill::rtk",
      models: ["claude-opus-4-5"],
      points: [
        {
          sessionId: "s1",
          sessionStartedAt: new Date("2026-06-01T10:00:00.000Z"),
          model: "claude-opus-4-5",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCostUsd: 0.1,
          runtimeMs: 1000,
          componentInvocations: 1,
          componentErrorCount: 0,
        },
        {
          sessionId: "s2",
          sessionStartedAt: Date.UTC(2026, 5, 2, 9, 0, 0),
          model: "claude-opus-4-5",
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCostUsd: 0.02,
          runtimeMs: 500,
          componentInvocations: 1,
          componentErrorCount: 0,
        },
      ],
    } as unknown as TokenTrendResponse;
    expect(() =>
      buildTokenTrendSeries(dirty, UsageMetric.Tokens)
    ).not.toThrow();
    const { points } = buildTokenTrendSeries(dirty, UsageMetric.Tokens);
    expect(points.map((p) => p.date)).toEqual(["2026-06-01", "2026-06-02"]);
  });
});

describe("buildVersionMarkers", () => {
  it("emits a created marker per version on its created day", () => {
    const markers = buildVersionMarkers(versions, [], response);
    const created = markers.filter((m) => RE_CREATED.test(m.description));
    expect(created.map((m) => m.date).sort()).toEqual([
      "2026-06-01",
      "2026-06-02",
    ]);
  });

  it("emits a first-used marker at the earliest session day per version hash", () => {
    const markers = buildVersionMarkers(
      versions,
      [
        { sessionId: "s1", versionHash: "hashA" },
        { sessionId: "s2", versionHash: "hashA" },
        { sessionId: "s3", versionHash: "hashB" },
      ],
      response
    );
    const used = markers.filter((m) => RE_FIRST_USED.test(m.description));
    const byLabelDate = Object.fromEntries(used.map((m) => [m.label, m.date]));
    expect(byLabelDate["Rev 1 used"]).toBe("2026-06-01");
    expect(byLabelDate["Current used"]).toBe("2026-06-02");
  });

  it("collapses same-hash revisions from different sources to one marker set", () => {
    const sameHashTwoSources: ComponentVersion[] = [
      {
        hash: "dupeHash",
        source: "repo",
        format: "md",
        createdAt: "2026-06-01T00:00:00.000Z",
        isCurrent: true,
        content: "v1",
      },
      {
        hash: "dupeHash",
        source: "pack",
        format: "md",
        createdAt: "2026-06-01T00:00:00.000Z",
        isCurrent: false,
        content: "v1",
      },
    ];
    const markers = buildVersionMarkers(
      sameHashTwoSources,
      [{ sessionId: "s1", versionHash: "dupeHash" }],
      response
    );
    expect(markers.filter((m) => RE_CREATED.test(m.description))).toHaveLength(
      1
    );
    expect(
      markers.filter((m) => RE_FIRST_USED.test(m.description))
    ).toHaveLength(1);
  });

  it("returns no markers when there are no versions", () => {
    expect(buildVersionMarkers([], [], response)).toEqual([]);
  });
});

describe("buildTokenTrendSeries dirty-input hardening (ISS-4802)", () => {
  const basePoint = {
    sessionId: "s1",
    sessionStartedAt: "2026-06-01T10:00:00.000Z",
    model: "claude-opus-4-5",
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0.1,
    runtimeMs: 1000,
    componentInvocations: 1,
    componentErrorCount: 0,
  };

  const seriesFor = (
    points: TokenTrendResponse["points"],
    models: string[] = ["claude-opus-4-5"]
  ) =>
    buildTokenTrendSeries(
      { slug: "tool::_create_pull_request", models, points },
      UsageMetric.Tokens
    );

  it("plots a finite total when a token field did not arrive on the wire", () => {
    const point = {
      ...basePoint,
      cacheReadTokens: undefined,
    } as unknown as TokenTrendResponse["points"][number];

    const { points } = seriesFor([point]);

    const total = points[0]?.values["claude-opus-4-5"];
    expect(Number.isFinite(total)).toBe(true);
    expect(total).toBe(150);
  });

  it("drops a null point and still plots the good one beside it", () => {
    const points = [null, basePoint] as unknown as TokenTrendResponse["points"];

    expect(() => seriesFor(points)).not.toThrow();
    const plotted = seriesFor(points).points;
    expect(plotted).toHaveLength(1);
    expect(plotted[0]?.values["claude-opus-4-5"]).toBe(150);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a non-numeric string", "n/a"],
  ])("keeps every plotted value finite when a field is %s", (_label, bad) => {
    const point = {
      ...basePoint,
      outputTokens: bad,
    } as unknown as TokenTrendResponse["points"][number];

    const { points } = seriesFor([point]);

    for (const bucket of points) {
      for (const value of Object.values(bucket.values)) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it("drops an unattributed cost point rather than plotting it as $0", () => {
    const unattributed = {
      ...basePoint,
      sessionStartedAt: "2026-02-01T00:00:00.000Z",
      estimatedCostUsd: null,
    } as unknown as TokenTrendResponse["points"][number];
    const measured = {
      ...basePoint,
      sessionStartedAt: "2026-02-02T00:00:00.000Z",
      estimatedCostUsd: 4.5,
    } as unknown as TokenTrendResponse["points"][number];

    const { points } = buildTokenTrendSeries(
      {
        slug: "tool::_create_pull_request",
        models: ["claude-opus-4-5"],
        points: [unattributed, measured],
      },
      UsageMetric.Cost
    );

    expect(points.map((bucket) => bucket.date)).toEqual(["2026-02-02"]);
    expect(points[0]?.values["claude-opus-4-5"]).toBe(4.5);
  });

  it("resolves to the empty series when NO point carries a cost estimate", () => {
    const point = {
      ...basePoint,
      estimatedCostUsd: null,
    } as unknown as TokenTrendResponse["points"][number];

    const { points } = buildTokenTrendSeries(
      {
        slug: "tool::_create_pull_request",
        models: ["claude-opus-4-5"],
        points: [point],
      },
      UsageMetric.Cost
    );

    expect(points).toEqual([]);
  });

  it("still plots a genuine zero-dollar day", () => {
    const point = {
      ...basePoint,
      estimatedCostUsd: 0,
    } as unknown as TokenTrendResponse["points"][number];

    const { points } = buildTokenTrendSeries(
      {
        slug: "tool::_create_pull_request",
        models: ["claude-opus-4-5"],
        points: [point],
      },
      UsageMetric.Cost
    );

    expect(points[0]?.values["claude-opus-4-5"]).toBe(0);
  });

  it("folds a point with no model under an explicit label instead of undefined", () => {
    const point = {
      ...basePoint,
      model: null,
    } as unknown as TokenTrendResponse["points"][number];

    const { series, points } = buildTokenTrendSeries(
      { slug: "tool::t", models: [], points: [point] },
      UsageMetric.Tokens
    );

    expect(series).toEqual([{ key: "Unattributed", label: "Unattributed" }]);
    expect(points[0]?.values.Unattributed).toBeGreaterThan(0);
    for (const entry of series) {
      expect(typeof entry.key).toBe("string");
    }
  });

  it("folds a blank model string under the same label", () => {
    const point = {
      ...basePoint,
      model: "   ",
    } as unknown as TokenTrendResponse["points"][number];

    const { series } = buildTokenTrendSeries(
      { slug: "tool::t", models: [], points: [point] },
      UsageMetric.Tokens
    );

    expect(series).toEqual([{ key: "Unattributed", label: "Unattributed" }]);
  });

  it("drops an unusable name declared in models[] instead of legending it", () => {
    const skewed = {
      slug: "tool::t",
      models: [null, "   ", "claude-opus-4-5"],
      points: [{ ...basePoint, model: "claude-opus-4-5" }],
    } as unknown as TokenTrendResponse;

    const { series } = buildTokenTrendSeries(skewed, UsageMetric.Tokens);

    expect(series).toEqual([
      { key: "claude-opus-4-5", label: "claude-opus-4-5" },
    ]);
    for (const entry of series) {
      expect(typeof entry.key).toBe("string");
    }
  });

  it("rebuilds the legend when the response omits models entirely", () => {
    const skewed = {
      slug: "tool::t",
      points: [{ ...basePoint, model: "claude-opus-4-5" }],
    } as unknown as TokenTrendResponse;

    const { series, points } = buildTokenTrendSeries(
      skewed,
      UsageMetric.Tokens
    );

    expect(series).toEqual([
      { key: "claude-opus-4-5", label: "claude-opus-4-5" },
    ]);
    expect(points).toHaveLength(1);
  });

  it("returns the empty series when the response omits points entirely", () => {
    const skewed = {
      slug: "tool::t",
      models: ["claude-opus-4-5"],
    } as unknown as TokenTrendResponse;

    expect(buildTokenTrendSeries(skewed, UsageMetric.Tokens)).toEqual({
      series: [],
      points: [],
    });
  });

  it("gives a point's model a series even when the server omitted it from models", () => {
    const { series, points } = seriesFor(
      [{ ...basePoint, model: "gpt-5-codex" }],
      []
    );

    expect(series.map((entry) => entry.key)).toContain("gpt-5-codex");
    expect(points[0]?.values["gpt-5-codex"]).toBe(150);
  });

  it("preserves the server's declared model ordering ahead of discovered ones", () => {
    const { series } = seriesFor(
      [
        { ...basePoint, model: "gpt-5-codex" },
        { ...basePoint, model: "claude-opus-4-5" },
      ],
      ["claude-opus-4-5"]
    );

    expect(series.map((entry) => entry.key)).toEqual([
      "claude-opus-4-5",
      "gpt-5-codex",
    ]);
  });

  it("does not invent a series for a response with no points", () => {
    expect(seriesFor([], ["claude-opus-4-5"])).toEqual({
      series: [],
      points: [],
    });
  });
});

describe("buildTokenTrendSeries: a model named __proto__ (ISS-8565)", () => {
  const protoResponse: TokenTrendResponse = {
    slug: "skill::proto",
    models: ["__proto__"],
    points: [
      {
        sessionId: "p1",
        sessionStartedAt: "2026-06-01T10:00:00.000Z",
        model: "__proto__",
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.5,
        runtimeMs: 1000,
        componentInvocations: 1,
        componentErrorCount: 0,
      },
    ],
  };

  it("plots the bucket instead of dropping the whole day", () => {
    const { series, points } = buildTokenTrendSeries(
      protoResponse,
      UsageMetric.Tokens
    );

    expect(series.map((entry) => entry.key)).toContain("__proto__");
    expect(points).toHaveLength(1);
    expect(Object.keys(points[0].values)).toContain("__proto__");
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    expect(points[0].values.__proto__).toBe(1500);
    expect(Object.getPrototypeOf(points[0].values)).toBe(Object.prototype);
  });

  it("still buckets an ordinary model unchanged", () => {
    const { points } = buildTokenTrendSeries(response, UsageMetric.Tokens);

    expect(JSON.stringify(points[0].values)).toBe('{"claude-opus-4-5":165}');
  });
});

describe("buildVersionMarkers dirty-input hardening (ISS-8884)", () => {
  it("returns markers instead of throwing when points is a truthy non-array", () => {
    const skewed = { ...response, points: {} } as unknown as TokenTrendResponse;

    const usage = [{ sessionId: "s1", versionHash: "hashA" }];

    expect(() => buildVersionMarkers(versions, usage, skewed)).not.toThrow();
    expect(buildVersionMarkers(versions, usage, skewed)).toEqual(
      buildVersionMarkers(versions, usage, undefined)
    );
  });

  it("returns markers instead of throwing when a points element is null", () => {
    const skewed = {
      ...response,
      points: [null],
    } as unknown as TokenTrendResponse;

    const usage = [{ sessionId: "s1", versionHash: "hashA" }];

    expect(() => buildVersionMarkers(versions, usage, skewed)).not.toThrow();
    expect(buildVersionMarkers(versions, usage, skewed)).toEqual(
      buildVersionMarkers(versions, usage, undefined)
    );
  });

  it("still derives first-used days from a well-formed points array", () => {
    const usage = [{ sessionId: "s1", versionHash: "hashA" }];

    const withPoints = buildVersionMarkers(versions, usage, response);
    const withoutPoints = buildVersionMarkers(versions, usage, undefined);

    expect(
      withPoints.filter((m) => RE_FIRST_USED.test(m.description))
    ).toHaveLength(1);
    expect(
      withoutPoints.filter((m) => RE_FIRST_USED.test(m.description))
    ).toHaveLength(0);
  });
});
