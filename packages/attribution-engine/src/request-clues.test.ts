import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { EdgeKind } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { requestClues } from "./request-clues.ts";

describe("candidate evidence boundaries", () => {
  it("keeps pre-compaction mentions out of a later request", async () => {
    const transcript = new Transcript("synthetic");
    transcript.user("Inspect the display.");
    transcript.answer("The log mentions PRD-10.");
    const first = transcript.jsonl();
    transcript.call("Tool", {}, "Reviewed PRD-90.");
    const tail = transcript.jsonl().slice(first.length);
    const compact = JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: {},
    });
    const lines = `${first}${compact}\n${tail}`.trim().split("\n");
    const graph = await buildFlow(readLines(lines), Harness.Claude);
    const clues = requestClues(graph, []);
    expect(graph.ledger.requests[1]?.compacted).toBe(true);
    expect(
      graph.ledger.requests.map((request) =>
        clues(request)?.map(({ artifact }) => artifact.id)
      )
    ).toEqual([["PRD-10"], ["PRD-90"]]);
  });

  it("keeps a different capture fragment from supplying a clue", async () => {
    const transcript = new Transcript("synthetic");
    transcript.user("Inspect the display.");
    transcript.call("Tool", {}, "Finished");
    const first = transcript.jsonl();
    transcript.answer("PRD-90 was mentioned.");
    const tail = transcript.jsonl().slice(first.length);
    const lines = `${first}{"partial":\n${tail}`.trim().split("\n");
    const graph = await buildFlow(readLines(lines), Harness.Claude);
    const clues = requestClues(graph, []);
    expect(graph.ledger.requests.map(clues)).toEqual([
      undefined,
      [
        expect.objectContaining({
          artifact: expect.objectContaining({ id: "PRD-90" }),
          kind: EdgeKind.IdReference,
        }),
      ],
    ]);
  });
});
