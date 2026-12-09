import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attribute } from "./attribution.ts";
import { runCorpus } from "./corpus.ts";
import { buildFlow } from "./local-graph.ts";
import { DiagnosticReason, Harness } from "./model.ts";
import { type ReaderOptions, readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("fork ownership at the raw observation boundary", () => {
  it("drops a proved Claude replay before it can steer an owned request", async () => {
    const raw = [
      {
        type: "user",
        uuid: "copied",
        sessionId: "fork",
        message: { content: "Work on ISS-901." },
      },
      {
        type: "assistant",
        uuid: "fresh",
        sessionId: "fork",
        message: {
          id: "fresh-answer",
          stop_reason: "end_turn",
          usage: { output_tokens: 11 },
          content: [{ type: "text", text: "Done." }],
        },
      },
    ];
    const options = {
      harness: Harness.Claude,
      claudeReplay: { entries: new Set(["copied"]), parentId: "root" },
    };
    const fork = await replay(raw, options);
    const owned = await replay(raw.slice(1), options);
    expect(fork.rows[0]?.allocations).toEqual(owned.rows[0]?.allocations);
    expect(fork.totals).toEqual({ output: 11 });
    expect(fork.graph.nodes.every(({ scope }) => scope?.id !== "ISS-901")).toBe(
      true
    );
  });

  it("uses explicit Codex ownership without ordinals and diagnoses an absent boundary", async () => {
    const raw = [
      {
        type: "session_meta",
        payload: { id: "fork", forked_from_id: "parent" },
      },
      {
        type: "token_usage_record",
        payload: {
          thread_id: "parent",
          response_id: "inherited",
          usage: { output_tokens: 7 },
        },
      },
      {
        type: "token_usage_record",
        payload: {
          thread_id: "fork",
          response_id: "owned",
          usage: { output_tokens: 11 },
        },
      },
    ];
    const projected = await replay(raw, { harness: Harness.Codex });
    expect(projected.rows.map(({ request }) => request.id)).toEqual(["owned"]);
    expect(projected.totals).toEqual({ output: 11 });
    const ambiguous = await replay(
      [
        raw[0],
        {
          type: "token_usage_record",
          payload: { response_id: "unmarked", usage: { output_tokens: 11 } },
        },
      ],
      { harness: Harness.Codex }
    );
    expect(
      ambiguous.graph.ledger.diagnostics[
        DiagnosticReason.AmbiguousForkOwnership
      ]
    ).toBe(1);
  });
  it("keeps a distinct tail while counting a shifted anonymous counter copy once", async () => {
    const directory = await mkdtemp(join(tmpdir(), "shifted-counter-copy-"));
    try {
      const header = { type: "session_meta", payload: { id: "same-session" } };
      const prefix = counter("2026-01-01T00:00:01Z", 7);
      const tail = counter("2026-01-01T00:00:02Z", 18);
      const probes = [
        ["original.jsonl", [header, prefix]],
        [
          "copy.jsonl",
          [
            header,
            { type: "turn_context", payload: { model: "fixture" } },
            prefix,
            tail,
          ],
        ],
      ] as const;
      for (const [name, records] of probes) {
        await writeFile(
          join(directory, name),
          records.map((row) => JSON.stringify(row)).join("\n")
        );
      }
      const rows = await Array.fromAsync(runCorpus([directory]));
      expect(
        rows
          .map(({ units }) => units.output)
          .sort((a, b) => (a ?? 0) - (b ?? 0))
      ).toEqual([7, 11]);
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});

async function replay(
  raw: readonly unknown[],
  options: ReaderOptions & { harness: Harness }
) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(
      raw.map((row) => JSON.stringify(row)),
      { ...options, segmentTape }
    ),
    options.harness
  );
  graph.segments = segmentTape.finish();
  return { ...attribute(graph), graph };
}

function counter(timestamp: string, output: number) {
  return {
    type: "event_msg",
    timestamp,
    payload: {
      type: "token_count",
      info: { total_token_usage: { output_tokens: output } },
    },
  };
}
