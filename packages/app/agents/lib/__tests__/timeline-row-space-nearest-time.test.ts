import type { TurnItem } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { translateTraceRowToRendered } from "../timeline-row-space";
import {
  epochSentinelSay,
  idlessSay,
  promptRow,
  subagentWithEventId,
} from "./timeline-row-space-fixtures";

describe("nearest-time fallback for a divergent web trace (FEA-4252 / FEA-3586)", () => {
  const sourceRows: TurnItem[] = [
    promptRow(0, "db-turn-1", "kick off"),
    idlessSay(1, "2026-07-09T10:45:00.000Z", 0),
    idlessSay(2, "2026-07-09T11:30:00.000Z", 1),
    idlessSay(3, "2026-07-09T12:15:00.000Z", 2),
  ];
  const renderedRows: TurnItem[] = [
    idlessSay(0, "2026-07-09T09:59:30.000Z", 4),
    idlessSay(1, "2026-07-09T10:00:02.000Z", 5),
    idlessSay(2, "2026-07-09T10:44:50.000Z", 6),
    idlessSay(3, "2026-07-09T11:29:40.000Z", 7),
    idlessSay(4, "2026-07-09T12:14:30.000Z", 8),
  ];

  it("resolves a click on a turn PAST the first hour to the right rendered row", () => {
    expect(translateTraceRowToRendered(2, sourceRows, renderedRows)).toBe(3);
  });

  it("resolves each divergent id-less turn to its own nearest rendered row", () => {
    expect(translateTraceRowToRendered(0, sourceRows, renderedRows)).toBe(1);
    expect(translateTraceRowToRendered(1, sourceRows, renderedRows)).toBe(2);
    expect(translateTraceRowToRendered(3, sourceRows, renderedRows)).toBe(4);
  });

  it("never returns null while the rendered trace has any landable row", () => {
    for (let row = 0; row < sourceRows.length; row++) {
      expect(
        translateTraceRowToRendered(row, sourceRows, renderedRows)
      ).not.toBeNull();
    }
  });
});

describe("nearest-time plausibility, tie, and epoch guards (FEA-4252)", () => {
  it("returns null on an equidistant tie rather than guessing the first row", () => {
    const source: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:05.000Z", 0)];
    const rendered: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.000Z", 7),
      idlessSay(1, "2026-07-09T10:00:10.000Z", 9),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(null);
  });

  it("still resolves when one candidate is strictly nearer than the rest (no tie)", () => {
    const source: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:09.000Z", 0)];
    const rendered: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.000Z", 0),
      idlessSay(1, "2026-07-09T10:00:10.000Z", 1),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });

  it("returns null when the only candidate is implausibly far in time (stale missing-tail trace)", () => {
    const source: TurnItem[] = [idlessSay(0, "2026-07-09T14:00:00.000Z", 0)];
    const rendered: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:00.000Z", 1)];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(null);
  });

  it("still binds to a distant-but-within-bound neighbor of a dropped turn", () => {
    const source: TurnItem[] = [idlessSay(0, "2026-07-09T10:09:00.000Z", 0)];
    const rendered: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:00.000Z", 1)];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(0);
  });

  it("treats a Unix-epoch sentinel timestamp as no usable time, not a 1970 instant", () => {
    const source: TurnItem[] = [epochSentinelSay(0)];
    const rendered: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.000Z", 1),
      idlessSay(1, "2026-07-09T10:05:00.000Z", 2),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(null);
  });

  it("ignores a rendered row whose only timestamp is the epoch sentinel when correlating", () => {
    const source: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:03.000Z", 0)];
    const rendered: TurnItem[] = [
      epochSentinelSay(0),
      idlessSay(1, "2026-07-09T10:00:05.000Z", 1),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });
});

describe("subagent-file scoping (FEA-4252 allowNearestTime)", () => {
  it("does not bind a root timeline click into a subagent sidechain via nearest-time", () => {
    const rootClick: TurnItem[] = [idlessSay(0, "2026-07-09T10:00:01.000Z", 0)];
    const subagentTrace: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.000Z", 1),
    ];
    expect(
      translateTraceRowToRendered(0, rootClick, subagentTrace, {
        allowNearestTime: false,
      })
    ).toBe(null);
  });

  it("still binds a subagent-file click by a shared strong id even with nearest-time disabled", () => {
    const source: TurnItem[] = [subagentWithEventId(0, "grp-1", "evt-shared")];
    const subagentTrace: TurnItem[] = [
      idlessSay(0, "2026-07-09T09:00:00.000Z", 1),
      subagentWithEventId(1, "grp-1", "evt-shared"),
    ];
    expect(
      translateTraceRowToRendered(0, source, subagentTrace, {
        allowNearestTime: false,
      })
    ).toBe(1);
  });
});
