import { describe, expect, it } from "vitest";
import { NodeKind } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { ContextOrigin, DiagnosticReason, Harness } from "./model.ts";
import { readLines } from "./reader.ts";

describe("native capability and routing evidence", () => {
  it("uses watermarks, distinguishes prompt provenance and records unreadable or unfamiliar evidence", async () => {
    const item = (payload: unknown) => ({ type: "response_item", payload });
    const prompt = (id: string, source?: string) =>
      item({
        id,
        type: "message",
        role: "user",
        source,
        content: [{ text: "Check observed evidence." }],
      });
    const answer = (id: string, watermark: number) =>
      item({
        id,
        type: "message",
        role: "assistant",
        phase: "final_answer",
        metadata: { sampled_through_sequence: watermark },
        content: [{ text: "Result." }],
      });
    const usage = (id: string, watermark: number, output: number) => ({
      type: "token_usage_record",
      payload: {
        response_id: id,
        sampled_through_sequence: watermark,
        usage: { output_tokens: output, reasoning_output_tokens: 0 },
      },
    });
    const raw = [
      { type: "event_msg", payload: { type: "future_event" } },
      item({ type: "future_item" }),
      item({ type: "reasoning", encrypted_content: "synthetic-ciphertext" }),
      item({ type: 12 }),
      prompt("known", "human"),
      prompt("inferred"),
      answer("for-second", 22),
      answer("for-first", 11),
      usage("r1", 11, 5),
      usage("r2", 22, 0),
    ];
    const graph = await buildFlow(
      readLines(
        raw.map((record) => JSON.stringify(record)),
        { harness: Harness.Codex }
      ),
      Harness.Codex
    );
    expect(
      graph.nodes
        .filter(({ kind }) => kind !== NodeKind.Prompt)
        .map(({ stepId, requestId }) => [stepId, requestId])
    ).toEqual([
      ["for-second", "r2"],
      ["for-first", "r1"],
    ]);
    expect(graph.ledger).toMatchObject({
      diagnostics: {
        [DiagnosticReason.UnknownNestedRecord]: 2,
        [DiagnosticReason.EncryptedReasoning]: 1,
        [DiagnosticReason.MalformedRecord]: 1,
      },
      contextOrigins: {
        [ContextOrigin.ExplicitHuman]: 1,
        [ContextOrigin.InferredHuman]: 1,
      },
      requests: [
        { reasoningOutputTokens: 0 },
        { reasoningOutputTokens: 0, units: { output: 0 } },
      ],
    });
  });
});
