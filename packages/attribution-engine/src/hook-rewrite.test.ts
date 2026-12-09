import { describe, expect, it, vi } from "vitest";
import { buildFlow } from "./local-graph.ts";
import { Harness, RecordKind, type TranscriptRecord } from "./model.ts";
import { readLines } from "./reader.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M7HookRewrite;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const cwd = "/synthetic/caption-work";
const branch = "feature/caption";
const pushCommand = `git push -u origin ${branch}`;
const wrapped = `rtk ${pushCommand}`;

describe("hook-rewritten shell command", () => {
  it("reads the wrapper's push summary when the hook record rewrote the call", async () => {
    expect(
      await publications(capture(hook(wrapped), result(`ok ${branch}`)))
    ).toEqual([branch]);
  });

  it("records nothing for the wrapper's no-op summary", async () => {
    expect(
      await publications(capture(hook(wrapped), result("ok (up-to-date)")))
    ).toEqual([]);
  });

  it("records nothing for a bare ok", async () => {
    expect(await publications(capture(hook(wrapped), result("ok")))).toEqual(
      []
    );
  });

  it("leaves a call with no hook record unchanged, lines included", async () => {
    const lines = capture("", result(`ok ${branch}`));
    expect(await publications(lines)).toEqual([]);
    const records = await collect(lines);
    expect(
      records
        .filter(
          ({ kind }) => kind === RecordKind.Call || kind === RecordKind.Result
        )
        .map(({ kind, line }) => [kind, line])
    ).toEqual([
      [RecordKind.Call, 2],
      [RecordKind.Result, 4],
    ]);
  });

  it("ignores a hook record that arrives after the call's result", async () => {
    expect(
      await publications(capture(result(`ok ${branch}`), hook(wrapped)))
    ).toEqual([]);
  });

  it("ignores a hook record whose command is not the call's command plus the wrapper word", async () => {
    expect(
      await publications(
        capture(hook("rtk git push -u origin other"), result(`ok ${branch}`))
      )
    ).toEqual([]);
  });

  it("releases a call still held at the end of input", async () => {
    const records = await collect(capture());
    expect(records.some(({ kind }) => kind === RecordKind.Call)).toBe(true);
  });
});

async function publications(lines: string[]) {
  const graph = await buildFlow(
    readLines(lines, { harness: Harness.Claude }),
    Harness.Claude
  );
  return graph.nodes.flatMap(({ branchPublication }) =>
    branchPublication ? [branchPublication] : []
  );
}

async function collect(lines: string[]) {
  const records: TranscriptRecord[] = [];
  for await (const record of readLines(lines, { harness: Harness.Claude })) {
    records.push(record);
  }
  return records;
}

function capture(...after: string[]) {
  return [
    row("user", {
      uuid: "u1",
      message: { role: "user", content: "Publish the caption branch." },
    }),
    row("assistant", {
      uuid: "a1",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "toolu_push",
            name: "Bash",
            input: { command: pushCommand },
          },
        ],
      },
    }),
    ...after,
  ];
}

function hook(command: string) {
  return row("attachment", {
    uuid: "h1",
    attachment: {
      type: "hook_success",
      hookEvent: "PreToolUse",
      toolUseID: "toolu_push",
      stdout: JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          updatedInput: { command },
        },
      }),
    },
  });
}

function result(text: string) {
  return row("user", {
    uuid: "r1",
    message: {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_push", content: text },
      ],
    },
  });
}

function row(type: string, fields: Record<string, unknown>) {
  return JSON.stringify({
    type,
    sessionId: "hook-session",
    cwd,
    gitBranch: branch,
    timestamp: "2026-12-01T10:00:00.000Z",
    ...fields,
  });
}
