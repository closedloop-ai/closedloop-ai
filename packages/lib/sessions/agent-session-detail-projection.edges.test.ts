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
import { commandUserTurnId } from "./command-user-turn-id.ts";

describe("projectAgentSessionTurnItems — timeline events without explicit tMs or tl", () => {
  const baseInput = {
    sessionId: "sess-1",
    harness: "claude-code",
    primaryModel: "claude-opus",
    humanActor: { name: "Ada", color: "var(--human)" },
    events: [] as SyncedAgentSessionEvent[],
    tokenUsageByModel: [] as SyncedAgentSessionTokenUsage[],
  };

  it("derives tMs from event.t and _row from array position when tMs and tl are absent", () => {
    const t0 = "2026-06-17T00:00:01.000Z";
    const t1 = "2026-06-17T00:00:02.000Z";
    const timeline: SessionTimelineEvent[] = [
      { t: t0, kind: "human", detail: "Q" },
      { t: t1, kind: "tool", title: "Bash", detail: "ls" },
    ];

    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline,
      agents: [],
    });

    const prompt = items.find((item) => item.type === "prompt");
    const tools = items.find((item) => item.type === "tools");
    if (prompt?.type !== "prompt") {
      throw new Error("expected prompt turn");
    }
    if (tools?.type !== "tools") {
      throw new Error("expected tools turn");
    }
    expect(prompt.tMs).toBe(Date.parse(t0));
    expect(tools.tMs).toBe(Date.parse(t1));
    expect(tools.endMs).toBe(Date.parse(t1));
    expect(prompt._row).toBe(0);
    expect(tools._row).toBe(1);
    expect(tools.items[0]?.callId).toBe("1-0");
  });
});

describe("projectAgentSessionTurnItems — eventsTruncated handling", () => {
  const baseInput = {
    sessionId: "sess-1",
    harness: "claude-code",
    primaryModel: "claude-opus",
    humanActor: { name: "Ada", color: "var(--human)" },
    events: [] as SyncedAgentSessionEvent[],
    tokenUsageByModel: [] as SyncedAgentSessionTokenUsage[],
  };

  const runningAgent = (): SyncedAgentSessionAgent =>
    agent({
      externalAgentId: "sub-1",
      name: "Running",
      type: "subagent",
      subagentType: "Explore",
      status: "running",
      startedAt: "2026-06-17T00:00:00.000Z",
      updatedAt: "2026-06-17T00:01:30.000Z",
    });

  it("sets subagent duration to null when events are truncated and the agent has no endedAt", () => {
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline: [],
      agents: [runningAgent()],
      eventsTruncated: true,
    });

    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.duration).toBeNull();
  });

  it("renders the updatedAt-anchored duration for the same agent when events are NOT truncated", () => {
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      timeline: [],
      agents: [runningAgent()],
    });

    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.duration).toBe("1m 30s");
  });
});

describe("projectAgentSessionTimelineEvents — transcriptIdentity optional fields", () => {
  it("threads providerToolUseId into the timeline event transcriptIdentity when present", () => {
    const rows = projectAgentSessionTimelineEvents([
      event({
        externalEventId: "e1",
        eventType: "PostToolUse",
        toolName: "Bash",
        createdAt: "2026-06-17T00:00:00.000Z",
        providerToolUseId: "toolu_abc123",
      }),
    ]);
    expect(rows[0]?.transcriptIdentity?.providerToolUseId).toBe("toolu_abc123");
  });

  it("threads agentExternalId into the timeline event transcriptIdentity when present", () => {
    const rows = projectAgentSessionTimelineEvents([
      event({
        externalEventId: "e2",
        eventType: "PostToolUse",
        toolName: "Read",
        createdAt: "2026-06-17T00:00:00.000Z",
        agentExternalId: "agent-456",
      }),
    ]);
    expect(rows[0]?.transcriptIdentity?.externalAgentId).toBe("agent-456");
  });

  it("classifies system metadata messages as event-kind timeline rows", () => {
    const metadata = {
      messages: [
        {
          role: "system",
          timestamp: "2026-06-17T00:00:00.000Z",
          text: "System context injected",
        },
      ],
    };
    const rows = projectAgentSessionTimelineEvents([], { metadata });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("event");
    expect(rows[0]?.detail).toBe("System context injected");
  });

  it("attaches a derived command turn ID from slashCommands to the matching human message", () => {
    const timestamp = "2026-06-17T00:00:01.000Z";
    const metadata = {
      messages: [
        { role: "human", timestamp, text: "run commands" },
        { role: "human", timestamp, text: "and the other one" },
      ],
      slashCommands: [
        { name: "clear", timestamp },
        { name: "build", timestamp },
        { timestamp },
      ],
    };
    const rows = projectAgentSessionTimelineEvents([], { metadata });
    const humans = rows.filter((r) => r.kind === "human");
    expect(humans[0]?.transcriptIdentity?.userTurnId).toBe(
      commandUserTurnId(
        { name: "clear", timestamp, userTurnId: null, normalizedName: null },
        0
      )
    );
    expect(humans[1]?.transcriptIdentity?.userTurnId).toBe(
      commandUserTurnId(
        { name: "build", timestamp, userTurnId: null, normalizedName: null },
        1
      )
    );
  });
});

describe("projectAgentSessionTurnItems — subagent body and transcriptIdentity", () => {
  const baseInput = {
    sessionId: "sess-1",
    harness: "claude-code",
    primaryModel: "claude-opus",
    humanActor: { name: "Ada", color: "var(--human)" },
    tokenUsageByModel: [] as SyncedAgentSessionTokenUsage[],
  };

  it("includes agentId in subagent transcriptIdentity when agent.id is set", () => {
    const agents: SyncedAgentSessionAgent[] = [
      {
        ...agent({
          externalAgentId: "sub-1",
          name: "Explorer",
          type: "subagent",
          status: "completed",
          startedAt: "2026-06-17T00:00:00.000Z",
          endedAt: "2026-06-17T00:01:00.000Z",
        }),
        id: "row-id-42",
      },
    ];
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      events: [],
      timeline: [],
      agents,
    });
    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.transcriptIdentity?.agentId).toBe("row-id-42");
  });

  it("omits timestamp from transcriptIdentity when subagent has no startedAt", () => {
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-2",
        name: "Timeless",
        type: "subagent",
        status: "completed",
      }),
    ];
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      events: [],
      timeline: [],
      agents,
    });
    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.transcriptIdentity?.timestamp).toBeUndefined();
  });

  it("populates subagent body with events tagged to the agent's externalAgentId", () => {
    const agentEvents: SyncedAgentSessionEvent[] = [
      event({
        externalEventId: "sub-event-1",
        eventType: "SessionStart",
        createdAt: "2026-06-17T00:00:30.000Z",
        agentExternalId: "sub-3",
      }),
      event({
        externalEventId: "unrelated-event",
        eventType: "PostToolUse",
        toolName: "Bash",
        createdAt: "2026-06-17T00:00:31.000Z",
        agentExternalId: "other-agent",
      }),
    ];
    const agents: SyncedAgentSessionAgent[] = [
      agent({
        externalAgentId: "sub-3",
        name: "Scoped",
        type: "subagent",
        status: "completed",
        startedAt: "2026-06-17T00:00:00.000Z",
        endedAt: "2026-06-17T00:01:00.000Z",
      }),
    ];
    const items = projectAgentSessionTurnItems({
      ...baseInput,
      events: agentEvents,
      timeline: [],
      agents,
    });
    const sub = items[0]!;
    if (sub.type !== "subagent") {
      throw new Error("expected subagent turn");
    }
    expect(sub.body.map((line) => line.text)).toEqual([
      "SessionStart",
      "completed",
    ]);
    expect(sub.body.some((line) => line.text === "Bash")).toBe(false);
  });
});
