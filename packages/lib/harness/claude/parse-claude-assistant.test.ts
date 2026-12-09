import { describe, expect, it } from "vitest";
import { parseClaudeTranscript } from "./parse-claude";

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});

const USAGE = { input_tokens: 10, output_tokens: 5 };

const GENERIC_AGENT_NAME_RE = /^Claude subagent /;

function assistant(fields: Record<string, unknown>): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: "2026-07-09T12:00:01.000Z",
    ...fields,
  });
}

describe("a synthetic turn is not billed and does not name the session's model", () => {
  it("ignores `<synthetic>` when choosing the session model", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "<synthetic>",
            content: [{ type: "text", text: "local" }],
            usage: USAGE,
          },
        }),
        assistant({
          timestamp: "2026-07-09T12:00:02.000Z",
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "real" }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "synthetic-model" }
    );

    expect(session?.model).toBe("claude-opus-4");
  });

  it("keeps a synthetic turn's usage out of the session's token totals", async () => {
    const syntheticOnly = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "<synthetic>",
            content: [{ type: "text", text: "local" }],
            usage: { input_tokens: 999, output_tokens: 999 },
          },
        }),
      ],
      { sessionId: "synthetic-tokens" }
    );

    expect(syntheticOnly?.tokensByModel).toEqual({});
    expect(syntheticOnly?.assistantMessages).toBe(0);
  });

  it("still bills a real turn in the same transcript", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "real" }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "real-tokens" }
    );

    expect(session?.assistantMessages).toBe(1);
    expect(Object.keys(session?.tokensByModel ?? {})).toEqual([
      "claude-opus-4",
    ]);
  });
});

describe("assistant text assembly", () => {
  it("joins multiple text blocks with a newline, not edge to edge", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [
              { type: "text", text: "first" },
              { type: "text", text: "second" },
            ],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "text-join" }
    );

    const assistantMessage = session?.messages.find(
      (message) => message.role === "assistant"
    );
    expect(assistantMessage?.text).toBe("first\nsecond");
  });

  it("treats a non-array content as empty rather than iterating it", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: "plain string",
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "text-nonarray" }
    );

    const assistantMessage = session?.messages.find(
      (message) => message.role === "assistant"
    );
    expect(assistantMessage?.text).toBeNull();
    expect(session?.toolUses).toEqual([]);
  });

  it("records no plan when the text carries none", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "Just some ordinary prose." }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "no-plan" }
    );

    expect(session?.plans).toEqual([]);
  });
});

describe("per-message token counts degrade without failing the transcript", () => {
  it("attaches counts when the snapshot is readable", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "hi" }],
            usage: { input_tokens: 10, output_tokens: 5 },
          },
        }),
      ],
      { sessionId: "tokens-present" }
    );

    const assistantMessage = session?.messages.find(
      (message) => message.role === "assistant"
    );
    expect(assistantMessage?.tokens).toMatchObject({ input: 10, output: 5 });
  });

  it("drops THIS message's counts on an unreadable snapshot and parses on", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "bad counter" }],
            usage: { input_tokens: -1, output_tokens: 5 },
          },
        }),
        assistant({
          timestamp: "2026-07-09T12:00:02.000Z",
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "after" }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "tokens-invalid" }
    );

    const messages = (session?.messages ?? []).filter(
      (message) => message.role === "assistant"
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]?.tokens).toBeUndefined();
    expect(messages[1]?.tokens).toMatchObject({ input: 10, output: 5 });
  });

  it("omits counts entirely when the record carries no usage", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "text", text: "no usage" }],
          },
        }),
      ],
      { sessionId: "tokens-absent" }
    );

    const assistantMessage = session?.messages.find(
      (message) => message.role === "assistant"
    );
    expect(assistantMessage?.tokens).toBeUndefined();
  });
});

describe("sidechain rows are built only for sidechain records", () => {
  it("creates no subagent for an ordinary assistant tool call", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [
              {
                type: "tool_use",
                id: "toolu_main",
                name: "Read",
                input: { file_path: "a.ts" },
              },
            ],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "no-sidechain" }
    );

    expect(session?.subagents ?? []).toEqual([]);
    expect(session?.toolUses.map((toolUse) => toolUse.name)).toEqual(["Read"]);
    expect(session?.toolUses[0]?.subagentId ?? null).toBeNull();
  });

  it("names an unattributed sidechain agent generically and claims no type", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          agentId: "ad00546980b4b4701",
          isSidechain: true,
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [
              {
                type: "tool_use",
                id: "toolu_child",
                name: "Read",
                input: { file_path: "b.ts" },
              },
            ],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "unnamed-sidechain" }
    );

    const agent = session?.subagents?.[0];
    expect(agent?.id).toBe("agent-ad00546980b4b4701");
    expect(agent?.name).toMatch(GENERIC_AGENT_NAME_RE);
    expect(agent).not.toHaveProperty("rawName");
    expect(agent).not.toHaveProperty("type");
  });

  it("uses attributionAgent for the name and type when present", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          agentId: "ad00546980b4b4701",
          isSidechain: true,
          attributionAgent: "code-reviewer",
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [
              {
                type: "tool_use",
                id: "toolu_child",
                name: "Read",
                input: { file_path: "b.ts" },
              },
            ],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "named-sidechain" }
    );

    const agent = session?.subagents?.[0];
    expect(agent?.name).toBe("code-reviewer");
    expect(agent?.rawName).toBe("code-reviewer");
    expect(agent?.normalizedName).toBe("code-reviewer");
    expect(agent?.type).toBe("code-reviewer");
  });
});

async function plansFor(text: string, sessionId: string) {
  const session = await parseClaudeTranscript(
    [
      USER_LINE,
      assistant({
        message: {
          role: "assistant",
          model: "claude-opus-4",
          content: [{ type: "text", text }],
          usage: USAGE,
        },
      }),
    ],
    { sessionId }
  );
  return session?.plans ?? [];
}

describe("inline plan detection is deliberately strict", () => {
  it("recognises a plan with a heading and two phases", async () => {
    const plans = await plansFor(
      "# Implementation Plan\n\nPhase 1: carve\nPhase 2: verify",
      "plan-basic"
    );
    expect(plans).toHaveLength(1);
  });

  it("accepts `Step N` markers as well as `Phase N`", async () => {
    const plans = await plansFor(
      "## Plan\n\nStep 1: one\nStep 2: two",
      "plan-steps"
    );
    expect(plans).toHaveLength(1);
  });

  it("requires TWO markers — one is an aside, not a plan", async () => {
    const plans = await plansFor(
      "# Plan\n\nPhase 1: the only one mentioned",
      "plan-one-phase"
    );
    expect(plans).toEqual([]);
  });

  it("requires a heading LINE — prose mentioning a plan does not count", async () => {
    const plans = await plansFor(
      "I think the plan is fine.\nPhase 1: a\nPhase 2: b",
      "plan-no-heading"
    );
    expect(plans).toEqual([]);
  });

  it("does not treat a word merely starting with `plan` as a heading", async () => {
    const plans = await plansFor(
      "Planning\n\nPhase 1: a\nPhase 2: b",
      "plan-prefix-word"
    );
    expect(plans).toEqual([]);
  });

  it("does not treat a sentence ENDING in `the plan` as a heading", async () => {
    const plans = await plansFor(
      "Before we start, let me lay out the plan\n\nPhase 1: a\nPhase 2: b",
      "plan-anchor-start"
    );
    expect(plans).toEqual([]);
  });

  it("counts markers only at the START of a line", async () => {
    const plans = await plansFor(
      "## Implementation Plan\n\nWe finished phase 1 of the rollout and phase 2 is queued.",
      "plan-anchor-marker"
    );
    expect(plans).toEqual([]);
  });

  it("counts a multi-DIGIT marker", async () => {
    const plans = await plansFor(
      "## Plan\n\nPhase 10: a\nPhase 11: b",
      "plan-multi-digit"
    );
    expect(plans).toHaveLength(1);
  });

  it("counts markers written at any heading depth in range", async () => {
    const plans = await plansFor(
      "## Plan\n\n###### Phase 1: a\n###### Phase 2: b",
      "plan-marker-depth"
    );
    expect(plans).toHaveLength(1);
  });

  it("recognises a heading the model indented or spaced loosely", async () => {
    const plans = await plansFor(
      "   ##   Implementation   Plan\n\nPhase 1: a\nPhase 2: b",
      "plan-heading-spacing"
    );
    expect(plans).toHaveLength(1);
  });

  it("allows the same spacing latitude on the MARKERS as on the heading", async () => {
    const plans = await plansFor(
      "## Plan\n\n  ###   Phase   1: a\n  ###   Phase   2: b",
      "plan-marker-spacing"
    );
    expect(plans).toHaveLength(1);
  });

  it("allows a COLON heading suffix, not only a dash", async () => {
    const plans = await plansFor(
      "Plan: rewrite the parser\n\nPhase 1: a\nPhase 2: b",
      "plan-suffix-colon"
    );
    expect(plans).toHaveLength(1);
  });

  it("allows a heading suffix after a separator", async () => {
    const plans = await plansFor(
      "Plan — rewrite the parser\n\nPhase 1: a\nPhase 2: b",
      "plan-suffix"
    );
    expect(plans).toHaveLength(1);
  });

  it("is case-insensitive on both the heading and the markers", async () => {
    const plans = await plansFor(
      "IMPLEMENTATION PLAN\n\nPHASE 1: a\nphase 2: b",
      "plan-case"
    );
    expect(plans).toHaveLength(1);
  });

  it("records nothing for text with neither heading nor markers", async () => {
    const plans = await plansFor("Just prose about the work.", "plan-none");
    expect(plans).toEqual([]);
  });
});

describe("a sidechain agent claims a parent only when identified by its own uuid", () => {
  it("takes no parent when the record carries a provider agentId", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          agentId: "ad00546980b4b4701",
          uuid: "rec-1",
          parentUuid: "rec-0",
          isSidechain: true,
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "parent-with-provider-id" }
    );

    expect(session?.subagents?.[0]?.parentId).toBeNull();
  });

  it("takes the parentUuid when the row was identified by its own uuid", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        assistant({
          uuid: "rec-1",
          parentUuid: "rec-0",
          isSidechain: true,
          message: {
            role: "assistant",
            model: "claude-opus-4",
            content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }],
            usage: USAGE,
          },
        }),
      ],
      { sessionId: "parent-from-uuid" }
    );

    expect(session?.subagents?.[0]?.parentId).toBe("rec-0");
  });
});
