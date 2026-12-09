import { describe, expect, it, vi } from "vitest";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.MProvenPush;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("result-proven push receipts", () => {
  it("settles a push behind a slot script once its poll shows the code-host ref update", async () => {
    expect(
      await published([
        wrapper("push", echoed(`SLOTS=2 /opt/slot.sh label ${pushCommand}`)),
        result("push", completed("gates running", "SESSION_ID=819")),
        wrapper("poll", rawPoll),
        result("poll", completed(printedPush(branch))),
      ])
    ).toEqual([artifact]);
  });

  it("settles a push run inside an interpreter heredoc from its porcelain result", async () => {
    expect(
      await published([
        wrapper("push", enveloped(heredocPush)),
        result("push", completed(envelope(0, porcelain(branch)))),
      ])
    ).toEqual([artifact]);
  });

  it("records nothing when the interpreter push exits non-zero", async () => {
    expect(
      await published([
        wrapper("push", enveloped(heredocPush)),
        result("push", completed(envelope(1, porcelain(branch)))),
      ])
    ).toEqual([]);
  });

  it("records nothing for a push to another machine's checkout", async () => {
    const remote = "ssh://192.0.2.7/synthetic/display";
    expect(
      await published([
        wrapper(
          "push",
          raw(
            `/opt/slot.sh label git push ${remote} HEAD:refs/heads/proof/abc-1`
          )
        ),
        result(
          "push",
          completed(`To ${remote}\n * [new branch]      HEAD -> proof/abc-1`)
        ),
      ])
    ).toEqual([]);
  });

  it("records nothing for a wrapped dry run", async () => {
    expect(
      await published([
        wrapper(
          "push",
          raw(`/opt/slot.sh label git push --dry-run origin ${branch}`)
        ),
        result("push", completed(printedPush(branch))),
      ])
    ).toEqual([]);
  });

  it("records nothing when the result updates two branches", async () => {
    expect(
      await published([
        wrapper(
          "push",
          raw(`/opt/slot.sh label git push origin ${branch} feature/other`)
        ),
        result(
          "push",
          completed(
            `${printedPush(branch)}\n ccccccc..ddddddd feature/other -> feature/other`
          )
        ),
      ])
    ).toEqual([]);
  });

  it("records nothing when the command never runs git push, whatever the result prints", async () => {
    expect(
      await published([
        wrapper("push", raw("cat /tmp/push.log")),
        result("push", completed(printedPush(branch))),
      ])
    ).toEqual([]);
  });
});

const cwd = "/synthetic/display";
const repo = "example/display";
const branch = "feature/caption";
const artifact = { kind: ArtifactKind.Branch, id: branch, repo };
const pushCommand = `git push origin ${branch}`;
const heredocPush = `python3 - <<'PY'\nimport subprocess\nr=subprocess.run(['git','push','--porcelain','origin','refs/heads/${branch}:refs/heads/${branch}'],text=True,capture_output=True)\nprint(r.stdout)\nPY`;
const sessionField = "r.session_id";
const rawPoll =
  'const r = await tools.write_stdin({session_id: 819, chars: ""}); text(r.output);';

function raw(command: string): string {
  return `const r = await tools.exec_command({cmd: ${JSON.stringify(command)}, workdir: ${JSON.stringify(cwd)}}); text(r.output);`;
}

function echoed(command: string): string {
  return `${raw(command)}if (${sessionField}) text(\`SESSION_ID=\${${sessionField}}\`);`;
}

function enveloped(command: string): string {
  return `const r = await tools.exec_command({cmd: ${JSON.stringify(command)}, workdir: ${JSON.stringify(cwd)}}); text(JSON.stringify(r));`;
}

function envelope(exitCode: number, output: string): string {
  return JSON.stringify({ chunk_id: "c1", exit_code: exitCode, output });
}

function printedPush(target: string): string {
  return `To github.com:${repo}.git\n aaaaaaa..bbbbbbb ${target} -> ${target}`;
}

function porcelain(target: string): string {
  return `To github.com:${repo}.git\n*\trefs/heads/${target}:refs/heads/${target}\t[new branch]\nDone\n`;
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

function result(id: string, output: unknown) {
  return response("custom_tool_call_output", { call_id: id, output });
}

function completed(...texts: string[]) {
  return ["Script completed\nWall time 0.2 seconds\nOutput:", ...texts].map(
    (text) => ({ type: "input_text", text })
  );
}

async function published(body: string[]) {
  const lines = [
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
    readLines(lines, { harness: Harness.Codex, segmentTape }),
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
