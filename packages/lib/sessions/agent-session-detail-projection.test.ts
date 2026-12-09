import type {
  SessionTimelineEvent,
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  agent,
  event,
} from "./agent-session-detail-projection.test-helpers.ts";
import {
  projectAgentSessionTimelineEvents,
  projectAgentSessionTurnItems,
} from "./agent-session-detail-projection.ts";

describe("projectAgentSessionTurnItems", () => {
  const baseInput = {
    sessionId: "sess-1",
    harness: "claude-code",
    primaryModel: "claude-opus",
    humanActor: { name: "Ada", color: "var(--human)" },
    events: [] as SyncedAgentSessionEvent[],
    tokenUsageByModel: [] as SyncedAgentSessionTokenUsage[],
  };

  it("coalesces consecutive tool-like events into a single tools turn", () => {
    const timeline: SessionTimelineEvent[] = [
      { t: "t0", tMs: 0, kind: "human", title: "Q", detail: "Question", tl: 0 },
      { t: "t1", tMs: 1000, kind: "tool", title: "Bash", detail: "ls", tl: 1 },
      {
        t: "t2",
        tMs: 2000,
        kind: "tool",
        title: "Read",
        detail: "file",
        tl: 2,
      },
      {
        t: "t3",
        tMs: 3000,
        kind: "edit",
        title: "Edit",
        detail: "patch",
        err: true,
        tl: 3,
      },
      {
        t: "t4",
        tMs: 4000,
        kind: "say",
        title: "opus",
        detail: "Answer",
        tl: 4,
      },
      {
        t: "t5",
        tMs: 5000,
        kind: "event",
        title: "note",
        detail: "thing",
        git: true,
        tl: 5,
      },
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    expect(items.map((item) => item.type)).toEqual([
      "prompt",
      "tools",
      "say",
      "event",
    ]);

    const prompt = items[0]!;
    if (prompt.type !== "prompt") {
      throw new Error("expected prompt turn");
    }
    expect(prompt.text).toBe("Question");
    expect(prompt.actor.human).toBe("Ada");

    const tools = items[1]!;
    if (tools.type !== "tools") {
      throw new Error("expected tools turn");
    }
    expect(tools.items).toHaveLength(3);
    expect(tools.cats).toEqual({ bash: 1, read: 1, tool: 1 });
    expect(tools.failN).toBe(1);
    expect(tools.hasFail).toBe(true);
    expect(tools.defaultOpen).toBe(true);
    expect(tools.summary).toBe("Ran 3 tools · 1 bash · 1 read · 1 tool");
    expect(tools.tMs).toBe(1000);
    expect(tools.endMs).toBe(3000);

    const event = items[3]!;
    if (event.type !== "event") {
      throw new Error("expected event turn");
    }
    expect(event.dot).toBe("g");
    expect(event.text).toBe("thing");
  });

  it("carries per-call command/output/duration/status onto each ToolItem (FEA-3547)", () => {
    const events: SyncedAgentSessionEvent[] = [
      event({
        externalEventId: "e-bash",
        eventType: "PostToolUse",
        toolName: "Bash",
        createdAt: "2026-06-17T00:00:01.000Z",
        data: {
          tool_input: { command: "ls -la" },
          tool_response: { output: "total 8\ndrwxr-xr-x", exitCode: 0 },
          startedAt: "2026-06-17T00:00:01.000Z",
          endedAt: "2026-06-17T00:00:03.500Z",
        },
      }),
      event({
        externalEventId: "e-read",
        eventType: "PostToolUse",
        toolName: "Read",
        createdAt: "2026-06-17T00:00:04.000Z",
      }),
    ];

    const timeline = projectAgentSessionTimelineEvents(events, {});
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    const tools = items.find((item) => item.type === "tools");
    if (tools?.type !== "tools") {
      throw new Error("expected a tools turn");
    }
    expect(tools.items).toHaveLength(2);

    const [bash, read] = tools.items;
    expect(bash?.label).toBe("Bash");
    expect(bash?.input).toContain("ls -la");
    expect(bash?.output).toContain("total 8");
    expect(bash?.status).toBe("exit 0");
    expect(bash?.durationMs).toBe(2500);
    expect(bash?.id).toBeTruthy();

    expect(read?.input).toBeUndefined();
    expect(read?.output).toBeUndefined();
    expect(read?.durationMs).toBeUndefined();
    expect(read?.id).toBeUndefined();
  });

  describe("truthful tool-call detail state + identity (FEA-3696)", () => {
    function toolItemFor(
      overrides: Partial<SyncedAgentSessionEvent> &
        Pick<SyncedAgentSessionEvent, "externalEventId" | "toolName">
    ) {
      const events: SyncedAgentSessionEvent[] = [
        event({
          eventType: "PostToolUse",
          createdAt: "2026-06-17T00:00:01.000Z",
          ...overrides,
        }),
      ];
      const timeline = projectAgentSessionTimelineEvents(events, {});
      const items = projectAgentSessionTurnItems({
        ...baseInput,
        timeline,
        agents: [],
      });
      const tools = items.find((item) => item.type === "tools");
      if (tools?.type !== "tools") {
        throw new Error("expected a tools turn");
      }
      return tools.items[0];
    }

    it("stamps `available` for a whole function tool call with input+output", () => {
      const tool = toolItemFor({
        externalEventId: "fn-1",
        toolName: "Bash",
        data: {
          tool_input: { command: "ls -la" },
          tool_response: { output: "ok", exitCode: 0 },
        },
      });
      expect(tool?.detailState).toBe("available");
      expect(tool?.callId).toBe("fn-1");
    });

    it("stamps `truncated` for a custom tool call clipped to the caps", () => {
      const tool = toolItemFor({
        externalEventId: "custom-1",
        toolName: "MyCustomTool",
        data: {
          tool_input: { payload: "x".repeat(5000) },
          tool_response: { output: "y".repeat(20_000) },
        },
      });
      expect(tool?.detailState).toBe("truncated");
      expect(tool?.inputTruncated || tool?.outputTruncated).toBe(true);
      expect(tool?.callId).toBe("custom-1");
    });

    it("stamps `unavailable` for an MCP call with no `data` (cloud DB path)", () => {
      const tool = toolItemFor({
        externalEventId: "mcp-1",
        toolName: "mcp__figma__get_file",
      });
      expect(tool?.detailState).toBe("unavailable");
      expect(tool?.callId).toBe("mcp-1");
      expect(tool?.input).toBeUndefined();
      expect(tool?.output).toBeUndefined();
    });

    it("stamps `redacted` when the producer marked the detail removed", () => {
      const tool = toolItemFor({
        externalEventId: "redacted-1",
        toolName: "Bash",
        data: { redacted: true },
      });
      expect(tool?.detailState).toBe("redacted");
      expect(tool?.callId).toBe("redacted-1");
      expect(tool?.input).toBeUndefined();
      expect(tool?.output).toBeUndefined();
    });

    it("stamps `available` for a status/duration-only call via the hasMeta branch (not malformed)", () => {
      const tool = toolItemFor({
        externalEventId: "status-1",
        toolName: "Bash",
        data: { exit_code: 0, duration_ms: 1200 },
      });
      expect(tool?.detailState).toBe("available");
      expect(tool?.input).toBeUndefined();
      expect(tool?.output).toBeUndefined();
      expect(tool?.status).toBe("exit 0");
      expect(tool?.durationMs).toBe(1200);
      expect(tool?.callId).toBe("status-1");
    });

    it("stamps `malformed` when `data` is present but unparseable to text", () => {
      const tool = toolItemFor({
        externalEventId: "bad-1",
        toolName: "Bash",
        data: { tool_input: "   ", tool_response: "" },
      });
      expect(tool?.detailState).toBe("malformed");
      expect(tool?.callId).toBe("bad-1");
      expect(tool?.input).toBeUndefined();
      expect(tool?.output).toBeUndefined();
    });

    it("does NOT stamp `unavailable` for a tool-like row with no `toolName` (mcp/edit substring classification)", () => {
      const timeline: SessionTimelineEvent[] = [
        {
          t: "2026-06-17T00:00:01.000Z",
          tMs: Date.parse("2026-06-17T00:00:01.000Z"),
          kind: "mcp",
          title: "mcp call",
          detail: "mcp call",
          tl: 0,
        },
      ];
      const items = projectAgentSessionTurnItems({
        ...baseInput,
        timeline,
        agents: [],
      });
      const tools = items.find((item) => item.type === "tools");
      if (tools?.type !== "tools") {
        throw new Error("expected a tools turn");
      }
      const row = tools.items[0];
      expect(row?.detailState).toBe("malformed");
      expect(row?.detailState).not.toBe("unavailable");
      expect(row?.input).toBeUndefined();
      expect(row?.output).toBeUndefined();
      expect(row?.callId).toBe("0-0");
    });
  });

  it("drops Stop/SubagentStop turn-boundary markers but keeps session lifecycle rows", () => {
    const timeline: SessionTimelineEvent[] = [
      {
        t: "t0",
        tMs: 0,
        kind: "event",
        title: "SessionStart",
        detail: "SessionStart",
        tl: 0,
      },
      { t: "t1", tMs: 1000, kind: "tool", title: "Read", detail: "a", tl: 1 },
      {
        t: "t2",
        tMs: 2000,
        kind: "event",
        title: "Stop",
        isBoundary: true,
        tl: 2,
      },
      {
        t: "t3",
        tMs: 3000,
        kind: "event",
        title: "SubagentStop",
        isBoundary: true,
        tl: 3,
      },
      {
        t: "t4",
        tMs: 4000,
        kind: "event",
        title: "SessionEnd",
        detail: "SessionEnd",
        tl: 4,
      },
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    expect(items.map((item) => item.type)).toEqual(["event", "tools", "event"]);
    const texts = items
      .filter((item) => item.type === "event")
      .map((item) => (item.type === "event" ? item.text : ""));
    expect(texts).toEqual(["SessionStart", "SessionEnd"]);
  });

  it("coalesces tool runs separated only by a Stop marker into one tools turn", () => {
    const timeline: SessionTimelineEvent[] = [
      { t: "t0", tMs: 0, kind: "tool", title: "Read", detail: "a", tl: 0 },
      {
        t: "t1",
        tMs: 1000,
        kind: "event",
        title: "Stop",
        isBoundary: true,
        tl: 1,
      },
      { t: "t2", tMs: 2000, kind: "tool", title: "Bash", detail: "ls", tl: 2 },
      {
        t: "t3",
        tMs: 3000,
        kind: "event",
        title: "Stop",
        isBoundary: true,
        tl: 3,
      },
      { t: "t4", tMs: 4000, kind: "tool", title: "Grep", detail: "x", tl: 4 },
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    expect(items.map((item) => item.type)).toEqual(["tools"]);
    const tools = items[0]!;
    if (tools.type !== "tools") {
      throw new Error("expected tools turn");
    }
    expect(tools.items).toHaveLength(3);
    expect(tools.summary).toBe("Ran 3 tools · 1 bash · 1 read · 1 tool");
    expect(tools.tMs).toBe(0);
    expect(tools.endMs).toBe(4000);
  });

  it("carries model and reasoning flags onto say turns without leaking labels into text", () => {
    const timeline: SessionTimelineEvent[] = [
      {
        t: "t0",
        tMs: 0,
        kind: "say",
        title: "Reasoning",
        isThinking: true,
        tl: 0,
      },
      {
        t: "t1",
        tMs: 1000,
        kind: "say",
        title: "claude-opus",
        model: "claude-opus",
        detail: "All done",
        tl: 1,
      },
      {
        t: "t2",
        tMs: 2000,
        kind: "say",
        title: "claude-opus",
        model: "claude-opus",
        tl: 2,
      },
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    const says = items.filter((item) => item.type === "say");
    expect(
      says.map((item) => [item.text, item.isThinking, item.model])
    ).toEqual([
      ["", true, undefined],
      ["All done", undefined, "claude-opus"],
      ["", undefined, "claude-opus"],
    ]);
  });

  it("projects subagents with duration, token, and cost formatting after timeline rows", () => {
    const timeline: SessionTimelineEvent[] = [
      { t: "t0", tMs: 0, kind: "say", title: "opus", detail: "hi", tl: 0 },
    ];
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-1",
        name: "Explorer",
        type: "subagent",
        subagentType: "Explore",
        status: "completed",
        task: "Find usages",
        currentTool: "Grep",
        startedAt: "2026-06-17T00:00:00.000Z",
        endedAt: "2026-06-17T00:01:30.000Z",
      }),
      agent({
        externalAgentId: "main",
        name: "main",
        type: "primary",
        status: "running",
      }),
    ];
    const tokenUsageByModel: SyncedAgentSessionTokenUsage[] = [
      {
        model: "claude-opus",
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 200,
        cacheWriteTokens: 300,
        estimatedCostUsd: 1.5,
      },
    ];
    const events: SyncedAgentSessionEvent[] = [
      event({
        externalEventId: "ev-1",
        agentExternalId: "sub-1",
        eventType: "tool_use",
        toolName: "Grep",
        createdAt: "2026-06-17T00:00:10.000Z",
      }),
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents,
      events,
      tokenUsageByModel,
    });

    const subagents = items.filter((item) => item.type === "subagent");
    expect(subagents).toHaveLength(1);
    const sub = subagents[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.sub).toBe("Explorer");
    expect(sub.subagentType).toBe("Explore");
    expect(sub.duration).toBe("1m 30s");
    expect(sub.tokens).toBeNull();
    expect(sub.cost).toBeNull();
    expect(sub.body.map((line) => [line.kind, line.text])).toEqual([
      ["task", "Find usages"],
      ["tool", "Grep"],
      ["tool", "Grep"],
      ["status", "completed"],
    ]);
    expect(items.at(-1)).toBe(sub);
  });

  it("anchors an un-ended subagent's duration to its last event, not mutable updatedAt (FEA-3451)", () => {
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-1",
        name: "Explorer",
        type: "subagent",
        subagentType: "Explore",
        status: "running",
        startedAt: "2026-06-17T00:00:00.000Z",
        updatedAt: "2026-06-17T02:00:00.000Z",
      }),
    ];
    const events: SyncedAgentSessionEvent[] = [
      event({
        externalEventId: "ev-1",
        agentExternalId: "sub-1",
        eventType: "tool_use",
        toolName: "Grep",
        createdAt: "2026-06-17T00:00:20.000Z",
      }),
      event({
        externalEventId: "ev-2",
        agentExternalId: "sub-1",
        eventType: "tool_use",
        toolName: "Read",
        createdAt: "2026-06-17T00:00:45.000Z",
      }),
      event({
        externalEventId: "ev-other",
        agentExternalId: "sub-2",
        eventType: "tool_use",
        createdAt: "2026-06-17T01:00:00.000Z",
      }),
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline: [],
      agents,
      events,
    });

    const sub = items.find((item) => item.type === "subagent");
    if (sub?.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.duration).toBe("45s");
  });

  it("falls back to updatedAt for an un-ended subagent with no activity events (FEA-3451)", () => {
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-1",
        name: "Explorer",
        type: "subagent",
        subagentType: "Explore",
        status: "running",
        startedAt: "2026-06-17T00:00:00.000Z",
        updatedAt: "2026-06-17T00:00:30.000Z",
      }),
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline: [],
      agents,
    });

    const sub = items.find((item) => item.type === "subagent");
    if (sub?.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.duration).toBe("30s");
  });

  it("emits null duration, tokens, and cost when data is missing or inconsistent", () => {
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-1",
        name: "NoTiming",
        type: "subagent",
        subagentType: "Explore",
        status: "running",
        startedAt: "2026-06-17T00:01:00.000Z",
        endedAt: "2026-06-17T00:00:00.000Z",
      }),
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline: [],
      agents,
    });

    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.duration).toBeNull();
    expect(sub.tokens).toBeNull();
    expect(sub.cost).toBeNull();
  });
});
