import { describe, expect, it, vi } from "vitest";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M7ExitEcho;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const cwd = "/synthetic/display";
const repo = "example/display";
const branch = "feature/caption";
const pushCommand = `git push -u origin ${branch}`;
const remoteLine = `To github.com:${repo}.git`;
const refUpdate = ` * [new branch]        ${branch} -> ${branch}`;
const pushOutput = `${remoteLine}\n${refUpdate}\n`;
const call = `const r = await tools.exec_command({cmd: ${JSON.stringify(pushCommand)}, workdir: ${JSON.stringify(cwd)}});`;
const exitOnly = `${call}\ntext(r.output); text(\`exit=\${r.exit_code}\`);`;
const guardedSession = `${call}\ntext(r.output); if (r.session_id) text(\`session=\${r.session_id}\`); text(\`exit=\${r.exit_code}\`);`;

describe("one-shot exec wrapper that prints only its exit code", () => {
  it.each([
    ["exit-only echo", exitOnly],
    ["guarded session echo", guardedSession],
  ])("reads a pushed branch from the %s form", async (_case, source) => {
    expect(await publications(source, pushOutput, "exit=0")).toEqual([
      expect.objectContaining({
        kind: SegmentKind.BranchPublication,
        targets: [branch],
        branchRepository: repo,
        verified: true,
      }),
    ]);
  });

  it("records nothing when the exit code is not zero", async () => {
    expect(await publications(exitOnly, pushOutput, "exit=1")).toEqual([]);
  });

  it("records nothing when the output carries no code-host remote line", async () => {
    expect(await publications(exitOnly, `${refUpdate}\n`, "exit=0")).toEqual(
      []
    );
  });

  it("records nothing while the shell is still running", async () => {
    expect(
      await publications(
        guardedSession,
        pushOutput,
        "session=7",
        "exit=undefined"
      )
    ).toEqual([]);
  });

  it("pays one branch write when the atomic child also reports the push", async () => {
    const child = row("event_msg", {
      type: "item_completed",
      item: {
        type: "CommandExecution",
        id: "native-child",
        parent_call_id: "push",
        command: pushCommand,
        cwd,
        exit_code: 0,
        aggregated_output: pushOutput,
      },
    });
    const raw = capture(exitOnly, [pushOutput, "exit=0"], [child]);
    const segmentTape = new SegmentTape();
    const graph = await buildFlow(
      readLines(raw, { harness: Harness.Codex, segmentTape }),
      Harness.Codex
    );
    graph.segments = segmentTape.finish();
    const writes = new TaskWrites(graph);
    const owner = graph.nodes.find(({ stepId }) => stepId === "push");
    if (!owner) {
      throw new Error("missing push writer");
    }
    const receipts = writes.forTask(writes.ownership.at(owner.line), 7);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.artifact).toEqual({
      kind: ArtifactKind.Branch,
      id: branch,
      repo,
    });
  });
});

async function publications(source: string, ...pieces: string[]) {
  const segmentTape = new SegmentTape();
  await buildFlow(
    readLines(capture(source, pieces), { harness: Harness.Codex, segmentTape }),
    Harness.Codex
  );
  return segmentTape
    .finish()
    .filter(({ kind }) => kind === SegmentKind.BranchPublication);
}

function capture(source: string, pieces: string[], between: string[] = []) {
  return [
    row("session_meta", {
      id: "writer",
      cwd,
      git: { repository_url: `https://github.com/${repo}.git` },
    }),
    row("event_msg", { type: "user_message", message: "Publish the branch." }),
    response("custom_tool_call", {
      call_id: "push",
      name: "exec",
      input: source,
    }),
    ...between,
    response("custom_tool_call_output", {
      call_id: "push",
      output: [
        "Script completed\nWall time 0.2 seconds\nOutput:\n",
        ...pieces,
      ].map((text) => ({ type: "input_text", text })),
    }),
  ];
}

function row(type: string, payload: Record<string, unknown>) {
  return JSON.stringify({ type, payload });
}

function response(type: string, payload: Record<string, unknown>) {
  return row("response_item", { ...payload, type });
}
