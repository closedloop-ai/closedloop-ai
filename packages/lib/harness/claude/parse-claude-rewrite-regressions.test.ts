import { describe, expect, it } from "vitest";
import { parseClaudeTranscript, scanTranscriptLines } from "./parse-claude";
import { createSessionAccumulator } from "./parse-claude-accumulator";
import { reportUnknownRecords } from "./parse-claude-drift";

const BASE_USAGE = { input_tokens: 10, output_tokens: 5 };

const TIMESTAMPS = [
  "2026-07-09T12:00:01.000Z",
  "2026-07-09T12:00:02.000Z",
  "2026-07-09T12:00:03.000Z",
  "2026-07-09T12:00:04.000Z",
  "2026-07-09T12:00:05.000Z",
];

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});

describe("skills are counted once per invocation", () => {
  it("does not double-count an inline-sidechain Skill call", async () => {
    const sidechainSkill = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      agentId: "ad00546980b4b4701",
      isSidechain: true,
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_skill_1",
            name: "Skill",
            input: { skill: "code-review" },
          },
        ],
        usage: BASE_USAGE,
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, sidechainSkill], {
      sessionId: "skills-once",
    });

    expect(session?.skills.map((skill) => skill.name)).toEqual(["code-review"]);
  });

  it("still counts a subagent-only Skill call that the session never saw", async () => {
    const accumulator = createSessionAccumulator({ collectDiagnostics: false });
    await scanTranscriptLines([USER_LINE], accumulator);
    accumulator.subagents.set("agent-x", {
      id: "agent-x",
      parentId: null,
      name: "agent-x",
      startedAt: null,
      endedAt: null,
      status: "completed",
      nativeSubagentId: "agent-x",
      toolUses: [
        {
          name: "Skill",
          kind: "harness",
          skillName: "merged-only-skill",
          timestamp: "2026-07-09T12:00:02.000Z",
          subagentId: "agent-x",
        },
      ],
    });
    const { buildSession, deriveSessionUsage, ownDiffStats } = await import(
      "./parse-claude"
    );
    const session = buildSession(accumulator, {
      sessionId: "skills-merged",
      parseQuality: {
        totalLines: 1,
        malformedLines: 0,
        truncatedFinalLine: false,
      },
      usage: deriveSessionUsage(accumulator),
      diffStats: ownDiffStats(accumulator),
    });

    expect(session.skills.map((skill) => skill.name)).toEqual([
      "merged-only-skill",
    ]);
  });
});

describe("slash commands are scanned in both text lanes", () => {
  it("records a command marker written into ASSISTANT text", async () => {
    const assistantCommand = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      uuid: "assistant-turn-1",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "text",
            text: "<command-name>/design-review</command-name>",
          },
        ],
        usage: BASE_USAGE,
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, assistantCommand], {
      sessionId: "assistant-command",
    });

    expect(session?.slashCommands.map((command) => command.name)).toEqual([
      "/design-review",
    ]);
    expect(session?.slashCommands[0]?.userTurnId).toBe("assistant-turn-1");
  });

  it("still records a command marker written into USER text", async () => {
    const userCommand = JSON.stringify({
      type: "user",
      timestamp: "2026-07-09T12:00:01.000Z",
      uuid: "user-turn-1",
      message: {
        role: "user",
        content: "<command-name>/visual-qa</command-name>",
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, userCommand], {
      sessionId: "user-command",
    });

    expect(session?.slashCommands.map((command) => command.name)).toEqual([
      "/visual-qa",
    ]);
  });

  it("drops a command marker on a record the harness never stamped", async () => {
    const untimed = JSON.stringify({
      type: "user",
      uuid: "untimed-turn",
      message: {
        role: "user",
        content: "<command-name>/logical-qa</command-name>",
      },
    });
    const stamped = JSON.stringify({
      type: "user",
      timestamp: TIMESTAMPS[0],
      uuid: "stamped-turn",
      message: {
        role: "user",
        content: "<command-name>/design</command-name>",
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, untimed, stamped], {
      sessionId: "untimed-command",
    });

    expect(session?.slashCommands.map((command) => command.name)).toEqual([
      "/design",
    ]);
  });
});

describe("an empty string is not a usage-extras value", () => {
  const usageWith = (extras: Record<string, unknown>) =>
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [{ type: "text", text: "hi" }],
        usage: { ...BASE_USAGE, ...extras },
      },
    });

  it("drops an empty inference_geo, service_tier and speed", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        usageWith({ inference_geo: "", service_tier: "", speed: "" }),
      ],
      { sessionId: "empty-extras" }
    );
    expect(session?.usageExtras.inference_geos).toEqual([]);
    expect(session?.usageExtras.service_tiers).toEqual([]);
    expect(session?.usageExtras.speeds).toEqual([]);
  });

  it("keeps real values for all three", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        usageWith({
          inference_geo: "us-east-1",
          service_tier: "standard",
          speed: "fast",
        }),
      ],
      { sessionId: "real-extras" }
    );
    expect(session?.usageExtras.inference_geos).toEqual(["us-east-1"]);
    expect(session?.usageExtras.service_tiers).toEqual(["standard"]);
    expect(session?.usageExtras.speeds).toEqual(["fast"]);
  });
});

describe("nonsensical numbers never reach a persisted field", () => {
  it("drops a non-finite turn duration instead of recording Infinity", async () => {
    const overflow =
      '{"type":"system","subtype":"turn_duration",' +
      '"timestamp":"2026-07-09T12:00:01.000Z","durationMs":1e999}';
    const finite = JSON.stringify({
      type: "system",
      subtype: "turn_duration",
      timestamp: "2026-07-09T12:00:02.000Z",
      durationMs: 1234,
    });

    const session = await parseClaudeTranscript([USER_LINE, overflow, finite], {
      sessionId: "duration-clamp",
    });

    expect(session?.turnDurations.map((turn) => turn.durationMs)).toEqual([
      1234,
    ]);
  });

  it("keeps a compaction marker stamped with a numeric epoch on the timeline", async () => {
    const compaction = JSON.stringify({
      type: "user",
      isCompactSummary: true,
      uuid: "compaction-1",
      timestamp: 1_767_225_600_000,
      message: { role: "user", content: "summary" },
    });

    const session = await parseClaudeTranscript([USER_LINE, compaction], {
      sessionId: "compaction-epoch",
    });

    const compactions = (session?.compactions ?? []) as Array<{
      uuid: string | null;
      timestamp: string | null;
    }>;
    expect(compactions).toHaveLength(1);
    expect(compactions[0]?.timestamp).toBe(
      new Date(1_767_225_600_000).toISOString()
    );
  });
});

describe("the schema-drift report", () => {
  it("names an undecoded record type and its count, once per parse", async () => {
    const lines: string[] = [USER_LINE];
    for (let i = 0; i < 2; i++) {
      lines.push(
        JSON.stringify({
          type: "brand-new-record-kind",
          timestamp: `2026-07-09T12:00:0${i + 1}.000Z`,
        })
      );
    }
    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines(lines, accumulator);
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    const typeReport = messages.find((message) =>
      message.includes("brand-new-record-kind")
    );
    expect(typeReport).toBeDefined();
    expect(typeReport).toContain("2");
  });

  it("says nothing when every record type is decoded", async () => {
    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines([USER_LINE], accumulator);
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    expect(messages.filter((m) => m.includes("record type"))).toEqual([]);
  });

  it("orders record types by count, then by name, and tallies each exactly", async () => {
    const lines = [USER_LINE];
    for (let i = 0; i < 3; i++) {
      lines.push(
        JSON.stringify({ type: "zeta-kind", timestamp: TIMESTAMPS[i] })
      );
    }
    lines.push(
      JSON.stringify({ type: "alpha-kind", timestamp: TIMESTAMPS[3] }),
      JSON.stringify({ type: "beta-kind", timestamp: TIMESTAMPS[4] })
    );

    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines(lines, accumulator);
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    expect(messages).toContain(
      'Unknown record types: "zeta-kind" (3), "alpha-kind" (1), "beta-kind" (1)'
    );
  });

  it("reports an undecoded ATTRIBUTE on a KNOWN record type", async () => {
    const withNewFields = JSON.stringify({
      type: "ai-title",
      timestamp: "2026-07-09T12:00:01.000Z",
      aiTitle: "known",
      brandNewField: "surprise",
      anotherNewField: 42,
    });

    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines([USER_LINE, withNewFields], accumulator);
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    expect(messages).toContain(
      'Unknown attributes for record type "ai-title": "anotherNewField", "brandNewField"'
    );
  });

  it("reports a record type's new attribute once, however many records carry it", async () => {
    const lines = [USER_LINE];
    for (let i = 0; i < 4; i++) {
      lines.push(
        JSON.stringify({
          type: "ai-title",
          timestamp: TIMESTAMPS[i],
          aiTitle: `t${i}`,
          repeatedNewField: i,
        })
      );
    }

    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines(lines, accumulator);
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    const attributeLines = messages.filter((message) =>
      message.startsWith("Unknown attributes")
    );
    expect(attributeLines).toEqual([
      'Unknown attributes for record type "ai-title": "repeatedNewField"',
    ]);
  });

  it("says nothing about attributes when every field is known", async () => {
    const messages: string[] = [];
    const accumulator = createSessionAccumulator({ collectDiagnostics: true });
    await scanTranscriptLines(
      [
        USER_LINE,
        JSON.stringify({
          type: "ai-title",
          timestamp: "2026-07-09T12:00:01.000Z",
          aiTitle: "known",
        }),
      ],
      accumulator
    );
    reportUnknownRecords(accumulator, (message) => messages.push(message));

    expect(
      messages.filter((message) => message.startsWith("Unknown attributes"))
    ).toEqual([]);
  });
});

describe("an inline sidechain subagent keeps its provenance metadata", () => {
  it("records the spawning thread and the provider's own agent id", async () => {
    const sidechain = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      uuid: "sidechain-1",
      parentUuid: "parent-thread-1",
      agentId: "ad00546980b4b4701",
      isSidechain: true,
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_child_1",
            name: "Read",
            input: { file_path: "one.ts" },
          },
        ],
        usage: BASE_USAGE,
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, sidechain], {
      sessionId: "sidechain-metadata",
    });

    expect(session?.subagents?.[0]?.metadata).toEqual({
      parentUuid: "parent-thread-1",
      providerAgentId: "ad00546980b4b4701",
    });
  });

  it("keeps both provenance and delegation keys when the agent is also spawned by a call", async () => {
    const spawn = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      uuid: "spawn-1",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_agent_1",
            name: "Agent",
            input: { subagent_type: "code-reviewer", prompt: "Review it" },
          },
        ],
        usage: BASE_USAGE,
      },
    });
    const sidechain = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:02.000Z",
      uuid: "sidechain-2",
      parentUuid: "parent-thread-2",
      agentId: "child-abc123",
      isSidechain: true,
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_child_2",
            name: "Read",
            input: { file_path: "two.ts" },
          },
        ],
        usage: BASE_USAGE,
      },
    });
    const result = JSON.stringify({
      type: "user",
      timestamp: "2026-07-09T12:00:03.000Z",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_agent_1",
            content: [{ type: "text", text: "done" }],
          },
        ],
      },
      toolUseResult: { status: "completed", agentId: "child-abc123" },
    });

    const session = await parseClaudeTranscript(
      [USER_LINE, spawn, sidechain, result],
      { sessionId: "sidechain-metadata-merge" }
    );

    const agent = session?.subagents?.find(
      (candidate) => candidate.metadata?.providerAgentId === "child-abc123"
    );
    expect(agent?.metadata).toMatchObject({
      parentUuid: "parent-thread-2",
      providerAgentId: "child-abc123",
      spawnedByToolUseId: "toolu_agent_1",
    });
  });
});
