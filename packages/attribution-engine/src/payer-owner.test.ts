import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";

it("counts an explicit Codex root's native child write once", async () => {
  const folder = await mkdtemp(join(tmpdir(), "attribution-native-owner-"));
  try {
    const root = "native-root";
    const child = join(folder, "child.jsonl");
    const meta = {
      id: "native-child",
      session_id: root,
      source: { subagent: { thread_spawn: { parent_thread_id: root } } },
    };
    const body = [
      {
        type: "response_item",
        payload: {
          type: "function_call",
          name: "mcp__closedloop__create-document",
          call_id: "save",
          response_id: "resp_child",
          arguments: '{"content":"Cedar label"}',
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "save",
          output:
            '{"slug":"PLN-62","id":"a0000000-0000-4000-8000-000000000062","operationReceipt":{"operationId":"clop_child","outcome":"committed"}}',
        },
      },
      {
        type: "token_usage_record",
        payload: { response_id: "resp_child", usage: { output_tokens: 7 } },
      },
    ];
    await writeFile(
      child,
      jsonl([{ type: "session_meta", payload: meta }, ...body])
    );
    const rows = await Array.fromAsync(runCorpus([folder], { session: root }));
    expect(rows).toMatchObject([
      {
        session_id: "native-child",
        root_session_id: root,
        units: { output: 7 },
        allocations: [
          {
            recipient: { kind: ArtifactKind.Document, id: "PLN-62" },
            units: { output: 7 },
          },
        ],
      },
    ]);
    await writeFile(
      child,
      jsonl([
        { type: "session_meta", payload: { id: meta.id, source: meta.source } },
        ...body,
      ])
    );
    expect(
      await Array.fromAsync(runCorpus([folder], { session: root }))
    ).toEqual([]);
  } finally {
    await rm(folder, { recursive: true });
  }
});

function jsonl(rows: readonly unknown[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}
