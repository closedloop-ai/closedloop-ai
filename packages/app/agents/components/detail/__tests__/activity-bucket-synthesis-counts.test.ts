import type { TurnItem } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { getBucketCost } from "../activity-bucket-rendering";
import { buildActivityBuckets } from "../activity-bucket-synthesis";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";

const STARTED_AT = "2026-06-10T12:00:00.000Z";
const ENDED_AT = "2026-06-10T12:20:00.000Z";
const WINDOW = {
  endMs: Date.parse(ENDED_AT),
  startMs: Date.parse(STARTED_AT),
};

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-iss-5566-counts",
};

function foldedToolsRow(row: number, at: string, callCount: number): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    cats: { tool: callCount },
    cum: 0,
    endMs: Date.parse(at) + 1000,
    failN: 0,
    hasFail: false,
    items: Array.from({ length: callCount }, (_, callIndex) => ({
      detail: `call ${row}-${callIndex}`,
      err: false,
      label: "rg",
    })),
    summary: `Ran ${callCount} tools at turn ${row}`,
    t: at,
    tMs: Date.parse(at),
    type: "tools",
  };
}

function synthesizedSession() {
  return createAgentSessionDetailFixture({
    activityBuckets: [],
    endedAt: new Date(ENDED_AT),
    estimatedCost: 4.82,
    markers: [],
    startedAt: new Date(STARTED_AT),
    turnItems: [
      foldedToolsRow(0, "2026-06-10T12:01:00.000Z", 5),
      foldedToolsRow(1, "2026-06-10T12:06:00.000Z", 1),
      foldedToolsRow(2, "2026-06-10T12:07:00.000Z", 1),
      foldedToolsRow(3, "2026-06-10T12:08:00.000Z", 1),
    ],
  });
}

describe("synthesized activity buckets count tool CALLS, not folded runs", () => {
  it("reports the folded run's five calls, not one", () => {
    const strip = buildActivityBuckets(synthesizedSession(), [], WINDOW);

    expect(strip.synthesized).toBe(true);
    const [foldedRun, separateRuns] = strip.buckets;

    expect(foldedRun.toolStart).toBe(5);
    expect(foldedRun.total).toBe(5);

    expect(separateRuns.toolStart).toBe(3);
    expect(separateRuns.total).toBe(3);
  });

  it("ranks the busier slice taller, which the run count inverted", () => {
    const strip = buildActivityBuckets(synthesizedSession(), [], WINDOW);
    const [foldedRun, separateRuns] = strip.buckets;

    expect(getBucketCost(foldedRun)).toBeGreaterThan(
      getBucketCost(separateRuns)
    );
  });

  it("counts calls on the untimed even-bucket fallback too", () => {
    const untimedRun = {
      actor: ACTOR,
      cats: { tool: 4 },
      cum: 0,
      failN: 0,
      hasFail: false,
      items: Array.from({ length: 4 }, (_, callIndex) => ({
        detail: `call ${callIndex}`,
        err: false,
        label: "rg",
      })),
      summary: "Ran 4 tools",
      type: "tools",
    } as unknown as TurnItem;

    const strip = buildActivityBuckets(
      createAgentSessionDetailFixture({
        activityBuckets: [],
        endedAt: new Date(ENDED_AT),
        estimatedCost: 4.82,
        markers: [],
        startedAt: new Date(STARTED_AT),
        turnItems: [untimedRun],
      }),
      [],
      null
    );

    expect(strip.synthesized).toBe(true);
    const busy = strip.buckets.filter((entry) => entry.total > 0);
    expect(busy).toHaveLength(1);
    expect(busy[0].toolStart).toBe(4);
    expect(busy[0].total).toBe(4);
  });
});
