import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { describe, expect, it } from "vitest";
import { reviveWithDates } from "../../../api/revive-with-dates";
import { computeBurstSpans } from "../burst-spans";

function say(t: string): MergedTraceItem {
  return {
    type: "say",
    sessionId: "s1",
    t,
    tMs: 0,
    cumCostUsd: null,
    actorName: "alice",
    text: "x",
  };
}

describe("computeBurstSpans", () => {
  it("inverts idle spans into active bursts and flags the post-idle resumption", () => {
    const items = [
      say("2026-06-10T10:00:00.000Z"),
      say("2026-06-10T10:01:00.000Z"),
      say("2026-06-10T10:30:00.000Z"),
      say("2026-06-10T10:31:00.000Z"),
    ];
    const bursts = computeBurstSpans({
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T11:00:00.000Z",
      items,
    });
    expect(bursts).toHaveLength(2);
    expect(bursts[0]?.isResumption).toBe(false);
    expect(bursts[1]?.isResumption).toBe(true);
    expect(bursts[1]?.endT).toBe("2026-06-10T11:00:00.000Z");
  });

  it("degrades to a single full-window burst when there are no idle markers", () => {
    const bursts = computeBurstSpans({
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T10:45:00.000Z",
      items: [],
    });
    expect(bursts).toEqual([
      {
        startT: "2026-06-10T10:00:00.000Z",
        endT: "2026-06-10T10:45:00.000Z",
        isResumption: false,
      },
    ]);
  });

  it("uses the last item time as the window end when the session is unmerged", () => {
    const bursts = computeBurstSpans({
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: null,
      items: [say("2026-06-10T10:00:00.000Z"), say("2026-06-10T10:01:00.000Z")],
    });
    expect(bursts).toHaveLength(1);
    expect(bursts[0]?.endT).toBe("2026-06-10T10:01:00.000Z");
  });

  it("returns no bursts for an unparseable start", () => {
    expect(
      computeBurstSpans({ startedAt: "nope", endedAt: null, items: [] })
    ).toEqual([]);
  });

  it("keeps a tool run inside its burst instead of idling through it", () => {
    const bursts = computeBurstSpans({
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T10:20:00.000Z",
      items: [
        toolRun("2026-06-10T10:00:00.000Z", "2026-06-10T10:10:00.000Z"),
        say("2026-06-10T10:16:00.000Z"),
      ],
    });

    expect(bursts).toEqual([
      {
        startT: "2026-06-10T10:00:00.000Z",
        endT: "2026-06-10T10:10:00.000Z",
        isResumption: false,
      },
      {
        startT: "2026-06-10T10:16:00.000Z",
        endT: "2026-06-10T10:20:00.000Z",
        isResumption: true,
      },
    ]);
  });

  it("extends the window to trace items that run past `endedAt`", () => {
    const bursts = computeBurstSpans({
      startedAt: SESSION_STARTED_AT,
      endedAt: SESSION_ENDED_AT,
      items: [say(LAST_TRACE_ITEM_AT)],
    });

    expect(bursts.at(-1)?.endT).toBe(LAST_TRACE_ITEM_AT);
  });
});

describe("trace-item timing survives the API client's date revival (ISS-5771)", () => {
  it("keeps `t` a string, so the item still moves the window", () => {
    const parsed = JSON.parse(
      JSON.stringify({ t: LAST_TRACE_ITEM_AT }),
      reviveWithDates
    ) as { t: string };

    expect(typeof parsed.t).toBe("string");

    const bursts = computeBurstSpans({
      startedAt: SESSION_STARTED_AT,
      endedAt: SESSION_ENDED_AT,
      items: [say(parsed.t)],
    });

    expect(bursts.at(-1)?.endT).toBe(LAST_TRACE_ITEM_AT);
  });

  it("collapses to the session window when `t` arrives as a Date", () => {
    const revived = new Date(LAST_TRACE_ITEM_AT) as unknown as string;

    const bursts = computeBurstSpans({
      startedAt: SESSION_STARTED_AT,
      endedAt: SESSION_ENDED_AT,
      items: [say(revived)],
    });

    expect(bursts.at(-1)?.endT).toBe(SESSION_ENDED_AT);
  });
});

function toolRun(t: string, endT: string): MergedTraceItem {
  return {
    type: "tools",
    sessionId: "s1",
    t,
    tMs: Date.parse(t),
    endMs: Date.parse(endT),
    summary: "12 migration tools",
    hasFail: false,
    failN: 0,
  };
}

const SESSION_STARTED_AT = "2026-07-30T09:00:00.000Z";
const SESSION_ENDED_AT = "2026-07-30T09:05:00.000Z";
const LAST_TRACE_ITEM_AT = "2026-08-01T12:00:00.000Z";
