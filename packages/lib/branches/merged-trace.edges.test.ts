import type { TurnActor, TurnItem } from "@repo/api/src/types/agent-session";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { describe, expect, it } from "vitest";
import {
  buildMergedTrace,
  buildMergedTraceWithDiscards,
  type MergedTraceSessionInput,
} from "./merged-trace";

function isPromptItem(
  item: MergedTraceItem
): item is Extract<MergedTraceItem, { type: "prompt" | "say" }> {
  return item.type === "prompt";
}

const ISO_START = "2026-08-01T00:00:00.000Z";

function actor(): TurnActor {
  return { name: "Agent", sessionId: "s1", human: "Agent", color: "#000000" };
}

function session(turnItems: readonly TurnItem[]): MergedTraceSessionInput {
  return {
    sessionId: "s1",
    startedAt: ISO_START,
    actorName: "Agent",
    harness: "claude",
    turnItems,
  };
}

describe("buildMergedTrace — collectSessionTraceItems edge cases", () => {
  it("ignores a sessionstart turn item (!mapped is true → continue, no double-count)", () => {
    const result = buildMergedTrace([
      session([
        {
          type: "sessionstart",
          t: ISO_START,
          actor: actor(),
        },
      ]),
    ]);
    const sessionStarts = result.filter((item) => item.type === "sessionstart");
    expect(sessionStarts).toHaveLength(1);
  });

  it("ignores a mapped turn item with an invalid timestamp (NaN ms → continue)", () => {
    const promptWithBadTimestamp: TurnItem = {
      type: "prompt",
      _row: 1,
      t: "not-a-date",
      tMs: 0,
      cum: 0,
      actor: actor(),
      text: "hello",
    };
    const validPrompt: TurnItem = {
      type: "prompt",
      _row: 2,
      t: "2026-08-01T00:01:00.000Z",
      tMs: 60_000,
      cum: 0,
      actor: actor(),
      text: "world",
    };
    const result = buildMergedTrace([
      session([promptWithBadTimestamp, validPrompt]),
    ]);
    const prompts = result.filter(isPromptItem);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.text).toBe("world");
  });

  it("reports the turn it discarded for an unreadable timestamp", () => {
    const promptWithBadTimestamp: TurnItem = {
      type: "prompt",
      _row: 1,
      t: "not-a-date",
      tMs: 0,
      cum: 0,
      actor: actor(),
      text: "hello",
    };
    const validPrompt: TurnItem = {
      type: "prompt",
      _row: 2,
      t: "2026-08-01T00:01:00.000Z",
      tMs: 60_000,
      cum: 0,
      actor: actor(),
      text: "world",
    };

    const { items, unstampedCountBySession } = buildMergedTraceWithDiscards([
      session([promptWithBadTimestamp, validPrompt]),
    ]);

    expect(unstampedCountBySession.get("s1")).toBe(1);
    expect(items.filter(isPromptItem).map((item) => item.text)).toEqual([
      "world",
    ]);
  });

  it("records nothing for a Session whose every turn is placeable", () => {
    const { unstampedCountBySession } = buildMergedTraceWithDiscards([
      session([
        {
          type: "prompt",
          _row: 1,
          t: "2026-08-01T00:01:00.000Z",
          tMs: 60_000,
          cum: 0,
          actor: actor(),
          text: "world",
        },
      ]),
    ]);

    expect(unstampedCountBySession.size).toBe(0);
  });

  it("does not count a turn the trace deliberately does not represent", () => {
    const { unstampedCountBySession } = buildMergedTraceWithDiscards([
      session([{ type: "sessionstart", t: ISO_START, actor: actor() }]),
    ]);

    expect(unstampedCountBySession.size).toBe(0);
  });
});
