import type { TurnItem } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  buildTraceRowTranslators,
  transcriptIdentitiesMatch,
  translateRenderedRowToTrace,
  translateTraceRowToRendered,
} from "../timeline-row-space";
import {
  idlessSay,
  promptRow,
  sayRow,
  subagentGroupAt,
  subagentGroupUntimed,
  subagentRow,
  subagentToolGroup,
  subagentWithEventId,
  toolsRow,
  untimedSay,
} from "./timeline-row-space-fixtures";

describe("translateTraceRowToRendered (FEA-4252)", () => {
  const dbRows: TurnItem[] = [
    promptRow(0, "turn-1", "first prompt"),
    toolsRow(1, "toolu_a", "2026-07-09T10:00:01.000Z"),
    subagentRow(2, "agent-native-1"),
  ];
  const renderedRows: TurnItem[] = [
    sayRow(0, "cloud-preamble"),
    promptRow(1, "turn-1", "first prompt"),
    toolsRow(2, "toolu_a", "2026-07-09T10:00:01.000Z"),
    subagentRow(3, "agent-native-1"),
  ];

  it("maps each timeline (DB) row to the rendered row that owns the same identity", () => {
    expect(translateTraceRowToRendered(0, dbRows, renderedRows)).toBe(1);
    expect(translateTraceRowToRendered(1, dbRows, renderedRows)).toBe(2);
    expect(translateTraceRowToRendered(2, dbRows, renderedRows)).toBe(3);
  });

  it("matches a tools turn by an inner tool's provider id, not only the turn identity", () => {
    const dbToolByInner: TurnItem[] = [toolsRow(0, "toolu_x", null)];
    const renderedToolByInner: TurnItem[] = [
      sayRow(0, "preamble"),
      toolsRow(9, "toolu_x", null),
    ];
    expect(
      translateTraceRowToRendered(0, dbToolByInner, renderedToolByInner)
    ).toBe(9);
  });

  it("is the identity when the two projections coincide (desktop / aligned web)", () => {
    expect(translateTraceRowToRendered(1, dbRows, dbRows)).toBe(1);
    const sameShape = dbRows.map((row) => ({ ...row }));
    expect(translateTraceRowToRendered(2, dbRows, sameShape)).toBe(2);
  });

  it("falls back to the nearest-time rendered row when no identity is shared (FEA-4252)", () => {
    const partial: TurnItem[] = [
      sayRow(0, "early"),
      subagentRow(1, "unrelated-agent"),
    ];
    expect(translateTraceRowToRendered(2, dbRows, partial)).toBe(1);
  });

  it("does NOT trust equal length as alignment when identity misses (divergent same-length projections)", () => {
    const source: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.000Z", 0),
      idlessSay(1, "2026-07-09T10:10:00.000Z", 1),
      idlessSay(2, "2026-07-09T10:20:00.000Z", 2),
    ];
    const rendered: TurnItem[] = [
      idlessSay(0, "2026-07-09T09:50:00.000Z", 7),
      idlessSay(1, "2026-07-09T10:00:05.000Z", 8),
      idlessSay(2, "2026-07-09T10:10:05.000Z", 9),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
    expect(translateTraceRowToRendered(1, source, rendered)).toBe(2);
    expect(translateTraceRowToRendered(2, source, rendered)).toBe(2);
  });

  it("returns null only when the rendered trace has no landable row at all", () => {
    expect(translateTraceRowToRendered(2, dbRows, [])).toBe(null);
  });

  it("prefers a strong producer id over a NEARER-in-time non-identity row", () => {
    const source: TurnItem[] = [subagentWithEventId(0, "grp-1", "evt-real")];
    const rendered: TurnItem[] = [
      subagentToolGroup(0, "grp-1"),
      idlessSay(1, "2026-07-09T10:00:01.900Z", 5),
      subagentWithEventId(2, "grp-1", "evt-real"),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(2);
  });

  it("prefers a strong producer id over an earlier externalAgentId group match", () => {
    const source: TurnItem[] = [subagentWithEventId(0, "grp-1", "evt-real")];
    const rendered: TurnItem[] = [
      subagentToolGroup(0, "grp-1"),
      subagentWithEventId(1, "grp-1", "evt-real"),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });

  it("runs nearest-time BEFORE the group tag so a same-subagent earlier row cannot win", () => {
    const source: TurnItem[] = [subagentGroupAt(0, "grp-1", "10:30:00")];
    const rendered: TurnItem[] = [
      subagentGroupAt(0, "grp-1", "10:00:00"),
      idlessSay(1, "2026-07-09T10:29:55.000Z", 3),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });

  it("still uses the group tag when no strong id AND no usable timestamp resolve", () => {
    const source: TurnItem[] = [subagentGroupUntimed(0, "grp-9")];
    const rendered: TurnItem[] = [
      untimedSay(0, "preamble"),
      subagentGroupUntimed(1, "grp-9"),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });

  it("falls back to an externalAgentId group tag only when no stronger id matches", () => {
    const source: TurnItem[] = [subagentRow(0, "agent-native-1")];
    const rendered: TurnItem[] = [
      sayRow(0, "preamble"),
      subagentRow(1, "agent-native-1"),
    ];
    expect(translateTraceRowToRendered(0, source, rendered)).toBe(1);
  });
});

describe("translateRenderedRowToTrace (FEA-4252 'you are here')", () => {
  const dbRows: TurnItem[] = [
    promptRow(0, "turn-1", "first prompt"),
    toolsRow(1, "toolu_a", "2026-07-09T10:00:01.000Z"),
  ];
  const renderedRows: TurnItem[] = [
    sayRow(0, "cloud-preamble"),
    promptRow(1, "turn-1", "first prompt"),
    toolsRow(2, "toolu_a", "2026-07-09T10:00:01.000Z"),
  ];

  it("maps a rendered active row back into the source (bucket tl0) space", () => {
    expect(translateRenderedRowToTrace(2, dbRows, renderedRows)).toBe(1);
    expect(translateRenderedRowToTrace(1, dbRows, renderedRows)).toBe(0);
  });

  it("maps a cloud-only row back to its nearest-time source turn", () => {
    const cloudOnly: TurnItem[] = [
      idlessSay(0, "2026-07-09T10:00:00.200Z", 4),
      promptRow(1, "turn-1", "first prompt"),
      toolsRow(2, "toolu_a", "2026-07-09T10:00:01.000Z"),
    ];
    expect(translateRenderedRowToTrace(0, dbRows, cloudOnly)).toBe(0);
  });

  it("keeps the rendered row when no source turn carries a usable timestamp", () => {
    const untimedSource: TurnItem[] = [{ type: "end", text: "done" }];
    expect(translateRenderedRowToTrace(2, untimedSource, renderedRows)).toBe(2);
  });
});

describe("transcriptIdentitiesMatch (FEA-4252 staged matching)", () => {
  it("matches on a shared strong producer id", () => {
    expect(
      transcriptIdentitiesMatch(
        { eventId: "e1" },
        { eventId: "e1", providerToolUseId: "t9" }
      )
    ).toBe(true);
  });

  it("matches on exact timestamp + ordinal when no strong id is present", () => {
    expect(
      transcriptIdentitiesMatch(
        { timestamp: "2026-07-09T10:00:01.000Z", timestampOrdinal: 2 },
        { timestamp: "2026-07-09T10:00:01.000Z", timestampOrdinal: 2 }
      )
    ).toBe(true);
    expect(
      transcriptIdentitiesMatch(
        { timestamp: "2026-07-09T10:00:01.000Z", timestampOrdinal: 2 },
        { timestamp: "2026-07-09T10:00:01.000Z", timestampOrdinal: 3 }
      )
    ).toBe(false);
  });

  it("does not treat two undefined id fields as a match", () => {
    expect(transcriptIdentitiesMatch({ eventId: undefined }, {})).toBe(false);
  });
});

describe("buildTraceRowTranslators (FEA-4252 skeleton gate)", () => {
  const dbRows: TurnItem[] = [promptRow(0, "turn-1", "first prompt")];

  it("reports hasRenderedRows=false while the rendered trace is empty", () => {
    expect(buildTraceRowTranslators(dbRows, []).hasRenderedRows).toBe(false);
  });

  it("reports hasRenderedRows=true once the trace has rows", () => {
    expect(buildTraceRowTranslators(dbRows, dbRows).hasRenderedRows).toBe(true);
  });
});
