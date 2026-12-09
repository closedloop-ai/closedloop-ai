import { describe, expect, it } from "vitest";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("session token allocation", () => {
  it.each([
    { first: "prompt", prefix: [human("Look at PRD-71 and PRD-72.")] },
    {
      first: "tool output",
      prefix: [
        assistant("older", 0, call("list", "Read", { path: "./prior" })),
        replies(["list", "PRD-71 and PRD-72."]),
      ],
    },
  ])(
    "breaks a one-token tie by first recipient appearance in a $first",
    async ({ prefix }) => {
      const result = await replay([
        ...prefix,
        assistant("source", 1, call("read", "Read", { path: "./oneaa" })),
        replies(["read", "firstNameOne secondNameTwo"]),
        ...save(72, "firstNameOne"),
        ...save(71, "secondNameTwo"),
      ]);
      expect(
        result.rows.find(({ request }) => request.id === "source")?.allocations
      ).toMatchObject([
        {
          recipient: { kind: ArtifactKind.Document, id: "PRD-71" },
          units: { output: 1 },
        },
      ]);
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );
  it("conserves the largest safe raw token counts under fractional evidence weights", async () => {
    const total = 9_007_199_254_740_990;
    const result = await replay([
      assistant(
        "source",
        total,
        call("read-one", "Read", { path: "./oneaa" }),
        call("read-two", "Read", { path: "./two" })
      ),
      replies(
        ["read-one", "firstNameOne secondNameTwo"],
        ["read-two", "thirdNameThree"]
      ),
      ...save(71, "firstNameOne"),
      ...save(72, "secondNameTwo thirdNameThree"),
    ]);
    const shares = result.rows[0]?.allocations.map(({ units }) =>
      BigInt(units.output ?? 0)
    );
    expect(shares).toEqual([2_627_099_782_632_789n, 6_380_099_472_108_201n]);
    expect(shares?.reduce((sum, share) => sum + share, 0n)).toBe(BigInt(total));
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });
  it.each([
    {
      mode: "measured use",
      writers: [
        [71, "FieldAlpha FieldBravo"],
        [72, "FieldDelta"],
      ] as const,
      amounts: [4, 2],
    },
    {
      mode: "three tied uses",
      writers: [
        [71, "FieldAlpha"],
        [72, "FieldBravo"],
        [73, "FieldDelta"],
      ] as const,
      amounts: [2, 2, 2],
    },
  ])(
    "uses $mode and excludes an unrelated source",
    async ({ writers, amounts }) => {
      const result = await replay([
        assistant("source", 6, call("read", "Read", { path: "./fields" })),
        replies(["read", "FieldAlpha FieldBravo FieldDelta FieldFoxtrot"]),
        ...writers.flatMap(([number, text]) => save(number, text)),
        ...save(79, "Separate content"),
      ]);
      expect(
        result.rows[0]?.allocations.map(({ recipient, units }) => [
          "id" in recipient ? recipient.id : recipient.kind,
          units.output,
        ])
      ).toEqual(
        writers.map(([number], index) => [`PRD-${number}`, amounts[index]])
      );
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );
});

async function replay(raw: readonly Record<string, unknown>[]) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(
      raw.map((row) => JSON.stringify(row)),
      { segmentTape: tape }
    ),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph);
}

function human(content: unknown) {
  return {
    type: "user",
    sessionId: "whole-token-fixture",
    message: { content },
  };
}

function assistant(id: string, outputTokens: number, ...content: unknown[]) {
  return {
    type: "assistant",
    sessionId: "whole-token-fixture",
    message: { id, usage: { output_tokens: outputTokens }, content },
  };
}

function call(id: string, name: string, input: Record<string, unknown>) {
  return { type: "tool_use", id, name, input };
}

function replies(...entries: [string, unknown][]) {
  return human(
    entries.map(([toolId, content]) => ({
      type: "tool_result",
      tool_use_id: toolId,
      content: typeof content === "string" ? content : JSON.stringify(content),
    }))
  );
}

function save(number: number, text: string) {
  const slug = `PRD-${number}`;
  const callId = `write-${slug}`;
  return [
    assistant(
      `request-${slug}`,
      0,
      call(callId, "create_document_version", { slug, text })
    ),
    replies([
      callId,
      { document: { slug, version: { id: `version-${slug}`, number: 1 } } },
    ]),
  ];
}
