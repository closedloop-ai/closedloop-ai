import { describe, expect, it } from "vitest";
import { EffectVerdict } from "./effects.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

describe("native saved write results", () => {
  it.each([
    {
      mode: "empty rendered result",
      visible: "",
      verdict: EffectVerdict.Verified,
    },
    {
      mode: "empty rendered object",
      visible: "{}",
      verdict: EffectVerdict.Verified,
    },
    {
      mode: "malformed rendered body",
      visible: "{malformed",
      verdict: EffectVerdict.Verified,
    },
    {
      mode: "provider error with a committed copy",
      visible: "",
      failed: true,
      verdict: EffectVerdict.Conflict,
    },
    {
      mode: "different returned slug",
      visible: JSON.stringify({ ...savedResult(), slug: "PRD-80" }),
      verdict: EffectVerdict.Conflict,
    },
    {
      mode: "different returned operation",
      visible: JSON.stringify(savedResult("clop_other")),
      verdict: EffectVerdict.Conflict,
    },
    {
      mode: "different saved body",
      visible: JSON.stringify({
        ...savedResult(),
        versionContent: "Different material",
      }),
      verdict: EffectVerdict.Conflict,
    },
    {
      mode: "repeated target hidden by JSON decoding",
      visible: `{${String.raw`"sl\u0075g":"PRD-80"`},${JSON.stringify(savedResult()).slice(1)}`,
      verdict: EffectVerdict.Conflict,
    },
    {
      mode: "punctuation in an unrelated escaped value",
      visible: JSON.stringify({
        ...savedResult(),
        notices: ['note {"slug": "example"}'],
      }),
      verdict: EffectVerdict.Verified,
    },
  ])("classifies $mode", async ({ visible, failed, verdict }) => {
    const saved = savedResult();
    const captures = [
      {
        type: "assistant",
        sessionId: "synthetic",
        uuid: "owner",
        message: {
          id: "msg_synthetic",
          usage: { output_tokens: 17 },
          content: [
            {
              type: "tool_use",
              id: "write",
              name: "mcp__closedloop__create-document",
              input: { content: "Saved text" },
            },
          ],
        },
      },
      {
        type: "user",
        sessionId: "synthetic",
        parentUuid: "owner",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "write",
              is_error: failed,
              content: visible,
            },
          ],
        },
        toolUseResult: JSON.stringify(saved),
      },
    ];
    const graph = await buildFlow(
      readLines(captures.map((row) => JSON.stringify(row))),
      Harness.Claude
    );
    expect(graph.nodes[0]?.effectVerdict).toBe(verdict);
    expect(graph.nodes[0]?.effect?.id).toBe(
      verdict === EffectVerdict.Verified ? saved.slug : undefined
    );
  });
});

function savedResult(operationId = "clop_experiment") {
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000070",
    slug: "PRD-70",
    versionContent: "Saved text",
    operationReceipt: { operationId, outcome: "committed" },
  };
}
