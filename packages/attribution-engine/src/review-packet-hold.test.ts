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
  const ledgerScope = actual.LedgerScope.M12E5MiddleA;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const branchRef = "feature/display";
const review = "/synthetic/ISS-500/review/gen1";
const pinCommand = `cd /synthetic/work && git diff 1234abc HEAD > ${review}/diff.patch; shasum -a 256 ${review}/diff.patch`;
const pinReceipt = `${"a".repeat(64)}  ${review}/diff.patch`;
const readCommand = `cd ${review} && for f in result-*.md; do echo "=== $f"; cat $f; echo; done`;
const readReceipt = "=== result-approach.md\nNo findings for the branch diff.";

describe("review packet hold at the paid close", () => {
  it("holds a readback of a pinned folder at a close before the readback's result", async () => {
    const capture = reviewStart();
    capture.call("Bash", { command: pinCommand }, pinReceipt);
    pushBranch(capture);
    capture.call("Bash", { command: readCommand }, readReceipt);
    expect(await paidCloseAllocations(capture)).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, units: { output: 20 } },
    ]);
  });

  it("does not hold when the pin's result is not visible before the readback", async () => {
    const capture = reviewStart();
    pushBranch(capture);
    const pin = capture.begin("Bash", { command: pinCommand });
    const read = capture.begin("Bash", { command: readCommand });
    capture.result(pin, pinReceipt);
    capture.result(read, readReceipt);
    expect(pin).not.toBe(read);
    expect(await paidCloseAllocations(capture)).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Branch, id: branchRef },
        units: { output: 20 },
      },
    ]);
  });

  it("does not hold a readback of a folder that was never pinned", async () => {
    const capture = reviewStart();
    pushBranch(capture);
    capture.call("Bash", { command: readCommand }, readReceipt);
    expect(await paidCloseAllocations(capture)).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Branch, id: branchRef },
        units: { output: 20 },
      },
    ]);
  });
});

function reviewStart(): Transcript {
  const capture = new Transcript("packet-hold", 20, "/synthetic/repo");
  capture.user("Implement ISS-500.");
  capture.call(
    "Bash",
    { command: `git worktree add -b ${branchRef} /synthetic/work origin/main` },
    "HEAD is now at 1234abcd Display branch"
  );
  return capture;
}

function pushBranch(capture: Transcript): void {
  capture.call(
    "Bash",
    { command: `git -C /synthetic/work push origin HEAD:${branchRef}` },
    ` * [new branch] HEAD -> ${branchRef}`
  );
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
