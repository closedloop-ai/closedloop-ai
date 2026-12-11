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
  it.each([
    {
      receipt: "[feature/display 1234abc] Change display\n 1 file changed",
      pushed: `To https://github.com/example/display.git\n   aaaaaaa..1234abc  ${displayBranch} -> ${displayBranch}`,
      success: true,
    },
    {
      receipt: "Process exited with code 1\nOutput:\nnothing to commit",
      pushed: "Everything up-to-date",
      success: false,
    },
  ])(
    "routes implementation work with successful commit=$success and its push",
    async ({ receipt, pushed, success }) => {
      const result = await implementation(receipt, pushed);
      const branch = {
        kind: ArtifactKind.Branch,
        id: displayBranch,
        repo: "example/display",
      };
      const unknown = { kind: Remainder.Unknown };
      expect(result.rows.at(-1)?.allocations).toMatchObject([
        { recipient: issue, units: { output: 20 } },
      ]);
      expect(
        result.rows
          .slice(0, 4)
          .map(({ allocations }) => allocations[0]?.recipient)
      ).toEqual(
        success
          ? [branch, branch, branch, branch]
          : [unknown, unknown, unknown, unknown]
      );
      expect(allocationTotals(result.rows)).toEqual(result.totals);
    }
  );

  it("leaves implementation work with a successful commit and no push off the branch", async () => {
    const result = await implementation(
      "[feature/display 1234abc] Change display\n 1 file changed"
    );
    expect(result.rows.at(-1)?.allocations).toMatchObject([
      { recipient: issue, units: { output: 20 } },
    ]);
    expect(
      result.rows
        .slice(0, 4)
        .map(({ allocations }) => allocations[0]?.recipient)
    ).toEqual(Array.from({ length: 4 }, () => ({ kind: Remainder.Unknown })));
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });
});

const displayBranch = "feature/display";
const issue = { kind: ArtifactKind.Issue, id: "ISS-510" };

async function implementation(receipt: string, pushed?: string) {
  const capture = new Transcript("implementation", 20, "/synthetic/repo");
  capture.user("Implement ISS-510.");
  capture.call(
    "mcp__closedloop__get-feature",
    { slug: "ISS-510" },
    JSON.stringify({ slug: "ISS-510", status: "IN_PROGRESS" })
  );
  capture.call(
    "Edit",
    {
      file_path: "/synthetic/repo/display.ts",
      old_string: "small",
      new_string: "large",
    },
    "The file /synthetic/repo/display.ts has been updated."
  );
  capture.call("Bash", { command: "pnpm test" }, "All tests passed.");
  capture.call(
    "Bash",
    { command: "git add display.ts && git commit -m display" },
    receipt
  );
  if (pushed) {
    capture.call(
      "Bash",
      { command: `git push origin ${displayBranch}` },
      pushed
    );
  }
  capture.call(
    "mcp__closedloop__update-feature",
    { slug: "ISS-510", status: "DONE", expectedStatus: "IN_PROGRESS" },
    JSON.stringify({
      slug: "ISS-510",
      status: "DONE",
      operationReceipt: {
        operationId: "clop_status",
        outcome: "committed",
      },
    })
  );
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph);
}
