import type { TurnItem } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  actor,
  iso,
  promptTurn,
  sayTurn,
  session,
  toolItem,
  toolsTurn,
} from "./__tests__/merged-trace-fixtures";
import {
  buildMergedTrace,
  MERGED_TRACE_IDLE_THRESHOLD_MS,
  mapTurnItemToTrace,
  parseSubagentCostUsd,
} from "./merged-trace";

describe("mapTurnItemToTrace", () => {
  it("synthesized-only turn item types map to null", () => {
    const sessionStart: TurnItem = {
      type: "sessionstart",
      t: iso(0),
      actor: actor("s1"),
    };
    expect(mapTurnItemToTrace(sessionStart, "s1")).toBeNull();
    expect(mapTurnItemToTrace({ type: "idle", gap: 5 }, "s1")).toBeNull();
  });

  it("maps a tools turn item preserving per-tool rows and failure counts", () => {
    const tools: TurnItem = {
      type: "tools",
      _row: 1,
      t: iso(10),
      tMs: 10_000,
      endMs: 12_000,
      cum: 0.1,
      actor: actor("s1"),
      summary: "2 tools",
      items: [toolItem],
      hasFail: true,
      failN: 1,
      cats: { bash: 1 },
    };
    expect(mapTurnItemToTrace(tools, "s1")).toEqual({
      type: "tools",
      sessionId: "s1",
      t: iso(10),
      tMs: 10_000,
      endMs: 12_000,
      summary: "2 tools",
      hasFail: true,
      failN: 1,
      items: [toolItem],
    });
  });

  it("parses the subagent cost label into a number", () => {
    const sub: TurnItem = {
      type: "subagent",
      _row: 2,
      t: iso(20),
      tMs: 20_000,
      cum: 0.5,
      actor: actor("s1"),
      sub: "explorer",
      subagentType: "Explore",
      status: "done",
      model: "claude-opus-4-8",
      duration: "1m",
      tokens: "1k",
      cost: "$0.42",
      body: [],
    };
    const mapped = mapTurnItemToTrace(sub, "s1");
    expect(mapped).toMatchObject({ type: "subagent", costUsd: 0.42 });
  });
});

describe("parseSubagentCostUsd", () => {
  it("returns null for null or unparseable labels", () => {
    expect(parseSubagentCostUsd(null)).toBeNull();
    expect(parseSubagentCostUsd("n/a")).toBeNull();
  });

  it("strips currency formatting", () => {
    expect(parseSubagentCostUsd("$1,024.50")).toBe(1024.5);
  });
});

describe("buildMergedTrace", () => {
  it("synthesizes one sessionstart per session and k-way merges by timestamp", () => {
    const prompt: TurnItem = {
      type: "prompt",
      _row: 1,
      t: iso(10),
      tMs: 10_000,
      cum: 0.1,
      actor: actor("a"),
      text: "hi",
    };
    const say: TurnItem = {
      type: "say",
      _row: 1,
      t: iso(15),
      tMs: 15_000,
      cum: 0.2,
      actor: actor("b"),
      text: "yo",
    };
    const trace = buildMergedTrace([
      session({ sessionId: "a", startedAt: iso(0), turnItems: [prompt] }),
      session({ sessionId: "b", startedAt: iso(5), turnItems: [say] }),
    ]);
    expect(trace.map((item) => [item.type, item.sessionId])).toEqual([
      ["sessionstart", "a"],
      ["sessionstart", "b"],
      ["prompt", "a"],
      ["say", "b"],
    ]);
    expect(trace[0]).toMatchObject({
      type: "sessionstart",
      actor: { name: "Ada", harness: "claude" },
    });
  });

  it("synthesizes an idle marker only across a gap >= the idle threshold", () => {
    const gapSeconds = MERGED_TRACE_IDLE_THRESHOLD_MS / 1000;
    const early: TurnItem = {
      type: "event",
      _row: 1,
      t: iso(10),
      tMs: 10_000,
      dot: "g",
      text: "start",
    };
    const late: TurnItem = {
      type: "event",
      _row: 2,
      t: iso(10 + gapSeconds),
      tMs: (10 + gapSeconds) * 1000,
      dot: "b",
      text: "resume",
    };
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(10),
        turnItems: [early, late],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({
      type: "idle",
      sessionId: "a",
      t: iso(10),
      gapMs: MERGED_TRACE_IDLE_THRESHOLD_MS,
    });

    const near: TurnItem = {
      type: "event",
      _row: 2,
      t: iso(11),
      tMs: 11_000,
      dot: "b",
      text: "soon",
    };
    const dense = buildMergedTrace([
      session({ sessionId: "a", startedAt: iso(10), turnItems: [near] }),
    ]);
    expect(dense.some((item) => item.type === "idle")).toBe(false);
  });

  it("trails timestamp-less end markers after the chronological stream", () => {
    const end: TurnItem = { type: "end", text: "done" };
    const say: TurnItem = {
      type: "say",
      _row: 1,
      t: iso(30),
      tMs: 30_000,
      cum: 0.1,
      actor: actor("a"),
      text: "bye",
    };
    const trace = buildMergedTrace([
      session({ sessionId: "a", startedAt: iso(0), turnItems: [say, end] }),
    ]);
    expect(trace.at(-1)).toEqual({ type: "end", sessionId: "a", text: "done" });
  });

  it("skips a session-start with an unparseable startedAt", () => {
    const trace = buildMergedTrace([
      session({ sessionId: "a", startedAt: "not-a-date", turnItems: [] }),
    ]);
    expect(trace).toEqual([]);
  });
});

describe("buildMergedTrace — idle spans measure from the previous item's end", () => {
  const TEN_MINUTES_S = 600;

  it("sizes the pause after a long tool run from its end, not its start", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Date.parse(iso(TEN_MINUTES_S)) }),
          sayTurn(TEN_MINUTES_S + 360),
        ],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({ gapMs: 360_000 });
  });

  it("synthesizes nothing when the tool run leaves a sub-threshold pause", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Date.parse(iso(TEN_MINUTES_S)) }),
          sayTurn(TEN_MINUTES_S + 60),
        ],
      }),
    ]);
    expect(trace.some((item) => item.type === "idle")).toBe(false);
  });

  it("measures start-to-start between point events, which have no extent", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [promptTurn(0), sayTurn(300)],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({ gapMs: 300_000 });
  });

  it("anchors the marker at the instant the pause began", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Date.parse(iso(TEN_MINUTES_S)) }),
          sayTurn(TEN_MINUTES_S + 360),
        ],
      }),
    ]);
    const idle = trace.find((item) => item.type === "idle");
    expect(idle).toMatchObject({ t: iso(TEN_MINUTES_S) });
  });

  it("ignores a tool extent that ends before the run started", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(200),
        turnItems: [
          sayTurn(250),
          toolsTurn({ atSeconds: 300, endMs: Date.parse(iso(0)) }),
          sayTurn(600),
        ],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({ gapMs: 300_000 });
  });

  it("ignores a non-finite tool extent rather than sizing the pause from it", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Number.NaN }),
          sayTurn(300),
        ],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({ gapMs: 300_000 });
  });

  it("suppresses the marker when a tool run encloses the next item", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Date.parse(iso(TEN_MINUTES_S)) }),
          sayTurn(300),
        ],
      }),
    ]);
    expect(trace.some((item) => item.type === "idle")).toBe(false);
  });

  it("measures from the longest-running prior item, not the nearest one", () => {
    const trace = buildMergedTrace([
      session({
        sessionId: "a",
        startedAt: iso(0),
        turnItems: [
          toolsTurn({ atSeconds: 0, endMs: Date.parse(iso(TEN_MINUTES_S)) }),
          sayTurn(20),
          sayTurn(TEN_MINUTES_S + 180),
        ],
      }),
    ]);
    const idle = trace.filter((item) => item.type === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({ gapMs: 180_000 });
  });
});
