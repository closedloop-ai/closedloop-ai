import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import { describe, expect, it } from "vitest";
import { parseCursorTranscript } from "../cursor/parse-cursor";
import { parseClaudeTranscript } from "./parse-claude";

const TS = "2026-09-23T12:00:00.000Z";
const HUGE_RESULT = "x".repeat(20_000);

function lines(...records: unknown[]): string[] {
  return records.map((record) => JSON.stringify(record));
}

async function parse(records: unknown[]) {
  return await parseClaudeTranscript(lines(...records), {
    sessionId: "footprint-session",
  });
}

const TOOL_CALL = {
  type: "assistant",
  timestamp: TS,
  cwd: "/workspace/project",
  message: {
    role: "assistant",
    content: [
      {
        type: "tool_use",
        id: "toolu_big",
        name: "Read",
        input: { file_path: "/workspace/project/big.txt" },
      },
    ],
  },
};

const TOOL_RESULT = {
  type: "user",
  timestamp: TS,
  cwd: "/workspace/project",
  message: {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: "toolu_big",
        content: HUGE_RESULT,
      },
    ],
  },
};

describe("ISS-10736 parse-time footprint capture", () => {
  it("counts a tool result over the WHOLE payload, not the stored prefix", async () => {
    const session = await parse([TOOL_CALL, TOOL_RESULT]);
    const toolUse = session?.toolUses.find((use) => use.id === "toolu_big");

    expect(toolUse?.outputFootprintTokens).toBe(
      estimateAgentComponentFootprintTokens(HUGE_RESULT)
    );
    const stored = String(toolUse?.output ?? "");
    expect(stored.length).toBeLessThan(HUGE_RESULT.length);
    expect(estimateAgentComponentFootprintTokens(stored)).toBeLessThan(
      toolUse?.outputFootprintTokens ?? 0
    );
  });

  it("leaves the count absent when a call's result never arrived", async () => {
    const session = await parse([TOOL_CALL]);
    const toolUse = session?.toolUses.find((use) => use.id === "toolu_big");

    expect(toolUse).toBeDefined();
    expect(toolUse?.outputFootprintTokens).toBeUndefined();
  });

  it("counts a hook firing's stdout", async () => {
    const stdout = "hook said this\n".repeat(50);
    const session = await parse([
      {
        type: "user",
        timestamp: TS,
        cwd: "/workspace/project",
        message: { role: "user", content: "go" },
      },
      {
        type: "attachment",
        timestamp: TS,
        cwd: "/workspace/project",
        attachment: {
          type: "hook_success",
          hookName: "SessionStart:startup",
          hookEvent: "SessionStart",
          command: "node hook.js",
          stdout,
          exitCode: 0,
        },
      },
    ]);
    const hook = session?.hooks.find(
      (entry) => entry.name === "SessionStart:startup"
    );

    expect(hook?.stdoutFootprintTokens).toBe(
      estimateAgentComponentFootprintTokens(stdout)
    );
  });

  it("leaves the hook count absent when the firing printed nothing", async () => {
    const session = await parse([
      {
        type: "user",
        timestamp: TS,
        cwd: "/workspace/project",
        message: { role: "user", content: "go" },
      },
      {
        type: "attachment",
        timestamp: TS,
        cwd: "/workspace/project",
        attachment: {
          type: "hook_success",
          hookName: "SessionStart:quiet",
          hookEvent: "SessionStart",
          command: "node quiet.js",
          exitCode: 0,
        },
      },
    ]);
    const hook = session?.hooks.find(
      (entry) => entry.name === "SessionStart:quiet"
    );

    expect(hook).toBeDefined();
    expect(hook?.stdoutFootprintTokens).toBeUndefined();
  });
});

describe("ISS-10736 parse-time footprint capture, Cursor lane", () => {
  it("counts a cursor tool result over the WHOLE payload", async () => {
    const session = await parseCursorTranscript(
      [
        JSON.stringify({
          type: "tool_call",
          timestamp: TS,
          payload: { name: "Read" },
        }),
        JSON.stringify({
          type: "tool_result",
          timestamp: TS,
          payload: { output: HUGE_RESULT },
        }),
      ],
      { sessionId: "cursor-footprint-session" }
    );
    const toolUse = session?.toolUses[0];

    expect(toolUse?.outputFootprintTokens).toBe(
      estimateAgentComponentFootprintTokens(HUGE_RESULT)
    );
    const stored = String(toolUse?.output ?? "");
    expect(stored.length).toBeLessThan(HUGE_RESULT.length);
    expect(estimateAgentComponentFootprintTokens(stored)).toBeLessThan(
      toolUse?.outputFootprintTokens ?? 0
    );
  });

  it("leaves the cursor count absent when no result arrived", async () => {
    const session = await parseCursorTranscript(
      [
        JSON.stringify({
          type: "tool_call",
          timestamp: TS,
          payload: { name: "Read" },
        }),
      ],
      { sessionId: "cursor-no-result-session" }
    );

    expect(session?.toolUses[0]).toBeDefined();
    expect(session?.toolUses[0]?.outputFootprintTokens).toBeUndefined();
  });
});
