import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { rowCoordinates } from "./result-row.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's aligned write rule (2026-12-03)", () => {
  it("keeps the same pushed head separate across repositories", async () => {
    const capture = new Transcript(
      "distinct-branch-repositories",
      6,
      "/synthetic/repo"
    );
    for (const repository of ["display", "service"]) {
      capture.user("Implement the display update.");
      capture.call(
        "Bash",
        { command: "git remote get-url origin" },
        `https://github.com/example/${repository}.git`
      );
      capture.call(
        "Bash",
        { command: "git switch feature/display" },
        "Switched to branch 'feature/display'"
      );
      capture.call(
        "Edit",
        {
          file_path: "/synthetic/repo/display.ts",
          old_string: "before",
          new_string: "after",
        },
        "The file has been updated."
      );
      capture.call(
        "Bash",
        { command: "git add display.ts && git commit -m display" },
        "[feature/display 1234abc] Display"
      );
      capture.call(
        "Bash",
        { command: "git push origin HEAD:feature/display" },
        `To https://github.com/example/${repository}.git\n * [new branch] HEAD -> feature/display`
      );
    }
    const result = await replay(capture);
    expect(result.allocated).toEqual(result.totals);
    for (const [index, repo] of [
      "example/display",
      "example/service",
    ].entries()) {
      expect(result.rows[index * 5 + 3]?.allocations).toMatchObject([
        {
          recipient: { kind: ArtifactKind.Branch, id: "feature/display", repo },
          units: { output: 6 },
        },
      ]);
      expect(result.rows[index * 5 + 4]?.allocations).toMatchObject([
        {
          recipient: { kind: ArtifactKind.Branch, id: "feature/display", repo },
          units: { output: 6 },
        },
      ]);
    }
  });

  it("pays a posted review to the fork head repository", async () => {
    const capture = new Transcript("fork-head", 6, "/synthetic/repo");
    capture.user("Review the display changes.");
    const url = "https://github.com/example/display/pull/41";
    capture.call(
      "Bash",
      {
        command: `gh pr view ${url} --json number,url,headRefName,headRepository,isCrossRepository`,
      },
      JSON.stringify({
        number: 41,
        url,
        headRefName: "feature/display",
        headRepository: { nameWithOwner: "contributor/display-fork" },
        isCrossRepository: true,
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
        id: 1,
        state: "COMMENTED",
        pull_request_url:
          "https://api.github.com/repos/example/display/pulls/41",
      })
    );
    const result = await replay(capture);
    expect(result.allocated).toEqual(result.totals);
    expect(result.rows.at(-1)?.allocations).toMatchObject([
      {
        recipient: {
          kind: ArtifactKind.Branch,
          id: "feature/display",
          repo: "contributor/display-fork",
        },
        units: { output: 6 },
      },
    ]);
  });
});

async function replay(capture: Transcript) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  const attributed = attribute(graph);

  return {
    allocated: allocationTotals(attributed.rows),
    totals: attributed.totals,
    rows: attributed.rows.map(
      rowCoordinates(graph, {
        session: "capture",
        thread: "capture",
        basename: "capture.jsonl",
      })
    ),
  };
}
