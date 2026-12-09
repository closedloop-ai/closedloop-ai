import { describe, expect, expectTypeOf, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Reason, type Recipient } from "./recipient.ts";
import { Detector } from "./rules/detectors.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("recorded Git commit effects", () => {
  it("keeps a verified commit as evidence and pays nothing to its branch without a push", async () => {
    expectTypeOf<{
      kind: typeof ArtifactKind.Commit;
      id: string;
    }>().not.toExtend<Recipient>();
    const capture = new Transcript(
      "commit-evidence",
      6,
      "/synthetic/repository"
    );
    capture.user("Commit the display change.");
    capture.call("Bash", { command: "git rev-parse HEAD" }, oldHead);
    const line = capture.time;
    capture.call(
      "Bash",
      { command: "git commit -m display" },
      "[display bbbbbbbbbb] Display"
    );
    capture.call("Bash", { command: "git rev-parse HEAD" }, newHead);
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude,
      [Detector.GitCommitHead]
    );
    const request = `msg_commit-evidence:line:${line}`;
    expect(
      graph.nodes.find(({ requestId }) => requestId === request)
    ).toMatchObject({
      commitEvidence: { kind: ArtifactKind.Commit, id: newHead },
    });
    const allocations = attribute(graph).rows.find(
      ({ request: row }) => row.id === request
    )?.allocations;
    expect(allocations?.length).toBeGreaterThan(0);
    expect(allocations).not.toContainEqual(
      expect.objectContaining({ recipient: displayBranch })
    );
  });

  it("records the literal Git commit receipt without paying its branch", async () => {
    const capture = new Transcript("git-opt-in", 20, "/synthetic/repository");
    capture.user("Record the changed display code.");
    capture.call("Bash", { command: "git rev-parse HEAD" }, oldHead);
    const payer = capture.time;
    capture.call(
      "Bash",
      { command: "git commit -m 'Update the display'" },
      "[display bbbbbbbbbb] Update the display"
    );
    capture.call("Bash", { command: "git rev-parse HEAD" }, newHead);
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude
    );
    const row = attribute(graph).rows.find(
      ({ request }) => request.id === `msg_git-opt-in:line:${payer}`
    );
    expect(row?.allocations[0]?.recipient).not.toEqual(displayBranch);
    expect(row?.allocations[0]?.units).toEqual({ output: 20 });
  });

  it("pays a verified commit's request to its branch through a later push from the same worktree", async () => {
    const capture = new Transcript("commit-push", 20, "/synthetic/repository");
    capture.user("Commit and publish the display change.");
    capture.call(
      "Bash",
      { command: "git switch display" },
      "Switched to branch 'display'"
    );
    const committed = capture.time;
    capture.call(
      "Bash",
      { command: "git commit -am 'Update the display'" },
      "[display bbbbbbbbbb] Update the display"
    );
    const pushed = capture.time;
    capture.call(
      "Bash",
      { command: "git push origin display" },
      "To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  display -> display"
    );
    const tape = new SegmentTape();
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
      Harness.Claude
    );
    graph.segments = tape.finish();
    const commitNode = graph.nodes.find(
      ({ requestId }) => requestId === `msg_commit-push:line:${committed}`
    );
    expect(commitNode?.branchCommit).toEqual(displayBranch);
    const rows = attribute(graph).rows;
    const allocation = (line: number) =>
      rows.find(({ request }) => request.id === `msg_commit-push:line:${line}`)
        ?.allocations;
    expect(allocation(pushed)).toMatchObject([
      {
        recipient: { ...displayBranch, repo: "example/display" },
        reason: Reason.ConfirmedEffect,
        units: { output: 20 },
      },
    ]);
    expect(allocation(committed)).toMatchObject([
      {
        recipient: { ...displayBranch, repo: "example/display" },
        reason: Reason.TaskPreparation,
        units: { output: 20 },
      },
    ]);
  });

  it.each([
    { case: "with a ref advance", expected: EffectVerdict.Verified },
    { case: "stdout plus ref advance", expected: EffectVerdict.Verified },
    { case: "with no prior ref" },
    { case: "with an unchanged ref" },
    { case: "short hash also describes the prior ref" },
    { case: "dry run prints a receipt" },
    { case: "shell prints a receipt" },
    { case: "with a different workspace" },
    { case: "with an intervening command" },
    { case: "with concurrent readback" },
    {
      case: "with two incompatible summaries",
      expected: EffectVerdict.Conflict,
    },
    {
      case: "with a contradictory saved head",
      expected: EffectVerdict.Conflict,
    },
  ])("checks $case", async ({ case: scenario, expected }) => {
    const capture = new Transcript("git-effects", 20, "/synthetic/repository");
    capture.user("Record the changed display code.");
    if (scenario !== "with no prior ref") {
      const head =
        scenario === "short hash also describes the prior ref"
          ? `${"b".repeat(10)}${"a".repeat(30)}`
          : oldHead;
      capture.call("Bash", { command: "git rev-parse --verify HEAD" }, head);
    }
    const before = capture.time;
    let command = "git commit -m 'Update the display'";
    if (scenario === "dry run prints a receipt") {
      command += " --dry-run";
    }
    if (scenario === "shell prints a receipt") {
      command = "printf '[display bbbbbbbbbb] Update the display'";
    }
    const acknowledgement = recordedAck(scenario);
    const commit = capture.begin("Bash", { command });
    const racing =
      scenario === "with concurrent readback"
        ? capture.begin("Bash", { command: "git rev-parse HEAD" })
        : undefined;
    capture.result(
      commit,
      acknowledgement,
      recordedMetadata(scenario, acknowledgement)
    );
    if (scenario === "with an intervening command") {
      capture.call("Bash", { command: "git reset --hard" }, "HEAD changed.");
    }
    if (racing) {
      capture.result(racing, newHead);
    } else {
      capture.call(
        "Bash",
        {
          command:
            scenario === "with a different workspace"
              ? "git -C /synthetic/other rev-parse HEAD"
              : "git rev-parse HEAD",
        },
        scenario === "with an unchanged ref" ? oldHead : newHead
      );
    }
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude,
      [Detector.GitCommitHead]
    );
    const request = `msg_git-effects:line:${before}`;
    expect(
      graph.nodes.find((node) => node.requestId === request)?.effectVerdict
    ).toBe(expected);
    const row = attribute(graph).rows.find(
      ({ request: payer }) => payer.id === request
    );
    expect(row?.allocations[0]?.units).toEqual({ output: 20 });
    if (expected === EffectVerdict.Verified) {
      expect(
        graph.nodes.find((node) => node.requestId === request)?.commitEvidence
      ).toEqual({ kind: ArtifactKind.Commit, id: newHead });
      expect(row?.allocations[0]?.recipient).not.toEqual(displayBranch);
      expect(row?.allocations[0]?.reason).not.toBe(Reason.ConfirmedEffect);
    }
  });
});

const oldHead = "a".repeat(40);
const newHead = "b".repeat(40);
const displayBranch = { kind: ArtifactKind.Branch, id: "display" };

function recordedAck(scenario: string): string {
  const first = "[display bbbbbbbbbb] Update the display\n1 file changed";
  return scenario === "with two incompatible summaries"
    ? `${first}\n[another cccccccccc] Update the showcase`
    : first;
}

function recordedMetadata(scenario: string, acknowledgement: string) {
  if (scenario === "stdout plus ref advance") {
    return;
  }
  return {
    stdout: acknowledgement,
    gitOperation: {
      commit: {
        branch: "display",
        sha:
          scenario === "with a contradictory saved head"
            ? "cccccccccc"
            : "bbbbbbbbbb",
      },
    },
  };
}
