import { describe, expect, it, vi } from "vitest";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.ReceiptsDelayedMerge;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("delayed raw push receipts", () => {
  it("settles a push whose raw output arrives through a cell wait", async () => {
    expect(
      await published([
        wrapper("push", rawPush(pushCommand)),
        result("push", running("60")),
        wait("w1", "60"),
        result("w1", completed(printedPush(branch)), true),
      ])
    ).toEqual([artifact]);
  });

  it("settles a push whose echoed session is polled by a wrapped write_stdin", async () => {
    expect(
      await published([
        wrapper("push", `${rawPush(pushCommand)}${sessionEcho}`),
        result("push", completed("", "SESSION_ID=819")),
        wrapper("poll", rawPoll),
        result("poll", completed(printedPush(branch))),
      ])
    ).toEqual([artifact]);
  });

  it("settles a push whose session is echoed as an object and then polled", async () => {
    const objectEcho = `if (${sessionField}) text({session_id: ${sessionField}});`;
    expect(
      await published([
        wrapper("push", `${rawPush(pushCommand)}${objectEcho}`),
        result("push", completed("", JSON.stringify({ session_id: 819 }))),
        wrapper("poll", rawPoll),
        result("poll", completed(printedPush(branch))),
      ])
    ).toEqual([artifact]);
  });

  it("records nothing when a live cell ID is reused", async () => {
    expect(
      await published([
        wrapper("push", rawPush(pushCommand)),
        result("push", running("61")),
        wrapper("other", rawPush("sleep 5")),
        result("other", running("61")),
        wait("w1", "61"),
        result("w1", completed(printedPush(branch)), true),
      ])
    ).toEqual([]);
  });

  it("records nothing when the transition names another branch", async () => {
    expect(
      await published([
        wrapper("push", rawPush(pushCommand)),
        result("push", running("62")),
        wait("w1", "62"),
        result("w1", completed(printedPush("feature/other")), true),
      ])
    ).toEqual([]);
  });

  it("settles a compound command with a chmod before and a PR create after", async () => {
    const command = `chmod 600 /tmp/body.md\n${pushCommand}\ngh pr create --title Caption --body-file /tmp/body.md`;
    expect(
      await published([
        wrapper("push", rawPush(command)),
        result("push", running("63")),
        wait("w1", "63"),
        result("w1", completed(printedPush(branch)), true),
      ])
    ).toEqual([artifact]);
  });
});

const cwd = "/synthetic/display";
const repo = "example/display";
const branch = "feature/caption";
const artifact = { kind: ArtifactKind.Branch, id: branch, repo };
const pushCommand = `git push origin HEAD:refs/heads/${branch}`;
const sessionField = "r.session_id";
const sessionEcho = `if (${sessionField}) text(\`SESSION_ID=\${${sessionField}}\`);`;
const rawPoll =
  'const r = await tools.write_stdin({session_id: 819, chars: ""}); text(r.output);';

function rawPush(command: string): string {
  return `const r = await tools.exec_command({cmd: ${JSON.stringify(command)}, workdir: ${JSON.stringify(cwd)}}); text(r.output);`;
}

function printedPush(target: string): string {
  return `To github.com:${repo}.git\n aaaaaaa..bbbbbbb HEAD -> ${target}`;
}

function row(type: string, payload: Record<string, unknown>) {
  return JSON.stringify({ type, payload });
}

function response(type: string, payload: Record<string, unknown>) {
  return row("response_item", { ...payload, type });
}

function wrapper(id: string, input: string) {
  return response("custom_tool_call", { call_id: id, name: "exec", input });
}

function result(id: string, output: unknown, isWait = false) {
  return response(isWait ? "function_call_output" : "custom_tool_call_output", {
    call_id: id,
    output,
  });
}

function wait(id: string, cell: string) {
  return response("function_call", {
    call_id: id,
    name: "wait",
    arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 10_000 }),
  });
}

function running(cell: string) {
  return `Script running with cell ID ${cell}\nWall time 11.0 seconds\nOutput:\n`;
}

function completed(...texts: string[]) {
  return ["Script completed\nWall time 0.2 seconds\nOutput:", ...texts].map(
    (text) => ({ type: "input_text", text })
  );
}

async function published(body: string[]) {
  const raw = [
    row("session_meta", {
      id: "writer",
      cwd,
      git: { repository_url: `https://github.com/${repo}.git` },
    }),
    row("event_msg", { type: "user_message", message: "Publish the branch." }),
    ...body,
  ];
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(raw, { harness: Harness.Codex, segmentTape }),
    Harness.Codex
  );
  graph.segments = segmentTape.finish();
  return (graph.segments ?? [])
    .filter(({ kind }) => kind === SegmentKind.BranchPublication)
    .map(({ targets: [id], branchRepository }) => ({
      kind: ArtifactKind.Branch,
      id,
      repo: branchRepository,
    }));
}
