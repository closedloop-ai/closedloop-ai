import { describe, expect, it, vi } from "vitest";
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

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12DirJoin;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("directory join", () => {
  it("joins a cd-chained command to the worktree it changes into", async () => {
    const graph = await pushedAfter(`cd ${worktree} && pnpm test`);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12DirJoinCd)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12)).toBeUndefined();
    expect(paid(graph, LedgerScope.M12DirJoinDepth)).toBeUndefined();
  });

  it("joins a chain whose cd hands over with a semicolon or names a trailing slash", async () => {
    for (const command of [
      `cd ${worktree}; pnpm test 2>&1 | tail -5`,
      `cd ${worktree}/ && pnpm lint && pnpm test`,
    ]) {
      const graph = await pushedAfter(command);
      expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([pushed]);
    }
  });

  it("joins a git command run with -C to that directory", async () => {
    const graph = await pushedAfter(`git -C ${worktree} status --short`);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12)).toBeUndefined();
  });

  it("resolves a relative cd against the recorded directory", async () => {
    const graph = await pushedAfter("cd ../feat && pnpm test", neighbour);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12)).toBeUndefined();
  });

  it("joins a folder two levels below the pushed root only with both rules", async () => {
    const graph = await pushedAfter(`cd ${worktree}/packages/app && pnpm test`);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12DirJoinCd)).toBeUndefined();
    expect(paid(graph, LedgerScope.M12DirJoinDepth)).toBeUndefined();
    expect(paid(graph, LedgerScope.M12)).toBeUndefined();
  });

  it("joins a recorded directory two levels below the pushed root under the depth rule alone", async () => {
    const graph = await pushedAfter("pnpm test", `${worktree}/packages/app`);
    expect(paid(graph, LedgerScope.M12DirJoinDepth)).toEqual([pushed]);
    expect(paid(graph, LedgerScope.M12)).toBeUndefined();
  });

  it("does not join a sibling worktree whose name extends the pushed one", async () => {
    for (const command of [
      `cd ${sibling} && pnpm test`,
      `cd ${sibling}/packages/app && pnpm test`,
    ]) {
      const graph = await pushedAfter(command);
      expect(paid(graph, LedgerScope.M12DirJoin)).toBeUndefined();
    }
  });

  it("does not join a cd to a directory outside every pushed root", async () => {
    const graph = await pushedAfter("cd /synthetic/elsewhere && pnpm test");
    expect(paid(graph, LedgerScope.M12DirJoin)).toBeUndefined();
  });

  it("keeps the recorded directory for a malformed or unresolved chain", async () => {
    for (const command of [
      "cd && pnpm test",
      "cd $WORKTREE && pnpm test",
      `cd ${worktree} extra && pnpm test`,
      "cd $(git rev-parse --show-toplevel) && pnpm test",
      `pnpm build && cd ${worktree} && pnpm test`,
      `cd ${worktree} || exit 1; pnpm test`,
      `cd ${worktree} | pnpm test`,
      `cd ${worktree} & pnpm test`,
      `cd ${worktree}\npnpm test`,
      `cd ${worktree}`,
    ]) {
      const graph = await pushedAfter(command);
      expect(paid(graph, LedgerScope.M12DirJoin)).toBeUndefined();
    }
  });

  it("does not let the pushed root absorb a worktree nested inside a worktrees folder", async () => {
    const nested = `${worktree}/.claude/worktrees/other/src`;
    const graph = await pushedAfter(`cd ${nested} && pnpm test`);
    expect(paid(graph, LedgerScope.M12DirJoin)).toBeUndefined();
  });

  it("does not let the pushed root absorb a worktree the capture creates inside it", async () => {
    const capture = new Transcript("nested-created", 20, main);
    capture.user("Fix the caption in a second worktree.");
    shell(
      capture,
      `git -C ${worktree} worktree add ${worktree}/nested -b feature/nested`,
      "Preparing worktree (new branch 'feature/nested')"
    );
    shell(capture, `cd ${worktree}/nested/src && pnpm test`, "ok");
    push(capture, worktree, branch);
    const graph = await graphOf(capture);
    expect(paid(graph, LedgerScope.M12DirJoin, 1)).toBeUndefined();
  });

  it("pays the nearest pushed root when a nested worktree pushes its own branch", async () => {
    const nested = `${worktree}/nest/inner`;
    const capture = new Transcript("nested-pushed", 20, main);
    capture.user("Fix the caption in both worktrees.");
    shell(capture, `cd ${nested}/src/view && pnpm test`, "ok");
    push(capture, worktree, branch);
    push(capture, nested, "feature/nested");
    const graph = await graphOf(capture);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([
      { kind: ArtifactKind.Branch, id: "feature/nested", repo },
    ]);
  });

  it("does not let a pushed parent absorb a pushed worktree directly inside it", async () => {
    const nested = `${worktree}/nested`;
    const capture = new Transcript("nested-child", 20, main);
    capture.user("Fix the caption in both worktrees.");
    shell(capture, `cd ${nested}/src/view && pnpm test`, "ok");
    push(capture, worktree, branch);
    push(capture, nested, "feature/nested");
    const graph = await graphOf(capture);
    expect(paid(graph, LedgerScope.M12DirJoin)).toEqual([
      { kind: ArtifactKind.Branch, id: "feature/nested", repo },
    ]);
  });

  it("fences the join with a checkout to another branch made deeper in the root", async () => {
    const capture = new Transcript("deep-checkout", 20, main);
    capture.user("Fix the caption.");
    shell(capture, `cd ${worktree}/packages/app && pnpm test`, "ok");
    shell(
      capture,
      `cd ${worktree}/packages/app && git checkout feature/other`,
      "Switched to branch 'feature/other'"
    );
    push(capture, worktree, branch);
    const graph = await graphOf(capture);
    expect(paid(graph, LedgerScope.M12DirJoin)).toBeUndefined();
  });
});

const main = "/synthetic/main";
const worktree = "/synthetic/wt/feat";
const sibling = "/synthetic/wt/feat-2";
const neighbour = "/synthetic/wt/home";
const branch = "feature/caption";
const repo = "org/repo";
const pushed = { kind: ArtifactKind.Branch, id: branch, repo };

function pushedAfter(command: string, cwd = main): Promise<CaptureGraph> {
  const capture = new Transcript("dir-join", 20, cwd);
  capture.user("Fix the caption and publish it.");
  shell(capture, command, "ok");
  push(capture, worktree, branch);
  return graphOf(capture);
}

function shell(capture: Transcript, command: string, result: string): void {
  capture.call("Bash", { command }, result);
}

function push(capture: Transcript, directory: string, name: string): void {
  capture.call(
    "Bash",
    { command: `git -C ${directory} push -u origin ${name}` },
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

function paid(graph: CaptureGraph, scope: LedgerScope, position = 0) {
  const node = graph.nodes
    .filter(({ kind, tool }) => kind === NodeKind.Call && tool === "Bash")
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
    ?.map(({ recipient }) => recipient);
}
