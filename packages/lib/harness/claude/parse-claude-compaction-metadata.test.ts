import { describe, expect, it } from "vitest";
import type { NormalizedCompaction } from "../types";
import { parseClaudeTranscript } from "./parse-claude";

const SCALARS = {
  trigger: "manual",
  preTokens: 552_254,
  postTokens: 19_491,
  cumulativeDroppedTokens: 532_763,
  durationMs: 118_054,
};

function markerLine(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "user",
    uuid: "compact-1",
    timestamp: "2026-07-09T12:00:00.000Z",
    isCompactSummary: true,
    message: { role: "user", content: "summary" },
    ...fields,
  });
}

function boundaryLine(
  metadata: Record<string, unknown>,
  anchor = "compact-1"
): string {
  return JSON.stringify({
    type: "system",
    subtype: "compact_boundary",
    uuid: `boundary-${anchor}`,
    timestamp: "2026-07-09T12:00:01.000Z",
    compactMetadata: {
      ...metadata,
      preCompactDiscoveredTools: ["Bash", "Read", "Edit"],
      preservedSegment: { headUuid: "h", anchorUuid: anchor, tailUuid: "t" },
      preservedMessages: {
        anchorUuid: anchor,
        uuids: ["u1"],
        allUuids: ["u2"],
      },
    },
  });
}

async function compactionsFrom(
  lines: string[]
): Promise<NormalizedCompaction[]> {
  const session = await parseClaudeTranscript(lines, { sessionId: "compact" });
  return (session?.compactions ?? []) as NormalizedCompaction[];
}

describe("compactMetadata scalars (ISS-7258 M2)", () => {
  it("joins the boundary's five scalars onto its marker", async () => {
    const [compaction] = await compactionsFrom([
      markerLine(),
      boundaryLine(SCALARS),
    ]);

    expect(compaction).toEqual({
      uuid: "compact-1",
      timestamp: "2026-07-09T12:00:00.000Z",
      ...SCALARS,
    });
  });

  it("joins regardless of which record arrives first", async () => {
    const [compaction] = await compactionsFrom([
      boundaryLine(SCALARS),
      markerLine(),
    ]);

    expect(compaction).toMatchObject(SCALARS);
  });

  it("reads NOTHING from a marker that carries compactMetadata itself", async () => {
    const [compaction] = await compactionsFrom([
      markerLine({ compactMetadata: { ...SCALARS } }),
    ]);

    expect(compaction).toEqual({
      uuid: "compact-1",
      timestamp: "2026-07-09T12:00:00.000Z",
    });
  });

  it("drops the two manifests and the discovered-tools array", async () => {
    const [compaction] = await compactionsFrom([
      markerLine(),
      boundaryLine(SCALARS),
    ]);

    expect(compaction).not.toHaveProperty("preservedSegment");
    expect(compaction).not.toHaveProperty("preservedMessages");
    expect(compaction).not.toHaveProperty("preCompactDiscoveredTools");
  });

  it("omits every scalar when no boundary named the marker", async () => {
    const [compaction] = await compactionsFrom([
      markerLine(),
      boundaryLine(SCALARS, "some-other-marker"),
    ]);

    expect(compaction).toEqual({
      uuid: "compact-1",
      timestamp: "2026-07-09T12:00:00.000Z",
    });
  });

  it("omits individually impossible counts rather than storing them", async () => {
    const [compaction] = await compactionsFrom([
      markerLine(),
      boundaryLine({
        trigger: "auto",
        preTokens: -1,
        postTokens: 1.5,
        cumulativeDroppedTokens: Number.MAX_SAFE_INTEGER + 2,
        durationMs: 42,
      }),
    ]);

    expect(compaction).toEqual({
      uuid: "compact-1",
      timestamp: "2026-07-09T12:00:00.000Z",
      trigger: "auto",
      durationMs: 42,
    });
  });

  it("omits a non-numeric count and a blank trigger", async () => {
    const [compaction] = await compactionsFrom([
      markerLine(),
      boundaryLine({
        trigger: "",
        preTokens: "",
        postTokens: true,
        cumulativeDroppedTokens: "12",
        durationMs: null,
      }),
    ]);

    expect(compaction).toEqual({
      uuid: "compact-1",
      timestamp: "2026-07-09T12:00:00.000Z",
    });
  });

  it("keeps each marker's own scalars across several compactions", async () => {
    const compactions = await compactionsFrom([
      markerLine({ uuid: "c1" }),
      boundaryLine({ trigger: "manual", preTokens: 10 }, "c1"),
      markerLine({ uuid: "c2", timestamp: "2026-07-09T13:00:00.000Z" }),
      boundaryLine({ trigger: "auto", preTokens: 20 }, "c2"),
    ]);

    expect(compactions.map((c) => [c.uuid, c.trigger, c.preTokens])).toEqual([
      ["c1", "manual", 10],
      ["c2", "auto", 20],
    ]);
  });
});
