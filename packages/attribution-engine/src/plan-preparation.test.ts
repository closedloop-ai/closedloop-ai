import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it.each([{ saved: true }, { saved: false }])(
    "follows a code inspection to the settled plan when its draft save is $saved",
    async ({ saved }) => {
      const capture = new Transcript(
        "draft-preparation",
        20,
        "/synthetic/repo"
      );
      capture.user("Draft the implementation plan for ISS-510.");
      const content = "Update the display caption.";
      const filePath = "/synthetic/draft/plan.md";
      capture.call(
        "Write",
        { file_path: filePath, content },
        "Saved",
        1,
        saved
          ? {
              type: "create",
              filePath,
              content,
              originalFile: null,
              structuredPatch: [],
            }
          : undefined
      );
      capture.call(
        "Bash",
        { command: "cd /synthetic/repo && git grep -l caption src | head -1" },
        "src/display.ts"
      );
      capture.create("PLN-510", content, content);
      capture.user("Create another issue for the follow-up.");
      capture.call(
        "mcp__closedloop__create-feature",
        {},
        JSON.stringify({
          slug: "ISS-520",
          id: "aaaaaaaa-0000-4000-8000-000000000052",
          operationReceipt: { operationId: "clop_issue", outcome: "committed" },
        })
      );
      const segmentTape = new SegmentTape();
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n"), { segmentTape }),
        Harness.Claude
      );
      graph.segments = segmentTape.finish();
      const result = attribute(graph);
      expect(result.rows[1]?.allocations).toMatchObject([
        {
          recipient: { kind: ArtifactKind.Document, id: "PLN-510" },
          units: { output: 20 },
        },
      ]);
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );
});
