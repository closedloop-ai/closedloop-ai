import { ToolResultState } from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import type { NormalizedToolUse } from "../types";
import { createAccumulator } from "./codex-accumulator";
import { recordMcpToolCallItem } from "./codex-mcp-tool-call-item";

const ISO = "2026-10-20T12:00:00.000Z";
const STARTED_MS = Date.parse("2026-10-20T11:00:00.000Z");
const COMPLETED_MS = Date.parse("2026-10-20T11:00:05.000Z");

function record(
  item: Record<string, unknown>,
  event = {},
  iso: string | null = ISO
) {
  const acc = createAccumulator();
  recordMcpToolCallItem(acc, item, event, iso);
  return acc;
}

function onlyEvidence(
  item: Record<string, unknown>,
  event = {},
  iso: string | null = ISO
) {
  const acc = record(item, event, iso);
  const [evidence, ...others] = acc.mcpCallEvidence;
  if (!evidence || others.length > 0) {
    throw new Error("expected exactly one evidence record");
  }
  return evidence;
}

describe("recordMcpToolCallItem", () => {
  it("records a full call as evidence outside toolUses", () => {
    const acc = record(
      {
        id: "call_1",
        server: "closedloop",
        tool: "get-document",
        arguments: { documentId: "ISS-1" },
        result: { content: [{ type: "text", text: "body" }] },
      },
      { started_at_ms: STARTED_MS, completed_at_ms: COMPLETED_MS }
    );

    expect(acc.toolUses).toEqual([]);
    expect(acc.mcpCallEvidence).toEqual([
      expect.objectContaining({
        name: "closedloop__get-document",
        timestamp: "2026-10-20T11:00:00.000Z",
        resultTimestamp: "2026-10-20T11:00:05.000Z",
        input: { documentId: "ISS-1" },
        mcpServer: "closedloop",
        mcpMethod: "get-document",
        providerToolUseId: "call_1",
        isError: false,
        output: "body",
        resultState: ToolResultState.Present,
      }),
    ]);
  });

  it("names the call by whichever of server and tool it has", () => {
    expect(onlyEvidence({ tool: "search" }).name).toBe("search");
    expect(onlyEvidence({ server: "closedloop" }).name).toBe("mcp_tool");
    expect(onlyEvidence({}).name).toBe("mcp_tool");
  });

  it("carries no call id, null input and undefined server when the item has none", () => {
    const evidence = onlyEvidence({});
    expect(evidence).not.toHaveProperty("providerToolUseId");
    expect(evidence.input).toBeNull();
    expect(evidence.mcpServer).toBeUndefined();
    expect(evidence.mcpMethod).toBeUndefined();
  });

  it("falls back from the event times to the line time, then the first timestamp", () => {
    const fromLine = onlyEvidence({}, { started_at_ms: "soon" });
    expect(fromLine.timestamp).toBe(ISO);
    expect(fromLine.resultTimestamp).toBe(ISO);

    const acc = createAccumulator();
    acc.firstTimestamp = "2026-10-20T10:00:00.000Z";
    recordMcpToolCallItem(acc, {}, {}, null);
    expect(acc.mcpCallEvidence[0]?.timestamp).toBe("2026-10-20T10:00:00.000Z");
    expect(acc.mcpCallEvidence[0]?.resultTimestamp).toBeNull();
  });

  it("records a replayed call id once, but every call with no id", () => {
    const acc = createAccumulator();
    recordMcpToolCallItem(acc, { id: "dup", tool: "first" }, {}, ISO);
    recordMcpToolCallItem(acc, { id: "dup", tool: "second" }, {}, ISO);
    expect(acc.mcpCallEvidence.map((tu) => tu.name)).toEqual(["first"]);

    recordMcpToolCallItem(acc, { tool: "anon" }, {}, ISO);
    recordMcpToolCallItem(acc, { tool: "anon" }, {}, ISO);
    expect(acc.mcpCallEvidence).toHaveLength(3);
  });

  it.each([
    ["failed status", { status: "failed" }],
    ["result flagged isError", { result: { isError: true, content: [] } }],
    ["error field", { error: "boom" }],
  ])("reads %s as an error", (_label, item) => {
    const evidence = onlyEvidence(item);
    expect(evidence.isError).toBe(true);
    expect(evidence.resultState).toBe(ToolResultState.Error);
  });

  it("uses the error text when the result has no content array", () => {
    expect(
      onlyEvidence({ result: { content: "plain" }, error: "boom" }).output
    ).toBe("boom");
    expect(onlyEvidence({ error: "boom" }).output).toBe("boom");
  });

  it("does not read a completed status or a false isError as an error", () => {
    const evidence = onlyEvidence({
      status: "completed",
      result: { isError: false, content: [] },
    });
    expect(evidence.isError).toBe(false);
  });

  describe("a call the tool stream already holds", () => {
    function streamAcc(stream: Partial<NormalizedToolUse>) {
      const acc = createAccumulator();
      const tool: NormalizedToolUse = {
        name: "ns__tool",
        timestamp: ISO,
        input: {},
        ...stream,
      };
      acc.toolUses.push(tool);
      acc.toolCallIndex.set("call_1", 0);
      return { acc, tool };
    }

    it("gains the call id and result facts, and adds no evidence", () => {
      const { acc, tool } = streamAcc({});
      recordMcpToolCallItem(acc, { id: "call_1", error: "boom" }, {}, ISO);
      expect(tool.providerToolUseId).toBe("call_1");
      expect(tool.resultState).toBe(ToolResultState.Error);
      expect(acc.mcpCallEvidence).toEqual([]);
    });

    it("keeps result facts and a call id it already has", () => {
      const { acc, tool } = streamAcc({
        providerToolUseId: "earlier",
        resultState: ToolResultState.Present,
      });
      recordMcpToolCallItem(acc, { id: "call_1", error: "boom" }, {}, ISO);
      expect(tool.providerToolUseId).toBe("earlier");
      expect(tool.resultState).toBe(ToolResultState.Present);
    });
  });
});
