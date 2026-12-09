import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Reason, Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M10PlanPhaseFamily;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("restricted document phase in a directory no branch owns", () => {
  it("pays the one plan written later from the same directory for work before any code work", async () => {
    const rows = await planning();
    expect(paid(rows, 0)).toEqual([[plan, Reason.WorkspaceWrite]]);
  });

  it("leaves work after code work began unchanged", async () => {
    const rows = await planning();
    expect(paid(rows, 6)).toEqual([
      [{ kind: Remainder.Unknown }, Reason.MissingEvidence],
    ]);
  });
});

const cwd = "/synthetic/repo";
const plan = { kind: ArtifactKind.Document, id: "PLN-41" };
const worktree = "/synthetic/repo-520";
const featureBranch = "feat/iss-520";

async function planning() {
  const capture = new Transcript("planning", 20, cwd);
  const lines = () => capture.jsonl().trim().split("\n").length;
  capture.user("Work on ISS-520 and ISS-521.");
  capture.call(
    "Bash",
    { command: "git log --oneline -5" },
    "abc1234 Earlier change"
  );
  capture.create("PLN-41", "# Plan\nChange the display.");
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
    { command: "git add display.ts && git commit -m display" },
    `[${featureBranch} 1234abc] Change display\n 1 file changed`
  );
  capture.call(
    "Bash",
    { command: `git push origin ${featureBranch}` },
    `To https://github.com/example/display.git\n * [new branch]      ${featureBranch} -> ${featureBranch}`
  );
  const leave = lines();
  capture.call("Bash", { command: "git status --short" }, "");
  const enterAgain = lines();
  capture.call(
    "Bash",
    { command: `git commit -am size && git push origin ${featureBranch}` },
    `[${featureBranch} 5678def] Size\n 1 file changed\nTo https://github.com/example/display.git\n   1234abc..5678def  ${featureBranch} -> ${featureBranch}`
  );
  const leaveAgain = lines();
  capture.call(
    "mcp__closedloop__create-document-version",
    { slug: "PLN-41", content: "# Plan\nChange the display; done." },
    JSON.stringify({
      slug: "PLN-41",
      latestVersion: 2,
      operationReceipt: { operationId: "clop_v2", outcome: "committed" },
    })
  );
  const rows = capture
    .jsonl()
    .trim()
    .split("\n")
    .map((line, index) =>
      (index >= enter && index < leave) ||
      (index >= enterAgain && index < leaveAgain)
        ? line.replaceAll(`"cwd":"${cwd}"`, `"cwd":"${worktree}"`)
        : line
    );
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(rows, { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  const result = attribute(graph).rows;
  return result;
}

function paid(
  rows: Awaited<ReturnType<typeof planning>>,
  index: number
): [unknown, string][] {
  return (rows[index]?.allocations ?? []).map(({ recipient, reason }) => [
    recipient,
    reason,
  ]);
}
