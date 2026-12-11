import type { TurnItem } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { buildTraceRowTranslators } from "../timeline-row-space";
import {
  idlessSay,
  promptRow,
  sayRow,
  subagentRow,
  toolsRow,
  untimedSay,
} from "./timeline-row-space-fixtures";

describe("timeline jump resolution (ISS-13045)", () => {
  const source: TurnItem[] = [
    promptRow(0, "turn-1", "prompt"),
    idlessSay(1, "2026-07-09T10:00:00.700Z", 0),
    toolsRow(2, "toolu_a", "2026-07-09T10:00:01.000Z"),
    subagentRow(3, "agent-native-1"),
  ];
  const rendered: TurnItem[] = [
    sayRow(0, "preamble"),
    promptRow(1, "turn-1", "prompt"),
    toolsRow(2, "toolu_a", "2026-07-09T10:00:01.000Z"),
    subagentRow(3, "agent-native-1"),
  ];

  it("main view: an id-less row still resolves through nearest-time", () => {
    const { toRendered } = buildTraceRowTranslators(source, rendered, {
      allowNearestTime: true,
    });
    expect(toRendered(1)).not.toBeNull();
  });

  it("subagent view: id-less rows resolve to null, id-bearing rows still bind", () => {
    const { toRendered } = buildTraceRowTranslators(source, rendered, {
      allowNearestTime: false,
    });
    expect(toRendered(0)).toBe(1);
    expect(toRendered(2)).toBe(2);
    expect(toRendered(1)).toBeNull();
  });

  it("partial upload: a turn within 10 minutes of the rendered tail resolves by time", () => {
    const tailSource: TurnItem[] = [
      ...source,
      toolsRow(4, "toolu_late", "2026-07-09T10:05:00.000Z"),
    ];
    const { toRendered } = buildTraceRowTranslators(tailSource, rendered, {
      allowNearestTime: true,
    });
    expect(toRendered(4)).not.toBeNull();
  });

  it("partial upload: a turn more than 10 minutes past the rendered tail is unresolvable", () => {
    const tailSource: TurnItem[] = [
      ...source,
      toolsRow(4, "toolu_late", "2026-07-09T10:11:00.000Z"),
      toolsRow(5, "toolu_later", "2026-07-09T11:30:00.000Z"),
    ];
    const { toRendered } = buildTraceRowTranslators(tailSource, rendered, {
      allowNearestTime: true,
    });
    expect(toRendered(4)).toBeNull();
    expect(toRendered(5)).toBeNull();
    expect(toRendered(2)).toBe(2);
  });

  it("two rendered rows stamped at the same instant as an id-less source row make it unresolvable", () => {
    const instant = "2026-07-09T10:00:03.000Z";
    const { toRendered } = buildTraceRowTranslators(
      [idlessSay(0, instant, 0)],
      [idlessSay(0, instant, 0), idlessSay(1, instant, 1)],
      { allowNearestTime: true }
    );
    expect(toRendered(0)).toBeNull();
  });

  it("an untimed, id-less source row is unresolvable even on the main view", () => {
    const { toRendered } = buildTraceRowTranslators(
      [...source, untimedSay(4, "no timestamp")],
      rendered,
      { allowNearestTime: true }
    );
    expect(toRendered(4)).toBeNull();
  });

  it("a row number absent from the source projection is unresolvable", () => {
    const { toRendered } = buildTraceRowTranslators(source, rendered, {
      allowNearestTime: true,
    });
    expect(toRendered(99)).toBeNull();
  });

  it("an empty rendered trace resolves nothing", () => {
    const { toRendered, hasRenderedRows } = buildTraceRowTranslators(
      source,
      []
    );
    expect(hasRenderedRows).toBe(false);
    expect(toRendered(0)).toBeNull();
  });

  describe("a clicked bar's own window", () => {
    const base = Date.parse("2026-07-09T10:00:00.000Z");
    const windowOf = (fromMinute: number, toMinute: number) => ({
      binStartMs: base + fromMinute * 60_000,
      binEndMs: base + toMinute * 60_000,
    });
    const timedRendered: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:01:00.000Z", 0),
      idlessSay(1, "2026-07-09T10:40:00.000Z", 0),
      idlessSay(2, "2026-07-09T10:50:00.000Z", 0),
    ];
    const farSource: TurnItem[] = [idlessSay(5, "2026-07-09T09:00:00.000Z", 0)];

    it("resolves a source row nearest-time cannot place to the earliest rendered row in the window", () => {
      const { toRendered } = buildTraceRowTranslators(
        farSource,
        timedRendered,
        {
          allowNearestTime: true,
        }
      );
      expect(toRendered(5)).toBeNull();
      expect(toRendered(5, windowOf(30, 60))).toBe(1);
    });

    it("wins over a nearest-time match that lies outside the window", () => {
      const nearSource: TurnItem[] = [
        idlessSay(5, "2026-07-09T10:01:30.000Z", 0),
      ];
      const { toRendered } = buildTraceRowTranslators(
        nearSource,
        timedRendered,
        { allowNearestTime: true }
      );
      expect(toRendered(5)).toBe(0);
      expect(toRendered(5, windowOf(45, 60))).toBe(2);
    });

    it("treats the window as start-inclusive and end-exclusive", () => {
      const { toRendered } = buildTraceRowTranslators(
        farSource,
        timedRendered,
        {
          allowNearestTime: true,
        }
      );
      expect(toRendered(5, windowOf(1, 40))).toBe(0);
      expect(toRendered(5, windowOf(40, 41))).toBe(1);
      expect(toRendered(5, windowOf(51, 60))).toBeNull();
    });

    it("tells two bars that share a jump row apart by the window passed", () => {
      const { toRendered } = buildTraceRowTranslators(
        farSource,
        timedRendered,
        {
          allowNearestTime: true,
        }
      );
      expect(toRendered(5, windowOf(0, 20))).toBe(0);
      expect(toRendered(5, windowOf(45, 60))).toBe(2);
    });

    it("stays unresolvable when the bar has no window (older producer)", () => {
      const { toRendered } = buildTraceRowTranslators(
        farSource,
        timedRendered,
        {
          allowNearestTime: true,
        }
      );
      expect(toRendered(5, {})).toBeNull();
    });

    it("stays unresolvable on a subagent view, where timestamps belong to another conversation", () => {
      const { toRendered } = buildTraceRowTranslators(
        farSource,
        timedRendered,
        {
          allowNearestTime: false,
        }
      );
      expect(toRendered(5, windowOf(30, 60))).toBeNull();
    });

    it("does not override a strong identity match", () => {
      const { toRendered } = buildTraceRowTranslators(source, rendered, {
        allowNearestTime: true,
      });
      expect(toRendered(2, windowOf(0, 1))).toBe(2);
    });
  });
});
