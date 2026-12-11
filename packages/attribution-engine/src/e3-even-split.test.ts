import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { type CaptureGraph, NodeKind } from "./graph-model.ts";
import { LedgerScope } from "./ledger-scope.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Reason } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";
import { WorkspaceLedger } from "./workspace-ledger.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12EvenSplit;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("even split across branches pushed from one directory", () => {
  it("splits a request after both pushes evenly when no finer evidence picks one", async () => {
    const capture = new Transcript("split", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    capture.user("Check the view once more.");
    readView(capture);
    const graph = await graphOf(capture);
    expect(paid(graph, 4, LedgerScope.M12EvenSplit)).toEqual([
      [{ kind: ArtifactKind.Branch, id: first, repo }, Reason.WorkspaceSplit],
      [{ kind: ArtifactKind.Branch, id: second, repo }, Reason.WorkspaceSplit],
    ]);
    expect(paid(graph, 4, LedgerScope.M12)).toBeUndefined();
  });

  it("pays the one branch the request names", async () => {
    const capture = new Transcript("named", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    capture.user(`Check the view on ${second} once more.`);
    readView(capture);
    const graph = await graphOf(capture);
    expect(paid(graph, 4, LedgerScope.M12EvenSplit)).toEqual([
      [{ kind: ArtifactKind.Branch, id: second, repo }, Reason.WorkspaceWrite],
    ]);
  });

  it("leaves the ordered join unchanged when one branch is pushed next", async () => {
    const capture = new Transcript("ordered", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    const graph = await graphOf(capture);
    for (const scope of [LedgerScope.M12EvenSplit, LedgerScope.M12]) {
      expect(paid(graph, 0, scope)).toEqual([
        [{ kind: ArtifactKind.Branch, id: first, repo }, Reason.WorkspaceWrite],
      ]);
      expect(paid(graph, 2, scope)).toEqual([
        [
          { kind: ArtifactKind.Branch, id: second, repo },
          Reason.WorkspaceWrite,
        ],
      ]);
    }
  });

  it("never counts a temporary proof ref pushed from a commit id as a branch to split across", async () => {
    const capture = new Transcript("proof", 20, cwd);
    research(capture, "first");
    push(capture, first);
    capture.call(
      "Bash",
      { command: `git push origin ${sha}:refs/heads/${proof}` },
      `To github.com:${repo}.git\n * [new branch]      ${sha} -> ${proof}`
    );
    capture.answer("Published the proof ref.", "end_turn");
    capture.user("Check the view once more.");
    readView(capture);
    const graph = await graphOf(capture);
    expect(paid(graph, 3, LedgerScope.M12EvenSplit)).toBeUndefined();
  });

  it("never counts a proof ref whose push result shows a commit id as its source", async () => {
    const capture = new Transcript("proof-result", 20, cwd);
    research(capture, "first");
    push(capture, first);
    capture.call(
      "Bash",
      { command: `git push origin "$PROOF_SHA":refs/heads/${proof}` },
      `To github.com:${repo}.git\n * [new branch]      ${sha} -> ${proof}`
    );
    capture.answer("Published the proof ref.", "end_turn");
    capture.user("Check the view once more.");
    readView(capture);
    const graph = await graphOf(capture);
    expect(paid(graph, 3, LedgerScope.M12EvenSplit)).toBeUndefined();
  });

  it("leaves a request after the last push Other when the line's E5 reading ties it to no branch", async () => {
    const capture = new Transcript("untied", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    capture.user("Look at the shared notes.");
    capture.call(
      "Read",
      { file_path: "/synthetic/elsewhere/notes.md" },
      "1\tnotes"
    );
    capture.answer("Read.", "end_turn");
    const graph = await graphOf(capture);
    expect(paid(graph, 4, LedgerScope.M12EvenSplit)).toBeUndefined();
  });

  it("divides the request's dollars evenly between the two branches", async () => {
    const capture = new Transcript("dollars", 20, cwd);
    research(capture, "first");
    push(capture, first);
    research(capture, "second");
    push(capture, second);
    capture.user("Check the view once more.");
    readView(capture);
    const rows = attribute(await graphOf(capture)).rows;
    const last = rows.at(-1)?.allocations ?? [];
    expect(last.map(({ recipient }) => recipient)).toEqual([
      { kind: ArtifactKind.Branch, id: first, repo },
      { kind: ArtifactKind.Branch, id: second, repo },
    ]);
    const [left, right] = last.map(({ units }) =>
      Object.values(units).reduce((sum, value) => sum + (value ?? 0), 0)
    );
    expect(left).toBeGreaterThan(0);
    expect(Math.abs((left ?? 0) - (right ?? 0))).toBeLessThanOrEqual(
      Object.keys(last[0]?.units ?? {}).length
    );
  });
});

describe("even split across plan-phase documents written from one directory", () => {
  it("splits work before code work across the two plans written later from the directory", async () => {
    const rows = await planning("Work on ISS-520 and ISS-521.");
    expect(allocated(rows, 0)).toEqual([
      [{ kind: ArtifactKind.Document, id: "PLN-41" }, Reason.WorkspaceSplit],
      [{ kind: ArtifactKind.Document, id: "PLN-42" }, Reason.WorkspaceSplit],
    ]);
  });

  it("pays only the one plan the request names", async () => {
    const rows = await planning("Write PLN-42 for ISS-521.");
    expect(allocated(rows, 0).map(([recipient]) => recipient)).toEqual([
      { kind: ArtifactKind.Document, id: "PLN-42" },
    ]);
  });
});

const cwd = "/synthetic/split-work";
const first = "feature/first";
const second = "feature/second";
const repo = "org/repo";
const sha = "b8a772180fbe77f189d27d775655ce79515822f0";
const proof = "proof/ISS-1-b8a77218";

type Topic = "first" | "second";

function research(capture: Transcript, topic: Topic): void {
  capture.user(`Investigate the ${topic} caption and fix it.`);
  capture.call("Bash", { command: `rg ${topic} src` }, `src/view.ts: ${topic}`);
  capture.answer(`The ${topic} caption is fixed in the view.`);
}

function readView(capture: Transcript): void {
  capture.call(
    "Read",
    { file_path: `${cwd}/src/view.ts` },
    "1\texport const caption = 'first second';"
  );
  capture.answer("The view reads correctly.", "end_turn");
}

function push(capture: Transcript, name: string): void {
  capture.call(
    "Bash",
    { command: `git push -u origin ${name}` },
    `To github.com:${repo}.git\n * [new branch] ${name} -> ${name}`
  );
  capture.answer("Published.", "end_turn");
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

function paid(graph: CaptureGraph, position: number, scope: LedgerScope) {
  const node = graph.nodes
    .filter(({ kind }) => kind === NodeKind.Call)
    .sort((a, b) => a.line - b.line)
    .at(position);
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
    ?.map(({ recipient, reason }) => [recipient, reason]);
}

const planRoot = "/synthetic/repo";
const worktree = "/synthetic/repo-520";
const featureBranch = "feat/iss-520";

async function planning(prompt: string) {
  const capture = new Transcript("planning", 20, planRoot);
  const lines = () => capture.jsonl().trim().split("\n").length;
  capture.user(prompt);
  capture.call(
    "Bash",
    { command: "git log --oneline -5" },
    "abc1234 Earlier change"
  );
  capture.create("PLN-41", "# Plan\nChange the display.");
  capture.create("PLN-42", "# Plan\nChange the caption.");
  capture.call(
    "Bash",
    { command: `git worktree add ${worktree} -b ${featureBranch}` },
    `Preparing worktree (new branch '${featureBranch}')`
  );
  const enter = lines();
  capture.call(
    "Edit",
    {
      file_path: `${worktree}/display.ts`,
      old_string: "small",
      new_string: "large",
    },
    `The file ${worktree}/display.ts has been updated.`
  );
  capture.call(
    "Bash",
    { command: `git commit -am display && git push origin ${featureBranch}` },
    `[${featureBranch} 1234abc] Change display\n 1 file changed\nTo https://github.com/example/display.git\n * [new branch]      ${featureBranch} -> ${featureBranch}`
  );
  const leave = lines();
  const rows = capture
    .jsonl()
    .trim()
    .split("\n")
    .map((line, index) =>
      index >= enter && index < leave
        ? line.replaceAll(`"cwd":"${planRoot}"`, `"cwd":"${worktree}"`)
        : line
    );
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(rows, { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph).rows;
}

function allocated(
  rows: Awaited<ReturnType<typeof planning>>,
  index: number
): [unknown, string][] {
  return (rows[index]?.allocations ?? []).map(({ recipient, reason }) => [
    recipient,
    reason,
  ]);
}
