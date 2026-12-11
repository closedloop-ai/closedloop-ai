import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { decode, object } from "./transcript-fields.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it("spreads six setup units across two completed saves", async () => {
    const capture = new Transcript("setup-writes", 4, "/synthetic/repo");
    capture.user("Save the display plan.");
    capture.create("PLN-51", "Display caption.");
    capture.user("Save the service plan.");
    capture.create("PLN-52", "Service names.");
    const result = await replay(capture);
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Document, id: "PLN-51" },
        units: { output: 4, cache_write_unknown: 3 },
      },
      {
        recipient: { kind: ArtifactKind.Document, id: "PLN-52" },
        units: { cache_write_unknown: 3 },
      },
    ]);
    expect(result.rows[1]?.allocations).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Document, id: "PLN-52" },
        units: { output: 4 },
      },
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it.each([
    { sameShape: true, expected: [4, 2] },
    { sameShape: false, expected: [3, 3] },
  ])(
    "weights proved use of the same setup prefix (shape matches: $sameShape)",
    async ({ sameShape, expected }) => {
      const capture = new Transcript("setup-reuse", 4, "/synthetic/repo");
      capture.user("Save the display plan.");
      capture.create("PLN-51", "Display caption.");
      capture.call(
        "mcp__closedloop__create-document-version",
        { slug: "PLN-51", content: "Display accessibility." },
        JSON.stringify({
          document: { slug: "PLN-51", version: { id: "second", number: 2 } },
        })
      );
      capture.user("Save the service plan.");
      capture.create("PLN-52", "Service names.");
      const result = await replay(capture, sameShape);
      expect(
        result.rows[0]?.allocations.map(
          ({ units }) => units.cache_write_unknown
        )
      ).toEqual(expected);
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );

  it.each([
    { finished: true, expected: Remainder.Other },
    { finished: false, expected: Remainder.Unknown },
  ])(
    "distinguishes finished=$finished when setup served no write",
    async ({ finished, expected }) => {
      const capture = new Transcript("setup-no-write", 4, "/synthetic/repo");
      capture.user("Review the implementation.");
      capture.call(
        "Read",
        { file_path: "/synthetic/repo/display.ts" },
        "const caption = 'Display';"
      );
      if (finished) {
        capture.answer("The display caption matches.", "end_turn");
      }
      const result = await replay(capture);
      const setup = result.rows[0]?.allocations.find(
        ({ units }) => units.cache_write_unknown === 6
      );
      expect(setup?.recipient).toEqual({ kind: expected });
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );
});

async function replay(capture: Transcript, sameShape?: boolean) {
  const lines = capture.jsonl().trim().split("\n");
  const assistant = object(decode(lines[1] ?? ""));
  const message = object(assistant.message);
  lines[1] = JSON.stringify({
    ...assistant,
    message: {
      ...message,
      usage: { ...object(message.usage), cache_creation_input_tokens: 6 },
    },
  });
  const segmentTape = new SegmentTape();
  const input = sameShape === undefined ? lines : loggedSetup(lines, sameShape);
  const graph = await buildFlow(
    readLines(input, { segmentTape }),
    Harness.Claude
  );
  graph.segments = segmentTape.finish();
  return attribute(graph);
}

function loggedSetup(lines: string[], sameShape: boolean): string[] {
  let ordinal = 0;
  return lines.flatMap((line) => {
    const row = object(decode(line));
    if (row.type !== "assistant") {
      return [line];
    }
    ordinal += 1;
    const id = `setup-use-${ordinal}`;
    return [
      JSON.stringify({
        type: "api-request",
        id,
        shapeHash:
          sameShape || ordinal < 3 ? "shared-shape" : "replacement-shape",
        base: ordinal === 1 ? undefined : "setup-use-1",
        keep: ordinal === 1 ? undefined : 1,
        tail: [ordinal === 1 ? "initial-message" : id],
      }),
      JSON.stringify({ ...row, requestRef: id }),
    ];
  });
}
