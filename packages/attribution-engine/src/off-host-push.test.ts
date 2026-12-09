import { describe, expect, it, vi } from "vitest";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M6CodeHostPush;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("off-host push", () => {
  it("pays the branch for a push whose result names the code host", async () => {
    const rows = await pushRows(
      "origin",
      "To https://github.com/example/display.git"
    );
    expect(rows).toContainEqual({
      kind: ArtifactKind.Branch,
      id: branch,
      repo: "example/display",
    });
  });

  it("records no branch write for a push whose result names only another remote", async () => {
    const rows = await pushRows("backup", "To /srv/mirror/display.git");
    expect(rows.some(({ kind }) => kind === ArtifactKind.Branch)).toBe(false);
  });
});

const branch = "feature/caption";
const cwd = "/synthetic/caption-work";

async function pushRows(remote: string, destination: string) {
  const lines = [
    { type: "session_meta", payload: { id: "off-host", cwd } },
    message("Publish the caption branch."),
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec_command",
        call_id: "push",
        arguments: JSON.stringify({
          cmd: `git push ${remote} ${branch}`,
          workdir: cwd,
        }),
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "push",
        output: `${destination}\n   aaaaaaaaaa..bbbbbbbbbb  ${branch} -> ${branch}`,
      },
    },
    usage(10),
  ].map((row, index) =>
    JSON.stringify({
      ...row,
      timestamp: `2026-01-01T00:00:${String(index).padStart(2, "0")}Z`,
    })
  );
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { harness: Harness.Codex, segmentTape }),
    Harness.Codex
  );
  graph.segments = segmentTape.finish();
  return attribute(graph).rows.flatMap(({ allocations }) =>
    allocations.map(({ recipient }) => recipient)
  );
}

function message(text: string) {
  return {
    type: "response_item",
    payload: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text }],
    },
  };
}

function usage(total: number) {
  return {
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: { input_tokens: total, output_tokens: total },
      },
    },
  };
}
