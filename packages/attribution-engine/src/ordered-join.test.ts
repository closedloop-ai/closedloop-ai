import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { type CaptureGraph, NodeKind } from "./graph-model.ts";
import { LedgerScope } from "./ledger-scope.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";
import { WorkspaceLedger } from "./workspace-ledger.ts";

describe("ordered worktree join", () => {
  it("pays each request to the next branch pushed at or after it from the same directory", async () => {
    const capture = new Transcript("ordered", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    const graph = await graphOf(capture);
    expect(paid(graph, "first", LedgerScope.M5OrderedJoin)).toEqual([
      { kind: ArtifactKind.Branch, id: first, repo },
    ]);
    expect(paid(graph, "second", LedgerScope.M5OrderedJoin)).toEqual([
      { kind: ArtifactKind.Branch, id: second, repo },
    ]);
    expect(paid(graph, "first", LedgerScope.M5)).toBeUndefined();
  });

  it("joins across a checkout that creates the pushed branch", async () => {
    const capture = new Transcript("creating", 20, cwd);
    research(capture, "first");
    checkout(capture, `git checkout -b ${first}`, first, true);
    push(capture, first);
    const graph = await graphOf(capture);
    expect(paid(graph, "first", LedgerScope.M5OrderedJoin)).toEqual([
      { kind: ArtifactKind.Branch, id: first, repo },
    ]);
    expect(paid(graph, "first", LedgerScope.M5)).toBeUndefined();
  });

  it("does not join across a checkout to another branch in the directory", async () => {
    const capture = new Transcript("switching", 20, cwd);
    research(capture, "first");
    checkout(capture, `git checkout ${second}`, second, false);
    push(capture, first);
    const graph = await graphOf(capture);
    expect(paid(graph, "first", LedgerScope.M5OrderedJoin)).toBeUndefined();
  });
});

const cwd = "/synthetic/ordered-work";
const first = "feature/first";
const second = "feature/second";
const repo = "org/repo";

type Topic = "first" | "second";

function research(capture: Transcript, topic: Topic): void {
  capture.user(`Investigate the ${topic} caption and fix it.`);
  capture.call("Bash", { command: `rg ${topic} src` }, `src/view.ts: ${topic}`);
  capture.answer(`The ${topic} caption is fixed in the view.`);
}

function push(capture: Transcript, name: string): void {
  capture.call(
    "Bash",
    { command: `git push -u origin ${name}` },
    `To github.com:${repo}.git\n * [new branch] ${name} -> ${name}`
  );
  capture.answer("Published.", "end_turn");
}

function checkout(
  capture: Transcript,
  command: string,
  name: string,
  created: boolean
): void {
  capture.call(
    "Bash",
    { command },
    `Switched to ${created ? "a new " : ""}branch '${name}'`
  );
}

async function graphOf(capture: Transcript): Promise<CaptureGraph> {
  const rows = capture.jsonl().trim().split("\n");
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(rows, { harness: Harness.Claude, segmentTape }),
    Harness.Claude
  );
  graph.segments = segmentTape.finish();
  return graph;
}

function paid(graph: CaptureGraph, topic: Topic, scope: LedgerScope) {
  const node = graph.nodes
    .filter(({ kind, tool }) => kind === NodeKind.Call && tool === "Bash")
    .sort((a, b) => a.line - b.line)
    .at(topic === "first" ? 0 : 2);
  const index = new TaskWrites(graph);
  const line = node?.line ?? 0;
  return new WorkspaceLedger(graph, index, scope)
    .pay({
      line,
      close: Number.POSITIVE_INFINITY,
      task: index.ownership.at(line),
      node,
      cwd: node?.cwd,
    })
    ?.map(({ recipient }) => recipient);
}
