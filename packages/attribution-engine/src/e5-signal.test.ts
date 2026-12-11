import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import {
  classifyE5,
  E5Group,
  E5Neutral,
  E5Signal,
  type E5Verdict,
} from "./e5-signal.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { type Node, NodeKind } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Reason, Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { callHandles } from "./shell-handles.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12E5Signal;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const work = "/synthetic/work";
const branchRef = "feature/display";
const branch: Artifact = { kind: ArtifactKind.Branch, id: branchRef };
const pullUrl = "https://github.com/example/display/pull/41";
const headSha = "0123456789abcdef0123456789abcdef01234567";
const prRead = `gh pr view ${pullUrl} --json number,url,headRefName,headRefOid`;
const prReceipt = JSON.stringify({
  number: 41,
  url: pullUrl,
  headRefName: branchRef,
  headRefOid: headSha,
});
const checkRuns = `gh api repos/example/display/commits/${headSha}/check-runs`;
const paidBranch = [
  { recipient: { kind: ArtifactKind.Branch, id: branchRef } },
];
const unpaid = [{ recipient: { kind: Remainder.Unknown } }];

describe("E5 signal groups after the branch's last push", () => {
  it("a1: pays a checks read of the worktree's own pull request", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "gh pr checks --watch" }, "build pass");
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.BranchCi,
      signals: [E5Signal.BranchCi],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a1: pays a checks read inside a polling loop", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      {
        command:
          "until gh pr checks | grep -q pass; do sleep 30; done; timeout 60 gh pr checks",
      },
      "build pass"
    );
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.BranchCi,
      signals: [E5Signal.BranchCi],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a2: ties a GraphQL review read to the pull request whose head the session read", async () => {
    const capture = pushed();
    capture.call("Bash", { command: prRead }, prReceipt);
    capture.call(
      "Bash",
      {
        command:
          'gh api graphql -f query=\'query { repository(owner: "example", name: "display") { pullRequest(number: 41) { reviewThreads(first: 50) { nodes { isResolved } } } } }\'',
      },
      "{}"
    );
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.BranchPull,
      signals: [E5Signal.BranchPull],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a1: pays a run listing filtered by the branch", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: `gh run list --branch ${branchRef} --limit 1` },
      "completed success"
    );
    expect((await lastVerdict(capture)).group).toBe(E5Group.BranchCi);
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a2: pays a comment read of the worktree's own pull request", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: "gh pr view --comments" },
      "reviewer: looks good"
    );
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.BranchPull,
      signals: [E5Signal.BranchPull],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a3: classifies enabling auto-merge on the worktree's own pull request; M12 keeps it an unverified write", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: "gh pr merge --auto --squash" },
      "Pull request will be automatically merged"
    );
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.BranchMerge,
      signals: [E5Signal.BranchMerge],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        reason: Reason.UnverifiedEffect,
      },
    ]);
  });

  it("a4: leaves a worktree file read that also reads a file outside it unpaid in this scope", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: "diff src/view.ts /tmp/old-view.ts" },
      "1c1"
    );
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.WorktreeFiles,
      signals: [E5Signal.WorktreeFiles, E5Signal.OutsideFiles],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("b: leaves a test run in the worktree unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "pnpm test" }, "12 passed");
    expect(await lastVerdict(capture)).toEqual({
      group: E5Group.Neutral,
      signals: [],
      neutral: E5Neutral.Tests,
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("b: leaves git status in the worktree unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "git status --short" }, "");
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.Neutral,
      neutral: E5Neutral.GitRead,
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("c: leaves an unfiltered run listing unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "gh run list --limit 5" }, "runs");
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.Other,
      signals: [E5Signal.UntiedCi],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("c: leaves a read of a file outside the worktree unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "cat /tmp/notes.txt" }, "notes");
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.Other,
      signals: [E5Signal.OutsideFiles],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });
});

describe("E5 signal horizon", () => {
  it("ties a check-runs read through a pull request head read whose result came before the close", async () => {
    const capture = pushed();
    capture.call("Bash", { command: prRead }, prReceipt);
    capture.call("Bash", { command: checkRuns }, "conclusion: success");
    expect((await lastVerdict(capture)).group).toBe(E5Group.BranchCi);
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("does not tie it when the head read's result arrives after the close", async () => {
    const capture = pushed();
    const read = capture.begin("Bash", { command: prRead });
    const checks = capture.begin("Bash", { command: checkRuns });
    capture.result(read, prReceipt);
    capture.result(checks, "conclusion: success");
    expect(read).not.toBe(checks);
    expect(await lastVerdict(capture)).toMatchObject({
      group: E5Group.Other,
      signals: [E5Signal.UntiedCi],
    });
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });
});

describe("E5 signal command text", () => {
  it("reads every exec_command a wrapped exec dispatches", () => {
    const raw = [
      `const a = await tools.exec_command({cmd: "gh pr checks", workdir: ${JSON.stringify(work)}});`,
      `const b = await tools.exec_command({cmd: "pnpm test", workdir: ${JSON.stringify(work)}});`,
    ].join("\n");
    expect(callHandles("exec", { raw }).e5Command).toBe(
      "gh pr checks\npnpm test"
    );
  });

  it("reads the script of a recorded argv", () => {
    expect(
      callHandles("CommandExecution", {
        command: ["/bin/zsh", "-lc", "gh run list --branch main"],
      }).e5Command
    ).toBe("gh run list --branch main");
  });

  it("keeps no command for a wrapped exec that dispatches no shell", () => {
    expect(
      callHandles("exec", { raw: "text(JSON.stringify({ok: true}));" })
        .e5Command
    ).toBeUndefined();
  });
});

describe("E5 signal classification of waits and missing calls", () => {
  it("classifies a wait by the call that started the cell it reads", () => {
    const starter = node(3, {
      e5Command: "gh pr checks --watch",
      cellId: "c1",
    });
    const wait = node(5, { waitCell: "c1", tool: "wait" });
    expect(
      classifyE5({
        call: wait,
        starter,
        calls: [starter, wait],
        branch,
        directories: [work],
        close: 6,
      })
    ).toEqual({ group: E5Group.BranchCi, signals: [E5Signal.BranchCi] });
  });

  it("puts a wait whose starter is unknown in group c", () => {
    const wait = node(5, { waitCell: "c1", tool: "wait" });
    expect(
      classifyE5({
        call: wait,
        starter: undefined,
        calls: [wait],
        branch,
        directories: [work],
        close: 6,
      })
    ).toEqual({
      group: E5Group.Other,
      signals: [E5Signal.UnstartedWait],
      tool: "wait",
    });
  });

  it("puts a share with no call in group c", () => {
    expect(
      classifyE5({
        call: undefined,
        starter: undefined,
        calls: [],
        branch,
        directories: [work],
        close: 10,
      })
    ).toEqual({ group: E5Group.Other, signals: [E5Signal.NoCall] });
  });
});

function pushed(): Transcript {
  const capture = new Transcript("e5-signal", 20, work);
  capture.user("Implement ISS-500.");
  capture.call(
    "Bash",
    { command: `git push origin HEAD:${branchRef}` },
    ` * [new branch] HEAD -> ${branchRef}`
  );
  return capture;
}

async function graphOf(capture: Transcript) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return graph;
}

async function lastVerdict(capture: Transcript): Promise<E5Verdict> {
  const graph = await graphOf(capture);
  const calls = graph.nodes
    .filter(({ kind }) => kind === NodeKind.Call)
    .sort((a, b) => a.line - b.line);
  const call = calls.at(-1);
  return classifyE5({
    call,
    starter: undefined,
    calls,
    branch,
    directories: [work],
    close: call?.line ?? 0,
  });
}

async function paidCloseAllocations(capture: Transcript) {
  return attribute(await graphOf(capture), {
    witnessHorizon: EvidenceHorizon.PaidClose,
  }).rows.at(-1)?.allocations;
}

function node(line: number, fields: Partial<Node>): Node {
  return {
    bytes: 0,
    cwd: work,
    evidence: { artifacts: [], names: [], paths: [] },
    index: line,
    kind: NodeKind.Call,
    line,
    produces: { artifacts: [], names: [], paths: [] },
    turn: 1,
    ...fields,
  };
}
