import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it("charges a plan readback after reassignment to the issue it fed", async () => {
    const capture = new Transcript("reassigned-plan", 20, "/synthetic/repo");
    capture.user("Draft PLN-510.");
    capture.create("PLN-510", "Add one empty-state regression case.");
    capture.user("Create an issue from PLN-510.");
    capture.call(
      "mcp__closedloop__get-document",
      { slug: "PLN-510" },
      JSON.stringify({
        slug: "PLN-510",
        latestVersion: 1,
        content: "Add one empty-state regression case.",
      })
    );
    capture.call(
      "mcp__closedloop__create-feature",
      { title: "Add one empty-state regression case." },
      JSON.stringify({
        slug: "ISS-520",
        id: "aaaaaaaa-0000-4000-8000-000000000052",
        operationReceipt: { operationId: "clop_issue", outcome: "committed" },
      })
    );
    const result = await replay(capture);
    expect(
      result.rows.map(({ allocations }) =>
        allocations.map(({ recipient }) => recipient)
      )
    ).toEqual([
      [{ kind: ArtifactKind.Document, id: "PLN-510" }],
      [{ kind: ArtifactKind.Issue, id: "ISS-520" }],
      [{ kind: ArtifactKind.Issue, id: "ISS-520" }],
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it.each([
    {
      repository: "display",
      recipient: {
        kind: ArtifactKind.Branch,
        id: "feature/display",
      },
    },
    { repository: "different", recipient: { kind: Remainder.Unknown } },
  ])(
    "requires an exact inline comment receipt for $repository",
    async ({ repository, recipient }) => {
      const capture = new Transcript("inline-comment", 20, "/synthetic/repo");
      capture.user("Review https://github.com/example/display/pull/41.");
      capture.call(
        "Bash",
        {
          command:
            "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
        },
        JSON.stringify({
          number: 41,
          url: "https://github.com/example/display/pull/41",
          headRefName: "feature/display",
        })
      );
      capture.call(
        "Bash",
        {
          command:
            "gh api --method POST repos/example/display/pulls/41/comments/9001/replies -f body='Update the caption' --jq '{id,html_url}'",
        },
        JSON.stringify({
          id: 9002,
          html_url: `https://github.com/example/${repository}/pull/41#discussion_r9002`,
        })
      );
      const result = await replay(capture);
      expect(result.rows[0]?.allocations).toMatchObject([
        { recipient, units: { output: 20 } },
      ]);
      expect(result.rows[1]?.allocations).toMatchObject([
        { recipient, units: { output: 20 } },
      ]);
    }
  );

  it("does not pay a PR from a successful read alone", async () => {
    const capture = new Transcript("read-only", 20, "/synthetic/repo");
    capture.user("Review https://github.com/example/display/pull/41.");
    capture.call(
      "Bash",
      {
        command:
          "gh pr view https://github.com/example/display/pull/41 --json number,url",
      },
      JSON.stringify({
        number: 41,
        url: "https://github.com/example/display/pull/41",
      })
    );
    const result = await replay(capture);
    expect(result.rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, units: { output: 20 } },
    ]);
  });
});

async function replay(capture: Transcript) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape }),
    Harness.Claude
  );
  graph.segments = segmentTape.finish();
  return attribute(graph);
}
