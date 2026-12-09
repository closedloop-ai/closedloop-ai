import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12E5SignalFiles;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const branchRef = "feature/display";
const paidBranch = [
  { recipient: { kind: ArtifactKind.Branch, id: branchRef } },
];
const unpaid = [{ recipient: { kind: Remainder.Unknown } }];

describe("E5 signal plus files after the branch's last push", () => {
  it("a4: pays a read naming a file inside the worktree", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: "diff src/view.ts /tmp/old-view.ts" },
      "1c1"
    );
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("a1: still pays a checks read of the worktree's own pull request", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "gh pr checks" }, "build pass");
    expect(await paidCloseAllocations(capture)).toMatchObject(paidBranch);
  });

  it("b: leaves a search that names no path unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "rg caption" }, "src/view.ts: caption");
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("b: a cd into the worktree is not file access", async () => {
    const capture = pushed();
    capture.call(
      "Bash",
      { command: "cd /synthetic/work/src && pnpm test" },
      "12 passed"
    );
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });

  it("c: leaves a read of a file outside the worktree unpaid", async () => {
    const capture = pushed();
    capture.call("Bash", { command: "cat /tmp/notes.txt" }, "notes");
    expect(await paidCloseAllocations(capture)).toMatchObject(unpaid);
  });
});

function pushed(): Transcript {
  const capture = new Transcript("e5-signal-files", 20, "/synthetic/work");
  capture.user("Implement ISS-500.");
  capture.call(
    "Bash",
    { command: `git push origin HEAD:${branchRef}` },
    ` * [new branch] HEAD -> ${branchRef}`
  );
  return capture;
}

async function paidCloseAllocations(capture: Transcript) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph, {
    witnessHorizon: EvidenceHorizon.PaidClose,
  }).rows.at(-1)?.allocations;
}
