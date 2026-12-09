import {
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
} from "@repo/api/src/types/agent-component-invocation";
import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
  SyncedAgentSessionTokenUsage,
  TokenEventCostPoint,
  TranscriptTurnIdentity,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import type { JsonValue } from "@repo/api/src/types/common";
import { computeTokenCost } from "@repo/cost/genai-cost";
import type {
  NormalizedMessage,
  NormalizedSession,
  NormalizedSubagent,
  NormalizedTokenRecord,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import {
  projectAgentSessionTimelineEvents,
  projectAgentSessionTurnItems,
  projectAgentSessionTurnItemsFromEvents,
} from "@repo/lib/sessions/agent-session-detail-projection";
import type { ParsedTranscriptSession } from "./parsed-transcript";

export type TranscriptActorContext = {
  harness: string;
  primaryModel: string | null;
  humanActor: { name: string | null; color: string };
};

const FALLBACK_EVENT_TIME = new Date(0).toISOString();

type ProjectionMetadataMessage = {
  role: NormalizedMessage["role"];
  timestamp: NormalizedMessage["timestamp"];
  text: string | null;
  model?: string | null;
  isThinking?: boolean;
};

export function buildTranscriptProjection(
  session: ParsedTranscriptSession,
  context: TranscriptActorContext
): { items: TurnItem[]; notices: TranscriptNoticePosition[] } {
  const events = session.toolUses.map(toolUseToEvent);
  const subagents = session.subagents ?? [];
  const agents = subagents.map(subagentToAgent);
  const messages = session.messages.map(toProjectionMetadataMessage);
  const input = {
    sessionId: session.sessionId,
    harness: context.harness,
    primaryModel: context.primaryModel,
    humanActor: context.humanActor,
    agents,
    events,
    metadata: { messages, slashCommands: session.slashCommands },
    tokenUsageByModel: tokensByModelToUsage(session.tokensByModel),
    tokenEvents: buildTokenEventCostPoints(session),
  };
  const { sourceSections, skippedEntries } = session;
  if (!(sourceSections && skippedEntries?.length)) {
    return {
      items: projectAgentSessionTurnItemsFromEvents(input),
      notices: [],
    };
  }

  const rowSections: number[] = [];
  const timeline = projectAgentSessionTimelineEvents(events, {
    metadata: input.metadata,
    onSourceRow(row, source, index) {
      rowSections[row] =
        (source === "message" ? sourceSections.messages : sourceSections.tools)[
          index
        ] ?? 0;
    },
  });
  const toolGroupBreaks = new Set(
    rowSections.flatMap((section, index) =>
      index > 0 && section !== rowSections[index - 1] ? [index] : []
    )
  );
  const agentSections = new Map(
    subagents.map((agent, index) => [
      agent.id,
      sourceSections.subagents[index] ?? 0,
    ])
  );
  const items = projectAgentSessionTurnItems({
    ...input,
    timeline,
    toolGroupBreaks,
  });
  const orderedItems = items
    .map((item) => ({
      item,
      section: sourceSection(item, rowSections, agentSections),
    }))
    .sort((first, second) => first.section - second.section);
  const nextRows = new Array<number | null>(skippedEntries.length).fill(null);
  let assigned = 0;
  for (const { item, section } of orderedItems) {
    if (!("_row" in item)) {
      continue;
    }
    for (; assigned < section; assigned++) {
      nextRows[assigned] = item._row;
    }
  }
  const notices = skippedEntries.map(({ lineNumber }, index) => ({
    lineNumber,
    beforeRow: nextRows[index],
  }));
  return { items: orderedItems.map(({ item }) => item), notices };
}

function sourceSection(
  item: TurnItem,
  rowSections: readonly number[],
  agentSections: ReadonlyMap<string, number>
): number {
  if (item.type === "subagent") {
    return agentSections.get(item.transcriptIdentity?.agentId ?? "") ?? 0;
  }
  return "_row" in item ? (rowSections[item._row] ?? 0) : 0;
}

export type TranscriptNoticePosition = {
  lineNumber: number;
  beforeRow: number | null;
};

function toProjectionMetadataMessage(
  message: NormalizedMessage
): ProjectionMetadataMessage {
  return {
    role: message.role,
    timestamp: message.timestamp,
    text: message.text,
    model: message.model ?? null,
    isThinking: message.isThinking,
  };
}

function toolUseToEvent(
  tool: NormalizedToolUse,
  index: number
): SyncedAgentSessionEvent {
  const data: { [key: string]: JsonValue } = {};
  if (tool.input !== undefined) {
    data.tool_input = asJsonValue(tool.input);
  }
  if (tool.output !== undefined) {
    data.tool_response = asJsonValue(tool.output);
  }
  if (tool.mcpServer) {
    data.mcpServer = tool.mcpServer;
  }
  if (tool.mcpMethod) {
    data.mcpMethod = tool.mcpMethod;
  }
  if (tool.skillName) {
    data.skillName = tool.skillName;
  }
  if (tool.diffDelta) {
    data.diffDelta = { add: tool.diffDelta.add, del: tool.diffDelta.del };
  }
  return {
    externalEventId: tool.id ?? `tool-${index}`,
    ...(tool.providerToolUseId
      ? { providerToolUseId: tool.providerToolUseId }
      : {}),
    agentExternalId: tool.subagentId ?? null,
    eventType: tool.isError ? "PostToolUseError" : "PostToolUse",
    toolName: tool.name,
    summary: null,
    data,
    createdAt: tool.timestamp ?? FALLBACK_EVENT_TIME,
  };
}

function subagentToAgent(sub: NormalizedSubagent): SyncedAgentSessionAgent {
  return {
    id: sub.id,
    externalAgentId: subagentExternalId(sub),
    name: sub.name,
    type: sub.type ?? "subagent",
    subagentType: sub.type ?? null,
    status: sub.status ?? "unknown",
    task: sub.task ?? null,
    currentTool: null,
    startedAt: sub.startedAt ?? null,
    updatedAt: sub.endedAt ?? sub.startedAt ?? null,
    endedAt: sub.endedAt ?? null,
    parentExternalAgentId: sub.parentId ?? null,
    metadata: null,
  };
}

function tokensByModelToUsage(
  byModel: NormalizedSession["tokensByModel"]
): SyncedAgentSessionTokenUsage[] {
  return Object.entries(byModel).map(([model, counts]) => ({
    model,
    inputTokens: counts.input,
    outputTokens: counts.output,
    cacheReadTokens: counts.cacheRead,
    cacheWriteTokens: counts.cacheWrite,
  }));
}

function asJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(asJsonValue);
  }
  if (typeof value === "object") {
    const out: { [key: string]: JsonValue } = Object.create(null);
    for (const [key, entry] of Object.entries(value)) {
      out[key] = asJsonValue(entry);
    }
    return { ...out };
  }
  return null;
}

export function resolveTranscriptInvocationAnchorRow(
  items: readonly TurnItem[],
  anchor: AgentComponentInvocationAnchor | null | undefined
): number | null {
  if (!anchor || anchor.kind === AgentComponentInvocationAnchorKind.Session) {
    return null;
  }
  for (const item of items) {
    if (!("_row" in item)) {
      continue;
    }
    if (
      "transcriptIdentity" in item &&
      transcriptIdentityMatchesInvocationAnchor(item.transcriptIdentity, anchor)
    ) {
      return item._row;
    }
    if (
      item.type === "tools" &&
      item.items.some((tool) =>
        transcriptIdentityMatchesInvocationAnchor(
          tool.transcriptIdentity,
          anchor
        )
      )
    ) {
      return item._row;
    }
  }
  return null;
}

export function transcriptIdentityMatchesInvocationAnchor(
  identity: TranscriptTurnIdentity | null | undefined,
  anchor: AgentComponentInvocationAnchor | null | undefined
): boolean {
  if (!(identity && anchor)) {
    return false;
  }
  if (anchor.kind === AgentComponentInvocationAnchorKind.Event) {
    return (
      identity.eventId === anchor.eventId ||
      (Boolean(anchor.providerToolUseId) &&
        identity.providerToolUseId === anchor.providerToolUseId)
    );
  }
  if (anchor.kind === AgentComponentInvocationAnchorKind.Agent) {
    return (
      identity.agentId === anchor.agentId ||
      (Boolean(anchor.externalAgentId) &&
        identity.externalAgentId === anchor.externalAgentId)
    );
  }
  if (anchor.kind === AgentComponentInvocationAnchorKind.UserTurn) {
    return identity.userTurnId === anchor.userTurnId;
  }
  if (anchor.kind === AgentComponentInvocationAnchorKind.Timestamp) {
    return (
      identity.timestamp === anchor.timestamp &&
      identity.timestampOrdinal === anchor.ordinal
    );
  }
  return false;
}

function subagentExternalId(sub: NormalizedSubagent): string {
  return sub.nativeSubagentId ?? sub.id;
}

function tokenRecordCostUsd(record: NormalizedTokenRecord): number | null {
  const timestamp = Date.parse(record.timestamp);
  const result = computeTokenCost({
    model: record.model,
    inputTokens: record.input,
    outputTokens: record.output,
    cacheReadTokens: record.cacheRead,
    cacheWriteTokens: record.cacheWrite,
    timestamp: Number.isFinite(timestamp) ? new Date(timestamp) : undefined,
  });
  return result.costUsd;
}

function buildTokenEventCostPoints(
  session: NormalizedSession
): TokenEventCostPoint[] {
  const points: TokenEventCostPoint[] = [];
  const pushRecords = (
    records: readonly NormalizedTokenRecord[] | undefined,
    agentExternalId: string | null
  ): void => {
    for (const record of records ?? []) {
      const tMs = Date.parse(record.timestamp);
      if (!Number.isFinite(tMs)) {
        continue;
      }
      const costUsd = tokenRecordCostUsd(record);
      if (costUsd == null || costUsd === 0) {
        continue;
      }
      points.push({ tMs, costUsd, agentExternalId });
    }
  };

  pushRecords(session.tokenSeries, null);
  for (const sub of session.subagents ?? []) {
    pushRecords(sub.tokenSeries, subagentExternalId(sub));
  }
  return points;
}
