import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";

it("spreads setup across completed native sidecar writes owned by the paying root", async () => {
  const folder = await mkdtemp(join(tmpdir(), "attribution-setup-sidecar-"));
  try {
    const root = "paying-root";
    await writeFile(
      join(folder, "root.jsonl"),
      jsonl([
        { type: "session_meta", payload: { id: root } },
        {
          type: "token_usage_record",
          payload: { response_id: "resp_root", usage: { input_tokens: 6 } },
        },
      ])
    );
    for (const [thread, rootId, slug] of [
      ["owned-one", root, "PLN-61"],
      ["owned-two", root, "PLN-62"],
      ["unrelated", "other-root", "PLN-99"],
    ] as const) {
      await writeFile(
        join(folder, `${thread}.jsonl`),
        jsonl(nativeWrite(thread, rootId, slug))
      );
    }
    const rows = await Array.fromAsync(runCorpus([folder], { session: root }));
    const setup = rows.find(({ request_id }) => request_id === "resp_root");
    expect(setup?.allocations).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Document, id: "PLN-61" },
        usageBreakdown: { setup: { input: 3 } },
      },
      {
        recipient: { kind: ArtifactKind.Document, id: "PLN-62" },
        usageBreakdown: { setup: { input: 3 } },
      },
    ]);
    expect(rows.map(({ session_id }) => session_id).sort()).toEqual([
      "owned-one",
      "owned-two",
      root,
    ]);
  } finally {
    await rm(folder, { recursive: true });
  }
});

function nativeWrite(thread: string, root: string, slug: string) {
  return [
    {
      type: "session_meta",
      payload: {
        id: thread,
        session_id: root,
        source: { subagent: { thread_spawn: { parent_thread_id: root } } },
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "mcp__closedloop__create-document",
        call_id: "save",
        response_id: `resp_${thread}`,
        arguments: '{"content":"Cedar label"}',
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "save",
        output: JSON.stringify({
          slug,
          id: `a0000000-0000-4000-8000-0000000000${slug.slice(-2)}`,
          operationReceipt: {
            operationId: `clop_${thread}`,
            outcome: "committed",
          },
        }),
      },
    },
    {
      type: "token_usage_record",
      payload: { response_id: `resp_${thread}`, usage: { output_tokens: 7 } },
    },
  ];
}

function jsonl(rows: readonly unknown[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}
