import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.ReceiptsDelayedMerge;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("merge-queue and auto-merge receipts", () => {
  it.each([
    {
      mode: "enqueue",
      flags: "",
      output: `✓ Pull request ${repo}#41 will be added to the merge queue for main when ready`,
    },
    {
      mode: "auto-merge",
      flags: " --auto --squash",
      output: `✓ Pull request ${repo}#41 will be automatically merged via squash when all requirements are met`,
    },
  ])(
    "records a successful $mode as a write to the PR head",
    async ({ flags, output }) => {
      const capture = headed();
      capture.call(
        "Bash",
        { command: `gh pr merge 41 --repo ${repo}${flags}` },
        output
      );
      expect(await paid(capture)).toEqual([
        { kind: ArtifactKind.Branch, id: branch },
      ]);
    }
  );

  it("records nothing for a merge-queue status read", async () => {
    const capture = headed();
    capture.call(
      "Bash",
      {
        command: `gh pr view 41 --repo ${repo} --json autoMergeRequest,mergeStateStatus`,
      },
      JSON.stringify({
        autoMergeRequest: { enabledAt: "2026-12-04T00:00:00Z" },
        mergeStateStatus: "CLEAN",
      })
    );
    expect(await paid(capture)).toEqual([]);
  });
});

const branch = "feature/queue";
const repo = "org/repo";
const cwd = "/synthetic/queue-work";

function headed(): Transcript {
  const capture = new Transcript("merge", 20, cwd);
  capture.user("Queue the pull request.");
  capture.call(
    "Bash",
    { command: `gh pr view 41 --repo ${repo} --json headRefName` },
    JSON.stringify({ headRefName: branch })
  );
  return capture;
}

async function paid(capture: Transcript) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), {
      harness: Harness.Claude,
      segmentTape,
    }),
    Harness.Claude
  );
  graph.segments = segmentTape.finish();
  const index = new TaskWrites(graph);
  return index
    .ledgerWrites(Number.POSITIVE_INFINITY)
    .flatMap(({ artifact, call }) => {
      const head = index.canonical(
        artifact,
        call.line,
        Number.POSITIVE_INFINITY
      );
      return head ? [head] : [];
    });
}
