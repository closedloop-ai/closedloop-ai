import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it.each([
    { received: 41, kind: ArtifactKind.Branch, id: "feature/display" },
    { received: 42, kind: Remainder.Unknown, id: undefined },
  ])(
    "settles a posted review with head evidence for pull $received",
    async ({ received, kind, id }) => {
      const capture = new Transcript("review-head", 20, "/synthetic/repo");
      capture.user("Review the proposed display changes.");
      capture.call(
        "Bash",
        {
          command:
            "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
        },
        JSON.stringify({
          number: received,
          url: `https://github.com/example/display/pull/${received}`,
          headRefName: "feature/display",
        })
      );
      capture.call(
        "mcp__github__pull_request_review_write",
        {
          method: "create",
          event: "COMMENT",
          owner: "example",
          repo: "display",
          pullNumber: 41,
        },
        JSON.stringify({
          id: 9001,
          state: "COMMENTED",
          pull_request_url:
            "https://api.github.com/repos/example/display/pulls/41",
        })
      );
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n")),
        Harness.Claude
      );
      const review = attribute(graph).rows.at(-1)?.allocations;
      expect(review).toHaveLength(1);
      expect(review?.[0]?.recipient).toEqual(id ? { kind, id } : { kind });
      expect(review?.[0]?.units).toEqual({ output: 20 });
    }
  );
  it.each([true, false])(
    "requires a landed branch for a local file (landed=%s)",
    async (landed) => {
      const capture = new Transcript("local-file", 20, "/synthetic/repo");
      capture.user("Write report.md.");
      capture.call(
        "Bash",
        { command: "git switch feature/display" },
        "Switched to branch 'feature/display'"
      );
      capture.call(
        "Write",
        {
          file_path: "/synthetic/repo/report.md",
          content: "Display checks passed.",
        },
        "File created successfully at: /synthetic/repo/report.md"
      );
      if (landed) {
        capture.call(
          "Bash",
          { command: "git push origin HEAD:feature/display" },
          "To https://github.com/example/display.git\n * [new branch] HEAD -> feature/display"
        );
      }
      const segmentTape = new SegmentTape();
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n"), { segmentTape }),
        Harness.Claude
      );
      graph.segments = segmentTape.finish();
      expect(attribute(graph).rows[1]?.allocations).toMatchObject([
        {
          recipient: landed
            ? { kind: ArtifactKind.Branch, id: "feature/display" }
            : { kind: Remainder.Unknown },
          units: { output: 20 },
        },
      ]);
    }
  );
});
