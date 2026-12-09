import type { SyncedAgentSessionEvent } from "@repo/api/src/types/agent-session";
import type { JsonObject } from "@repo/api/src/types/common";
import { TRACE_EVENTS_TRUNCATED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { GROK_SPAWN_SUBAGENT_TOOL } from "@repo/lib/harness/delegation-tool-names";
import { METADATA_MESSAGES_TRUNCATED_KEY } from "@repo/lib/session-trace/transcript";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { getTraceCountLabel } from "../session-trace-header";

describe("session trace turn and tool-call counts (ISS-12667)", () => {
  it("counts prompts and replies as turns, and top-level tool items as tool calls", () => {
    const session = createAgentSessionDetailFixture();
    const rows = session.turnItems?.length ?? 0;

    expect(getTraceCountLabel(session)).toBe(
      `${rows} events · 2 turns · 2 tool calls`
    );
  });

  it("uses the singular for one turn and one tool call", () => {
    const [prompt, , , tools] =
      createAgentSessionDetailFixture().turnItems ?? [];
    if (prompt?.type !== "prompt" || tools?.type !== "tools") {
      throw new Error("default fixture shape changed");
    }
    const session = createAgentSessionDetailFixture({
      turnItems: [prompt, { ...tools, items: tools.items.slice(0, 1) }],
    });

    expect(getTraceCountLabel(session)).toBe("2 events · 1 turn · 1 tool call");
  });

  it("keeps the event count alone when there are no trace rows to count from", () => {
    const session = createAgentSessionDetailFixture();
    Reflect.deleteProperty(session, "turnItems");

    expect(getTraceCountLabel(session)).toBe(
      `${session.events.length} ${session.events.length === 1 ? "event" : "events"}`
    );
  });

  it("leaves a subagent's own tool calls out of the projected count", () => {
    const session = createAgentSessionDetailFixture({
      turnItems: projectedTurnItems([
        toolEvent("e1", "main", "2026-06-18T12:00:01.000Z"),
        toolEvent("e2", "sub-1", "2026-06-18T12:00:02.000Z"),
        toolEvent("e3", "sub-1", "2026-06-18T12:00:03.000Z"),
        toolEvent("e4", undefined, "2026-06-18T12:00:04.000Z"),
      ]),
    });

    expect(getTraceCountLabel(session)).toBe(
      "2 events · 0 turns · 2 tool calls"
    );
  });

  it("counts the main agent's delegation call as a top-level tool call", () => {
    const session = createAgentSessionDetailFixture({
      turnItems: projectedTurnItems([
        toolEvent("e1", "sub-1", "2026-06-18T12:00:01.000Z", "Agent"),
        toolEvent("e2", "sub-1", "2026-06-18T12:00:02.000Z", "Task"),
        toolEvent(
          "e3",
          "sub-1",
          "2026-06-18T12:00:03.000Z",
          GROK_SPAWN_SUBAGENT_TOOL
        ),
        toolEvent("e4", "sub-1", "2026-06-18T12:00:04.000Z"),
      ]),
    });

    expect(getTraceCountLabel(session)).toBe(
      "2 events · 0 turns · 3 tool calls"
    );
  });

  it("omits the turns segment when the session has no parsed transcript", () => {
    const withTranscript = createAgentSessionDetailFixture();
    const rows = withTranscript.turnItems?.length ?? 0;
    const withoutMessages = createAgentSessionDetailFixture({
      metadata: { branch: "fea-1707" },
    });
    const withoutMetadata = createAgentSessionDetailFixture({ metadata: null });

    expect(getTraceCountLabel(withTranscript)).toBe(
      `${rows} events · 2 turns · 2 tool calls`
    );
    expect(getTraceCountLabel(withoutMessages)).toBe(
      `${rows} events · 2 tool calls`
    );
    expect(getTraceCountLabel(withoutMetadata)).toBe(
      `${rows} events · 2 tool calls`
    );
  });

  it("reports 0 turns for a parsed transcript that has none", () => {
    const session = createAgentSessionDetailFixture({
      metadata: { messages: [] },
      turnItems: projectedTurnItems([
        toolEvent("e1", "main", "2026-06-18T12:00:01.000Z"),
        toolEvent("e2", "main", "2026-06-18T12:00:02.000Z"),
      ]),
    });

    expect(getTraceCountLabel(session)).toBe(
      "2 events · 0 turns · 2 tool calls"
    );
  });

  it("notes a capped transcript with the event-truncation note, once", () => {
    const base = createAgentSessionDetailFixture();
    const rows = base.turnItems?.length ?? 0;
    const capped = {
      ...base.metadata,
      [METADATA_MESSAGES_TRUNCATED_KEY]: true,
    };
    const label = `${rows} events · 2 turns · 2 tool calls`;

    expect(getTraceCountLabel(base)).toBe(label);
    expect(
      getTraceCountLabel(createAgentSessionDetailFixture({ metadata: capped }))
    ).toBe(`${label} · ${TRACE_EVENTS_TRUNCATED_NOTE}`);
    expect(
      getTraceCountLabel(
        createAgentSessionDetailFixture({
          eventsTruncated: true,
          metadata: capped,
        })
      )
    ).toBe(`${label} · ${TRACE_EVENTS_TRUNCATED_NOTE}`);
  });

  it("counts a hook-only session's pre and post rows as one call each", () => {
    const events = [
      hookEvent("p1", HookType.Prompt, "2026-06-18T12:00:00.000Z"),
      hookEvent("e1", HookType.Pre, "2026-06-18T12:00:01.000Z", "Bash"),
      hookEvent("e2", HookType.Pre, "2026-06-18T12:00:02.000Z", "Read"),
      hookEvent("e3", HookType.Post, "2026-06-18T12:00:03.000Z", "Bash"),
      hookEvent("e4", HookType.Post, "2026-06-18T12:00:04.000Z", "Read"),
      hookEvent("p2", HookType.Prompt, "2026-06-18T12:00:05.000Z"),
      hookEvent("e5", HookType.Pre, "2026-06-18T12:00:06.000Z", "Bash"),
    ];

    expect(getTraceCountLabel(projectedSession(events, null))).toBe(
      "5 events · 3 tool calls"
    );
  });

  it("counts a hook delegation's pre and post rows as one call", () => {
    const events = [
      hookEvent(
        "e1",
        HookType.Pre,
        "2026-06-18T12:00:01.000Z",
        "Agent",
        "sub-1"
      ),
      hookEvent("e2", HookType.Post, "2026-06-18T12:00:02.000Z", "Agent"),
      hookEvent(
        "e3",
        HookType.Pre,
        "2026-06-18T12:00:03.000Z",
        "Agent",
        "sub-1"
      ),
      hookEvent("e4", HookType.Post, "2026-06-18T12:00:04.000Z", "Agent"),
    ];

    expect(getTraceCountLabel(projectedSession(events, null))).toBe(
      "2 events · 2 tool calls"
    );
  });

  it("counts a transcript-only session's prompts and calls once each", () => {
    const events = [
      hookEvent("e1", HookType.Post, "2026-06-18T12:00:01.000Z", "Bash"),
      hookEvent("e2", HookType.Post, "2026-06-18T12:00:02.000Z", "Bash"),
    ];

    expect(getTraceCountLabel(projectedSession(events, twoPrompts()))).toBe(
      "6 events · 3 turns · 2 tool calls"
    );
  });

  it("counts a hook-then-transcript session's prompts once, from the messages", () => {
    const events = [
      hookEvent("p1", HookType.Prompt, "2026-06-18T12:00:00.000Z"),
      hookEvent("e1", HookType.Post, "2026-06-18T12:00:01.000Z", "Bash"),
      hookEvent("p2", HookType.Prompt, "2026-06-18T12:00:01.500Z"),
      hookEvent("e2", HookType.Post, "2026-06-18T12:00:02.000Z", "Bash"),
    ];

    expect(getTraceCountLabel(projectedSession(events, twoPrompts()))).toBe(
      "8 events · 3 turns · 2 tool calls"
    );
  });
});

const HookType = {
  Prompt: "UserPromptSubmit",
  Pre: "PreToolUse",
  Post: "PostToolUse",
} as const;
type HookType = (typeof HookType)[keyof typeof HookType];

function hookEvent(
  externalEventId: string,
  eventType: HookType,
  createdAt: string,
  toolName?: string,
  agentExternalId = "main"
): SyncedAgentSessionEvent {
  return {
    externalEventId,
    agentExternalId,
    eventType,
    ...(toolName ? { toolName } : {}),
    createdAt,
  };
}

function twoPrompts() {
  return {
    messages: [
      { role: "human", text: "first", timestamp: "2026-06-18T12:00:00.000Z" },
      {
        role: "assistant",
        text: "done",
        timestamp: "2026-06-18T12:00:01.200Z",
      },
      { role: "human", text: "second", timestamp: "2026-06-18T12:00:01.500Z" },
    ],
  };
}

function projectedSession(
  events: SyncedAgentSessionEvent[],
  metadata: JsonObject | null
) {
  return createAgentSessionDetailFixture({
    events,
    metadata,
    turnItems: projectAgentSessionTurnItemsFromEvents({
      ...projectionInput(),
      events,
      metadata,
    }),
  });
}

function projectionInput() {
  return {
    sessionId: "sess-1",
    harness: "claude-code",
    primaryModel: "claude-opus",
    humanActor: { name: "Ada", color: "var(--human)" },
    agents: [
      { externalAgentId: "main", name: "Main", type: "main", status: "done" },
      {
        externalAgentId: "sub-1",
        name: "Reviewer",
        type: "subagent",
        status: "done",
      },
    ],
    tokenUsageByModel: [],
  };
}

function projectedTurnItems(events: SyncedAgentSessionEvent[]) {
  return projectAgentSessionTurnItemsFromEvents({
    ...projectionInput(),
    events,
  });
}

function toolEvent(
  externalEventId: string,
  agentExternalId: string | undefined,
  createdAt: string,
  toolName = "Bash"
): SyncedAgentSessionEvent {
  return {
    externalEventId,
    ...(agentExternalId ? { agentExternalId } : {}),
    eventType: "PostToolUse",
    toolName,
    createdAt,
  };
}
