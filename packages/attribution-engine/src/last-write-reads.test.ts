import { describe, expect, it } from "vitest";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { emptyTerms, type Node, NodeKind } from "./graph-model.ts";
import { clearlyFor } from "./last-write-reads.ts";
import { callHandles, commandPaths, resultHandles } from "./shell-handles.ts";

describe("reads after the last write", () => {
  it("accepts reads of the branch's own pull request, a run its checks printed, and worktree files", () => {
    const calls = [head(1), checks(2, "101")];
    expect(clearlyFor(pullRead(3), calls, branch, ["/w"], 9)).toBe(true);
    expect(clearlyFor(runRead(3, "101"), calls, branch, ["/w"], 9)).toBe(true);
    expect(
      clearlyFor(fileRead(3, "/w/src/a.ts"), calls, branch, ["/w"], 9)
    ).toBe(true);
  });

  it("refuses an unlinked run, a file outside the worktree, a call with no read, and a link printed after the close", () => {
    const calls = [head(1), checks(2, "101")];
    expect(clearlyFor(runRead(3, "102"), calls, branch, ["/w"], 9)).toBe(false);
    expect(
      clearlyFor(fileRead(3, "/review/status.txt"), calls, branch, ["/w"], 9)
    ).toBe(false);
    expect(clearlyFor(node(3), calls, branch, ["/w"], 9)).toBe(false);
    expect(
      clearlyFor(
        runRead(3, "101"),
        [head(1), checks(12, "101")],
        branch,
        ["/w"],
        9
      )
    ).toBe(false);
    expect(clearlyFor(undefined, calls, branch, ["/w"], 9)).toBe(false);
  });

  it("reads named and printed run ids from commands and results", () => {
    expect(
      callHandles("Bash", { command: "gh run watch 102" }).namedRuns
    ).toEqual(["102"]);
    expect(
      resultHandles(
        "tests\tpass\thttps://github.com/o/r/actions/runs/101/job/201"
      ).printedRuns
    ).toEqual(["101"]);
    expect(
      callHandles("Bash", {
        command: "git log -1 9da18c5889 && gh pr view 8102",
      }).namedCommits
    ).toEqual(["9da18c5889"]);
  });
});

describe("command-text paths", () => {
  it("keeps read paths and drops redirects, devices, flags, URLs, variables and heredoc bodies", () => {
    expect(
      commandPaths(
        "cd /synthetic/review && cat result-*.md scripts/ci/x.ts --flag 2>/dev/null > /tmp/out.txt; curl https://a.b/c $HOME/x <<'EOF'\n/inside/heredoc\nEOF"
      )
    ).toEqual(["/synthetic/review", "scripts/ci/x.ts"]);
  });
});

const branch: Artifact = { kind: ArtifactKind.Branch, id: "feature/display" };
const pull: Artifact = {
  kind: ArtifactKind.PullRequest,
  id: "41",
  repo: "o/r",
};

function node(line: number, extra: Partial<Node> = {}): Node {
  return {
    bytes: 0,
    evidence: emptyTerms(),
    index: line,
    kind: NodeKind.Call,
    line,
    produces: emptyTerms(),
    turn: 0,
    ...extra,
  };
}

function head(line: number): Node {
  return node(line, { pullHeads: [{ pull, branch: branch.id }] });
}

function checks(line: number, run: string): Node {
  return node(line, { target: pull, printedRuns: [run] });
}

function pullRead(line: number): Node {
  return node(line, { target: pull });
}

function runRead(line: number, run: string): Node {
  return node(line, { namedRuns: [run] });
}

function fileRead(line: number, path: string): Node {
  return node(line, { evidence: { ...emptyTerms(), paths: [path] } });
}
