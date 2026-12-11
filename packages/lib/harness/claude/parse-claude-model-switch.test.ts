import { describe, expect, it } from "vitest";
import { parseClaudeTranscript } from "./parse-claude";
import { ASSISTANT_LINE } from "./parse-claude.test-fixtures";
import { extractModelSwitchLabel } from "./parse-claude-model-switch-label";

const ESC = String.fromCharCode(27);

function modelSwitchLine(label: string): string {
  return JSON.stringify({
    type: "user",
    timestamp: "2026-07-09T12:00:00.000Z",
    cwd: "workspace/myproject",
    message: {
      role: "user",
      content: `<local-command-stdout>Set model to ${label}</local-command-stdout>`,
    },
  });
}

describe("parseClaudeTranscript /model switch model label (FEA-4376)", () => {
  it("uses the /model echo label as session.model when there is no assistant record", async () => {
    const line = modelSwitchLine(`${ESC}[1mOpus 4.8 (1M context)${ESC}[22m`);

    const session = await parseClaudeTranscript([line], {
      sessionId: "model-switch-only",
    });

    expect(session).not.toBeNull();
    expect(session?.model).toBe("Opus 4.8 (1M context)");
    expect(session?.modelIsFallback).toBe(true);
    expect(session?.tokensByModel).toEqual({});
    expect(session?.tokensByModel).not.toHaveProperty("Opus 4.8 (1M context)");
    expect(session?.userMessages).toBe(0);
  });

  it("strips a bare (ESC-less) [1m…[22m wrapper and a trailing (default) marker", async () => {
    const line = modelSwitchLine("[1mSonnet 4.5[22m (default)");

    const session = await parseClaudeTranscript([line], {
      sessionId: "model-switch-default",
    });

    expect(session?.model).toBe("Sonnet 4.5");
  });

  it("keeps a real model id's [1m] 1M-context alias suffix (a lone bare marker is NOT a bold wrapper)", async () => {
    const line = modelSwitchLine("claude-sonnet-4-6[1m]");

    const session = await parseClaudeTranscript([line], {
      sessionId: "model-switch-1m-alias",
    });

    expect(session?.model).toBe("claude-sonnet-4-6[1m]");
    expect(session?.modelIsFallback).toBe(true);
  });

  it("rejects an over-length label so it never poisons the worker boundary", async () => {
    const line = modelSwitchLine("x".repeat(8193));

    const session = await parseClaudeTranscript([line], {
      sessionId: "model-switch-too-long",
    });

    expect(session?.model).toBeNull();
    expect(session?.modelIsFallback).toBeUndefined();
  });

  it("keeps the last /model switch label when several are echoed (last-wins)", async () => {
    const first = modelSwitchLine("Haiku 4.5");
    const second = modelSwitchLine("Opus 4.8");

    const session = await parseClaudeTranscript([first, second], {
      sessionId: "model-switch-last-wins",
    });

    expect(session?.model).toBe("Opus 4.8");
  });

  it("prefers an assistant msg.model over the /model echo label when both are present", async () => {
    const switchLine = modelSwitchLine("Opus 4.8 (1M context)");

    const session = await parseClaudeTranscript([switchLine, ASSISTANT_LINE], {
      sessionId: "model-switch-and-assistant",
    });

    expect(session?.model).toBe("claude-opus-4");
    expect(session?.modelIsFallback).toBeUndefined();
    expect(session?.tokensByModel["claude-opus-4"]).toBeDefined();
    expect(session?.tokensByModel).not.toHaveProperty("Opus 4.8 (1M context)");
  });
});

describe("extractModelSwitchLabel — non-matching input (Branch 0[0])", () => {
  it("returns null for arbitrary non-model-switch stdout", () => {
    expect(
      extractModelSwitchLabel(
        "<local-command-stdout>git status</local-command-stdout>"
      )
    ).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(extractModelSwitchLabel("")).toBeNull();
  });
});
