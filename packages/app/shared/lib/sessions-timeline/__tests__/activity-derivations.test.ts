import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import type { TurnActor } from "@repo/api/src/types/session-transcript-turn";
import {
  activeIdleSpans,
  locPerDollar,
} from "@repo/app/shared/lib/sessions-timeline/activity-derivations";
import { buildMergedTrace } from "@repo/lib/branches/merged-trace";
import { describe, expect, it } from "vitest";

describe("locPerDollar", () => {
  it("returns null on null LOC, null cost, or zero cost (never 0)", () => {
    expect(locPerDollar({ churn: null, totalCostUsd: 10 })).toBeNull();
    expect(locPerDollar({ churn: 100, totalCostUsd: null })).toBeNull();
    expect(locPerDollar({ churn: 100, totalCostUsd: 0 })).toBeNull();
    expect(locPerDollar({ churn: 100, totalCostUsd: 25 })).toBe(4);
  });
});

describe("activeIdleSpans", () => {
  const base = Date.parse("2026-06-17T00:00:00.000Z");
  const at = (ms: number): string => new Date(base + ms).toISOString();
  const items: MergedTraceItem[] = [
    {
      type: "prompt",
      sessionId: "s1",
      t: at(0),
      tMs: 0,
      cumCostUsd: null,
      actorName: "alice",
      text: "a",
    },
    {
      type: "say",
      sessionId: "s1",
      t: at(60_000),
      tMs: 60_000,
      cumCostUsd: null,
      actorName: "alice",
      text: "b",
    },
    {
      type: "say",
      sessionId: "s1",
      t: at(300_000),
      tMs: 300_000,
      cumCostUsd: null,
      actorName: "alice",
      text: "c",
    },
    { type: "end", sessionId: "s1", text: "done" },
  ];

  it("splits active vs idle at the default 120s threshold", () => {
    const result = activeIdleSpans(items);
    expect(result.activeMs).toBe(60_000);
    expect(result.idleMs).toBe(240_000);
    expect(result.idleSpans).toEqual([
      { startT: at(60_000), endT: at(300_000), gapMs: 240_000 },
    ]);
  });

  it("honors a custom idle threshold", () => {
    const result = activeIdleSpans(items, { idleThresholdMs: 30_000 });
    expect(result.idleSpans).toHaveLength(2);
    expect(result.activeMs).toBe(0);
    expect(result.idleMs).toBe(300_000);
  });

  const toolRunItems: MergedTraceItem[] = [
    {
      type: "tools",
      sessionId: "s1",
      t: at(0),
      tMs: 0,
      endMs: base + 600_000,
      summary: "12 migration tools",
      hasFail: false,
      failN: 0,
    },
    {
      type: "say",
      sessionId: "s1",
      t: at(960_000),
      tMs: 960_000,
      cumCostUsd: null,
      actorName: "alice",
      text: "after the pause",
    },
  ];

  it("counts a tool run as active and idles only the pause after it", () => {
    const result = activeIdleSpans(toolRunItems);

    expect(result.activeMs).toBe(600_000);
    expect(result.idleMs).toBe(360_000);
    expect(result.idleSpans).toEqual([
      { startT: at(600_000), endT: at(960_000), gapMs: 360_000 },
    ]);
  });

  it("agrees with the merged-trace builder on the same pause", () => {
    const [span] = activeIdleSpans(toolRunItems).idleSpans;
    const marker = buildMergedTrace([
      {
        sessionId: "s1",
        startedAt: at(0),
        actorName: "alice",
        harness: "claude",
        turnItems: [
          {
            type: "tools",
            _row: 0,
            t: at(0),
            tMs: base,
            endMs: base + 600_000,
            cum: 0,
            actor: TRACE_ACTOR,
            summary: "12 migration tools",
            items: [],
            hasFail: false,
            failN: 0,
            cats: {},
          },
          {
            type: "say",
            _row: 1,
            t: at(960_000),
            tMs: base + 960_000,
            cum: 0,
            actor: TRACE_ACTOR,
            text: "after the pause",
          },
        ],
      },
    ]).find((item) => item.type === "idle");

    expect(marker).toMatchObject({ gapMs: span?.gapMs, t: span?.startT });
  });

  const corruptExtentItems = (endMs: number): MergedTraceItem[] => [
    {
      type: "tools",
      sessionId: "s1",
      t: at(0),
      tMs: 0,
      endMs,
      summary: "12 migration tools",
      hasFail: false,
      failN: 0,
    },
    {
      type: "say",
      sessionId: "s1",
      t: at(300_000),
      tMs: 300_000,
      cumCostUsd: null,
      actorName: "alice",
      text: "after the first pause",
    },
    {
      type: "say",
      sessionId: "s1",
      t: at(600_000),
      tMs: 600_000,
      cumCostUsd: null,
      actorName: "alice",
      text: "after the second pause",
    },
  ];

  it.each([
    ["NaN", Number.NaN],
    ["a nanosecond stamp read as ms", Date.now() * 1_000_000],
    ["a fractional millisecond", base + 0.5],
    ["a pre-epoch instant", -1],
    ["a blank stamp folded to 0", Number("")],
  ])("keeps both later idle spans when the run carries %s", (_label, endMs) => {
    const result = activeIdleSpans(corruptExtentItems(endMs));

    expect(result.idleSpans).toEqual([
      { startT: at(0), endT: at(300_000), gapMs: 300_000 },
      { startT: at(300_000), endT: at(600_000), gapMs: 300_000 },
    ]);
    expect(result.activeMs).toBe(0);
    expect(result.idleMs).toBe(600_000);
  });

  it("still counts a healthy extent as active, so the refusal cannot fire on good data", () => {
    const result = activeIdleSpans(corruptExtentItems(base + 240_000));

    expect(result.activeMs).toBe(300_000);
    expect(result.idleSpans).toEqual([
      { startT: at(300_000), endT: at(600_000), gapMs: 300_000 },
    ]);
  });

  const TRACE_ACTOR: TurnActor = {
    name: "alice",
    sessionId: "s1",
    human: "alice",
    color: "",
  };
});
