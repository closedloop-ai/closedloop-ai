import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { ToolItem } from "@repo/api/src/types/agent-session-tool-call";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { TRACE_EVENTS_TRUNCATED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { DELEGATION_TOOL_NAMES } from "@repo/lib/harness/delegation-tool-names";
import {
  sessionHasParsedTranscript,
  sessionTranscriptMessagesTruncated,
} from "@repo/lib/session-trace/transcript";

export function getTraceCountLabel(
  session: AgentSessionDetail,
  options?: { discloseEvidence?: boolean }
): string {
  const rowCount = session.turnItems?.length ?? session.events.length;
  const count = [
    `${rowCount.toLocaleString()} ${rowCount === 1 ? "event" : "events"}`,
    ...traceTurnAndToolCallCounts(session),
  ].join(" · ");
  const notes: string[] = [];
  if (
    session.eventsTruncated === true ||
    sessionTranscriptMessagesTruncated(session.metadata)
  ) {
    notes.push(TRACE_EVENTS_TRUNCATED_NOTE);
  }
  if (
    options?.discloseEvidence === true &&
    session.evidenceCoverage === SessionEvidenceCoverage.MetadataOnly
  ) {
    notes.push(TRACE_COUNT_METADATA_ONLY_NOTE);
  }
  return notes.length === 0 ? count : `${count} · ${notes.join(" · ")}`;
}

export const TRACE_COUNT_METADATA_ONLY_NOTE =
  "counted from synced activity, not the transcript";

export const SESSION_TRACE_HEADING_ID = "session-trace-heading";

function traceTurnAndToolCallCounts(
  session: Pick<AgentSessionDetail, "events" | "metadata" | "turnItems">
): string[] {
  const { turnItems } = session;
  if (!turnItems) {
    return [];
  }
  const subagentIds = new Set<string | undefined>();
  for (const item of turnItems) {
    if (item.type === "subagent") {
      subagentIds.add(item.transcriptIdentity?.externalAgentId);
    }
  }
  subagentIds.delete(undefined);
  let turns = 0;
  const topLevelTools: ToolItem[] = [];
  for (const item of turnItems) {
    if (
      (item.type === "prompt" &&
        item.transcriptIdentity?.eventId === undefined) ||
      (item.type === "say" && !item.isThinking)
    ) {
      turns += 1;
    } else if (item.type === "tools") {
      topLevelTools.push(
        ...item.items.filter(
          (tool) =>
            DELEGATION_TOOL_NAMES.has(tool.label) ||
            !subagentIds.has(tool.transcriptIdentity?.externalAgentId)
        )
      );
    }
  }
  const toolCalls = countToolCalls(topLevelTools, session.events);
  const toolCallCount = `${toolCalls.toLocaleString()} ${toolCalls === 1 ? "tool call" : "tool calls"}`;
  if (!sessionHasParsedTranscript(session.metadata)) {
    return [toolCallCount];
  }
  return [
    `${turns.toLocaleString()} ${turns === 1 ? "turn" : "turns"}`,
    toolCallCount,
  ];
}

const LiveHookToolEventType = {
  Pre: "PreToolUse",
  Post: "PostToolUse",
} as const;

function countToolCalls(
  tools: readonly ToolItem[],
  events: AgentSessionDetail["events"]
): number {
  const eventTypeById = new Map(
    events.map((event) => [event.externalEventId, event.eventType])
  );
  const openPreByTool = new Map<string, number>();
  let calls = 0;
  for (const tool of tools) {
    const eventId = tool.transcriptIdentity?.eventId;
    const eventType =
      eventId === undefined ? undefined : eventTypeById.get(eventId);
    const open = openPreByTool.get(tool.label) ?? 0;
    if (eventType === LiveHookToolEventType.Pre) {
      openPreByTool.set(tool.label, open + 1);
      calls += 1;
    } else if (eventType === LiveHookToolEventType.Post && open > 0) {
      openPreByTool.set(tool.label, open - 1);
    } else {
      calls += 1;
    }
  }
  return calls;
}
