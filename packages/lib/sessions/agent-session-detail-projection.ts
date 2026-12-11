import type {
  SessionTimelineEvent,
  SubagentBodyLine,
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
  SyncedAgentSessionTokenUsage,
  TokenEventCostPoint,
  TranscriptTurnIdentity,
  TurnActor,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import {
  resolveToolCallDetailState,
  type ToolItem,
} from "@repo/api/src/types/agent-session-tool-call";
import { resolveActivityEndMs } from "../session-trace/derivation";
import {
  asRecord,
  commandDetail,
  durationDetail,
  firstNonNull,
  formatDurationMs,
  getTurnItemRow,
  getTurnItemTime,
  numberValue,
  statusDetail,
  stringValue,
} from "./agent-session-projection-utils";
import {
  eventIndicatesToolError,
  toolCallDetailFields,
} from "./agent-session-tool-detail";
import { commandUserTurnId } from "./command-user-turn-id";
import {
  attributeTokenEventCosts,
  type SubagentCostSpan,
} from "./subagent-cost-attribution";

type TurnProjectionInput = {
  sessionId: string;
  harness: string;
  primaryModel: string | null;
  humanActor: Pick<TurnActor, "name" | "color">;
  timeline: readonly SessionTimelineEvent[];
  toolGroupBreaks?: ReadonlySet<number>;
  agents: readonly SyncedAgentSessionAgent[];
  events: readonly SyncedAgentSessionEvent[];
  tokenUsageByModel: readonly SyncedAgentSessionTokenUsage[];
  tokenEvents?: readonly TokenEventCostPoint[];
  eventsTruncated?: true;
};

type TimelineProjectionInput = {
  metadata?: unknown;
  onSourceRow?: (
    row: number,
    source: "message" | "event",
    index: number
  ) => void;
};

type SessionMetadataMessage = {
  sourceIndex: number;
  role: "human" | "assistant" | "system";
  timestamp: string;
  text: string | null;
  model?: string | null;
  isThinking?: boolean;
  userTurnId?: string;
};

type ToolsTurnItem = Extract<TurnItem, { type: "tools" }>;

type TurnProjectionActors = {
  agent: TurnActor;
  human: TurnActor;
};

const AGENT_ACTOR_COLOR_TOKEN = "var(--primary)";
const TOOL_DETAIL_TEXT_LIMIT = 240;

const TURN_BOUNDARY_HOOK_TYPES = new Set(["stop", "subagentstop"]);

function isTurnBoundaryHookType(eventType: string): boolean {
  return TURN_BOUNDARY_HOOK_TYPES.has(eventType.toLowerCase());
}

function isTurnDurationEventType(eventType: string): boolean {
  return eventType.toLowerCase() === "turnduration";
}

export function projectAgentSessionTimelineEvents(
  events: readonly SyncedAgentSessionEvent[],
  input: TimelineProjectionInput = {}
): SessionTimelineEvent[] {
  const rows = [
    ...metadataMessages(input.metadata).map((message) => ({
      row: messageToTimelineEvent(message),
      source: "message" as const,
      index: message.sourceIndex,
    })),
    ...events.map((event, index) => ({
      row: eventToTimelineEvent(event),
      source: "event" as const,
      index,
    })),
  ].sort((left, right) => {
    const byTime = safeTimelineMs(left.row) - safeTimelineMs(right.row);
    if (byTime !== 0) {
      return byTime;
    }
    return timelineKindOrder(left.row.kind) - timelineKindOrder(right.row.kind);
  });

  const timestampOrdinals = new Map<string, number>();
  return rows.map(({ row, source, index: sourceIndex }, index) => {
    input.onSourceRow?.(index, source, sourceIndex);
    const timestampOrdinal = timestampOrdinals.get(row.t) ?? 0;
    timestampOrdinals.set(row.t, timestampOrdinal + 1);
    return {
      ...row,
      tl: index,
      transcriptIdentity: {
        ...row.transcriptIdentity,
        timestamp: row.t,
        timestampOrdinal,
      },
    };
  });
}

export function projectAgentSessionTurnItems(
  input: TurnProjectionInput
): TurnItem[] {
  const agentActor: TurnActor = {
    name: input.primaryModel,
    sessionId: input.sessionId,
    human: null,
    color: AGENT_ACTOR_COLOR_TOKEN,
    harness: input.harness,
  };
  const humanActor: TurnActor = {
    name: input.humanActor.name,
    sessionId: input.sessionId,
    human: input.humanActor.name,
    color: input.humanActor.color,
  };
  const actors: TurnProjectionActors = {
    agent: agentActor,
    human: humanActor,
  };

  const timeline = input.timeline.filter(
    (event) => !isTurnBoundaryMarker(event)
  );

  const eventItems: TurnItem[] = [];
  let turnBreak = false;
  for (let index = 0; index < timeline.length; index++) {
    const event = timeline[index]!;
    if (event.isTurnDuration) {
      turnBreak = true;
      continue;
    }
    let item: TurnItem;
    if (isToolLikeTimelineEvent(event)) {
      const toolsTurn = buildToolsTurn(
        timeline,
        index,
        agentActor,
        input.toolGroupBreaks
      );
      item = toolsTurn.item;
      index = toolsTurn.endIndex;
    } else {
      item = buildTimelineEventTurnItem(event, index, actors);
    }
    eventItems.push(turnBreak ? markTurnStart(item) : item);
    turnBreak = false;
  }

  const subagentSpans: SubagentCostSpan[] = [];
  const subagentItems = input.agents
    .filter(isSubagent)
    .map((agent, index): TurnItem => {
      const t = firstNonNull(agent.startedAt, agent.updatedAt, agent.endedAt);
      const tMs = t ? Date.parse(t) : Number.NaN;
      const startMs = Number.isFinite(tMs) ? tMs : 0;
      const item: Extract<TurnItem, { type: "subagent" }> = {
        type: "subagent",
        _row: input.timeline.length + index,
        t: t ?? new Date(0).toISOString(),
        tMs: startMs,
        cum: 0,
        actor: agentActor,
        sub: agent.name,
        subagentType: agent.subagentType ?? null,
        status: agent.status,
        model: input.primaryModel,
        duration: formatAgentDuration(
          agent,
          input.events,
          input.eventsTruncated
        ),
        tokens: null,
        cost: null,
        body: buildSubagentBody(agent, input.events),
        transcriptIdentity: agentTranscriptIdentity(agent, t, index),
      };
      const endMs = resolveAgentEndMs(agent, input.events);
      subagentSpans.push({
        externalAgentId: agent.externalAgentId ?? null,
        startMs,
        endMs: Number.isFinite(endMs) && endMs >= startMs ? endMs : startMs,
        item,
      });
      return item;
    });

  const sorted = [...eventItems, ...subagentItems].sort((left, right) => {
    const byTime = getTurnItemTime(left) - getTurnItemTime(right);
    if (byTime !== 0) {
      return byTime;
    }
    return getTurnItemRow(left) - getTurnItemRow(right);
  });

  attributeTokenEventCosts(sorted, input.tokenEvents, subagentSpans);

  return sorted;
}

function metadataMessages(metadata: unknown): SessionMetadataMessage[] {
  const metadataRecord = asRecord(metadata);
  const commandTurnIds = commandTurnIdsByTimestamp(metadataRecord);
  const rawMessages = Array.isArray(metadataRecord?.messages)
    ? metadataRecord.messages
    : [];
  return rawMessages.flatMap((raw, sourceIndex): SessionMetadataMessage[] => {
    const message = asRecord(raw);
    const role = messageRole(message?.role);
    const timestamp = stringValue(message?.timestamp);
    if (!(role && timestamp)) {
      return [];
    }
    const associatedCommandTurnId =
      role === "human" ? commandTurnIds.get(timestamp)?.shift() : undefined;
    return [
      {
        sourceIndex,
        role,
        timestamp,
        text: stringValue(message?.text),
        model: stringValue(message?.model),
        isThinking: Boolean(message?.isThinking),
        userTurnId: stringValue(message?.userTurnId) ?? associatedCommandTurnId,
      },
    ];
  });
}

function commandTurnIdsByTimestamp(
  metadata: Record<string, unknown> | null
): Map<string, string[]> {
  const byTimestamp = new Map<string, string[]>();
  const commands = metadata?.slashCommands;
  if (!Array.isArray(commands)) {
    return byTimestamp;
  }
  for (const [index, raw] of commands.entries()) {
    const command = asRecord(raw);
    const name = stringValue(command?.name);
    const timestamp = stringValue(command?.timestamp);
    if (!(name && timestamp)) {
      continue;
    }
    const turnId = commandUserTurnId(
      {
        name,
        timestamp,
        userTurnId: stringValue(command?.userTurnId),
        normalizedName: stringValue(command?.normalizedName),
      },
      index
    );
    const existing = byTimestamp.get(timestamp);
    if (existing) {
      if (!existing.includes(turnId)) {
        existing.push(turnId);
      }
    } else {
      byTimestamp.set(timestamp, [turnId]);
    }
  }
  return byTimestamp;
}

function messageToTimelineEvent(
  message: SessionMetadataMessage
): SessionTimelineEvent {
  const isThinking =
    message.role === "assistant" && Boolean(message.isThinking);
  return {
    t: message.timestamp,
    tMs: Date.parse(message.timestamp),
    kind: messageTimelineKind(message.role),
    who: message.role === "human" ? "human" : undefined,
    title: isThinking ? "Reasoning" : (message.model ?? message.role),
    detail: message.text ?? undefined,
    model:
      message.role === "assistant" ? (message.model ?? undefined) : undefined,
    isThinking: isThinking || undefined,
    transcriptIdentity: {
      ...(message.userTurnId ? { userTurnId: message.userTurnId } : {}),
      timestamp: message.timestamp,
    },
  };
}

function messageTimelineKind(
  role: SessionMetadataMessage["role"]
): SessionTimelineEvent["kind"] {
  if (role === "human") {
    return "human";
  }
  if (role === "assistant") {
    return "say";
  }
  return "event";
}

function eventToTimelineEvent(
  event: SyncedAgentSessionEvent
): SessionTimelineEvent {
  return {
    t: event.createdAt,
    tMs: Date.parse(event.createdAt),
    kind: eventKindToTimelineKind(event),
    title: event.toolName ?? event.eventType,
    detail: timelineEventDetail(event),
    err: eventIndicatesToolError(event) || undefined,
    git: event.eventType.toLowerCase().includes("git") || undefined,
    isBoundary: isTurnBoundaryHookType(event.eventType) || undefined,
    isTurnDuration: isTurnDurationEventType(event.eventType) || undefined,
    transcriptIdentity: {
      eventId: event.externalEventId,
      ...(event.providerToolUseId
        ? { providerToolUseId: event.providerToolUseId }
        : {}),
      ...(event.agentExternalId
        ? { externalAgentId: event.agentExternalId }
        : {}),
      timestamp: event.createdAt,
    },
    ...(event.toolName ? { toolCallId: event.externalEventId } : {}),
    ...(event.toolName ? toolCallDetailFields(event) : {}),
  };
}

function eventKindToTimelineKind(
  event: SyncedAgentSessionEvent
): SessionTimelineEvent["kind"] {
  const eventType = event.eventType.toLowerCase();
  if (event.toolName) {
    return "tool";
  }
  if (eventType.includes("human") || eventType.includes("prompt")) {
    return "human";
  }
  if (eventType.includes("result")) {
    return "result";
  }
  if (eventType.includes("mcp")) {
    return "mcp";
  }
  if (eventType.includes("edit")) {
    return "edit";
  }
  return "event";
}

function timelineEventDetail(
  event: SyncedAgentSessionEvent
): string | undefined {
  if (event.summary) {
    return event.summary;
  }
  const data = asRecord(event.data);
  if (!data) {
    return undefined;
  }
  const toolInput = asRecord(data.tool_input);
  const toolResponse = asRecord(data.tool_response);
  const parts = [
    stringValue(
      data.file_path ??
        data.filePath ??
        toolInput?.file_path ??
        toolInput?.filePath
    ),
    stringValue(data.path ?? toolInput?.path),
    commandDetail(data, toolInput),
    stringValue(data.skillName ?? toolInput?.skillName),
    stringValue(data.mcpServer ?? toolInput?.mcpServer),
    stringValue(data.mcpMethod ?? toolInput?.mcpMethod),
    statusDetail(data, toolResponse),
    durationDetail(data, toolResponse),
  ].filter(Boolean);
  const diffDelta = asRecord(data.diffDelta);
  const add = numberValue(diffDelta?.add);
  const del = numberValue(diffDelta?.del);
  if (add || del) {
    parts.push(`+${add}/-${del}`);
  }
  const detail = parts.length > 0 ? parts.join(" · ") : undefined;
  return truncateDetail(detail);
}

function buildTimelineEventTurnItem(
  event: SessionTimelineEvent,
  index: number,
  actors: TurnProjectionActors
): TurnItem {
  const tMs = event.tMs ?? Date.parse(event.t);
  const row = event.tl ?? index;
  if (event.kind === "human") {
    return {
      type: "prompt",
      _row: row,
      t: event.t,
      tMs,
      cum: 0,
      actor: actors.human,
      text: event.detail ?? "",
      transcriptIdentity: event.transcriptIdentity,
    };
  }
  if (event.kind === "say") {
    return {
      type: "say",
      _row: row,
      t: event.t,
      tMs,
      cum: 0,
      actor: actors.agent,
      text: event.detail ?? "",
      model: event.model ?? undefined,
      isThinking: event.isThinking,
      transcriptIdentity: event.transcriptIdentity,
    };
  }
  return {
    type: "event",
    _row: row,
    t: event.t,
    tMs,
    dot: toTimelineDot(event),
    text: event.detail ?? event.title ?? event.kind,
    transcriptIdentity: event.transcriptIdentity,
  };
}

function buildToolsTurn(
  timeline: readonly SessionTimelineEvent[],
  startIndex: number,
  actor: TurnActor,
  breaks?: ReadonlySet<number>
): { item: ToolsTurnItem; endIndex: number } {
  const first = timeline[startIndex]!;
  const run: SessionTimelineEvent[] = [first];
  let endIndex = startIndex;
  while (
    timeline[endIndex + 1] &&
    !breaks?.has(timeline[endIndex + 1]!.tl ?? endIndex + 1) &&
    isToolLikeTimelineEvent(timeline[endIndex + 1]!)
  ) {
    endIndex += 1;
    run.push(timeline[endIndex]!);
  }
  const items = run.map((toolEvent, runIndex) => ({
    label: toolEvent.title ?? toolEvent.kind,
    detail: toolEvent.detail ?? "",
    err: Boolean(toolEvent.err),
    ...toolItemDetailFrom(toolEvent, `${first.tl ?? startIndex}-${runIndex}`),
    transcriptIdentity: toolEvent.transcriptIdentity,
  }));
  const cats = countToolCats(items.map((item) => item.label));
  const failN = items.filter((item) => item.err).length;
  const last = run.at(-1) ?? first;
  const item: ToolsTurnItem = {
    type: "tools",
    _row: first.tl ?? startIndex,
    t: first.t,
    tMs: first.tMs ?? Date.parse(first.t),
    endMs: last.tMs ?? Date.parse(last.t),
    cum: 0,
    actor,
    summary: summarizeToolRun(cats, items.length),
    items,
    hasFail: failN > 0,
    failN,
    defaultOpen: failN > 0 || undefined,
    cats,
    transcriptIdentity: first.transcriptIdentity,
  };
  return { item, endIndex };
}

function toolItemDetailFrom(
  event: SessionTimelineEvent,
  fallbackId: string
): Partial<Pick<ToolItemDetail, keyof ToolItemDetail>> {
  const detail: Partial<ToolItemDetail> = {};
  if (event.toolInput !== undefined) {
    detail.input = event.toolInput;
    if (event.toolInputTruncated) {
      detail.inputTruncated = true;
    }
  }
  if (event.toolOutput !== undefined) {
    detail.output = event.toolOutput;
    if (event.toolOutputTruncated) {
      detail.outputTruncated = true;
    }
  }
  if (typeof event.toolDurationMs === "number") {
    detail.durationMs = event.toolDurationMs;
  }
  if (event.toolStatus) {
    detail.status = event.toolStatus;
  }
  detail.callId = event.toolCallId ?? fallbackId;
  const hasInlineDetail =
    detail.input !== undefined ||
    detail.output !== undefined ||
    detail.durationMs !== undefined ||
    detail.status !== undefined;
  if (hasInlineDetail) {
    detail.id = fallbackId;
  }
  if (event.toolDetailState) {
    detail.detailState = event.toolDetailState;
    return detail;
  }
  if (hasInlineDetail) {
    detail.detailState = resolveToolCallDetailState(detail);
    return detail;
  }
  detail.detailState = "malformed";
  return detail;
}

type ToolItemDetail = Required<
  Pick<
    ToolItem,
    | "id"
    | "callId"
    | "detailState"
    | "input"
    | "inputTruncated"
    | "output"
    | "outputTruncated"
    | "durationMs"
    | "status"
  >
>;

function isToolLikeTimelineEvent(event: SessionTimelineEvent): boolean {
  return (
    event.kind === "tool" ||
    event.kind === "edit" ||
    event.kind === "mcp" ||
    event.kind === "slash"
  );
}

function isTurnBoundaryMarker(event: SessionTimelineEvent): boolean {
  return event.isBoundary === true;
}

function countToolCats(labels: readonly string[]): {
  bash?: number;
  read?: number;
  tool?: number;
} {
  const cats: { bash?: number; read?: number; tool?: number } = {};
  for (const label of labels) {
    const normalized = label.toLowerCase();
    if (normalized.includes("bash") || normalized.includes("shell")) {
      cats.bash = (cats.bash ?? 0) + 1;
    } else if (normalized.includes("read")) {
      cats.read = (cats.read ?? 0) + 1;
    } else {
      cats.tool = (cats.tool ?? 0) + 1;
    }
  }
  return cats;
}

function summarizeToolRun(
  cats: { bash?: number; read?: number; tool?: number },
  total: number
): string {
  const segments = [`Ran ${total} ${total === 1 ? "tool" : "tools"}`];
  if (cats.bash) {
    segments.push(`${cats.bash} bash`);
  }
  if (cats.read) {
    segments.push(`${cats.read} read`);
  }
  if (cats.tool) {
    segments.push(`${cats.tool} tool`);
  }
  return segments.join(" · ");
}

function safeTimelineMs(event: SessionTimelineEvent): number {
  const value = event.tMs ?? Date.parse(event.t);
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function timelineKindOrder(kind: SessionTimelineEvent["kind"]): number {
  switch (kind) {
    case "human":
      return 0;
    case "say":
      return 1;
    case "tool":
    case "edit":
    case "mcp":
    case "slash":
      return 2;
    default:
      return 3;
  }
}

function toTimelineDot(event: SessionTimelineEvent): "b" | "g" | "r" {
  if (event.err) {
    return "r";
  }
  if (event.git) {
    return "g";
  }
  return "b";
}

function isSubagent(agent: SyncedAgentSessionAgent): boolean {
  return (
    Boolean(agent.subagentType) || agent.type.toLowerCase().includes("subagent")
  );
}

function formatAgentDuration(
  agent: SyncedAgentSessionAgent,
  events: readonly SyncedAgentSessionEvent[],
  eventsTruncated?: true
): string | null {
  if (!agent.startedAt) {
    return null;
  }
  if (eventsTruncated && !agent.endedAt) {
    return null;
  }
  const startMs = Date.parse(agent.startedAt);
  const endMs = resolveAgentEndMs(agent, events);
  if (
    !(Number.isFinite(startMs) && Number.isFinite(endMs)) ||
    endMs < startMs
  ) {
    return null;
  }
  return formatDurationMs(endMs - startMs);
}

function resolveAgentEndMs(
  agent: SyncedAgentSessionAgent,
  events: readonly SyncedAgentSessionEvent[]
): number {
  return resolveActivityEndMs({
    endedAt: agent.endedAt,
    updatedAt: agent.updatedAt,
    activityTimestamps: agentEventTimestamps(agent, events),
  });
}

function* agentEventTimestamps(
  agent: SyncedAgentSessionAgent,
  events: readonly SyncedAgentSessionEvent[]
): Generator<string> {
  for (const event of events) {
    if (event.agentExternalId === agent.externalAgentId) {
      yield event.createdAt;
    }
  }
}

function buildSubagentBody(
  agent: SyncedAgentSessionAgent,
  events: readonly SyncedAgentSessionEvent[]
): SubagentBodyLine[] {
  const body: SubagentBodyLine[] = [];

  if (agent.task) {
    body.push({ kind: "task", text: agent.task });
  }
  if (agent.currentTool) {
    body.push({ kind: "tool", text: agent.currentTool });
  }

  for (const event of events) {
    if (event.agentExternalId !== agent.externalAgentId) {
      continue;
    }
    body.push({
      kind: event.toolName ? "tool" : "event",
      text: event.toolName ?? event.eventType,
      t: event.createdAt,
      err: eventIndicatesToolError(event) || undefined,
    });
  }

  body.push({
    kind: "status",
    text: agent.status,
    t:
      firstNonNull(agent.endedAt, agent.updatedAt, agent.startedAt) ??
      undefined,
    err: agent.status.toLowerCase().includes("fail") || undefined,
  });

  return body;
}

function truncateDetail(value: string | undefined): string | undefined {
  if (!value || value.length <= TOOL_DETAIL_TEXT_LIMIT) {
    return value;
  }
  return `${value.slice(0, TOOL_DETAIL_TEXT_LIMIT - 3)}...`;
}

function messageRole(value: unknown): SessionMetadataMessage["role"] | null {
  return value === "human" || value === "assistant" || value === "system"
    ? value
    : null;
}

function agentTranscriptIdentity(
  agent: SyncedAgentSessionAgent,
  timestamp: string | null,
  timestampOrdinal: number
): TranscriptTurnIdentity {
  return {
    ...(agent.id ? { agentId: agent.id } : {}),
    externalAgentId: agent.externalAgentId,
    ...(timestamp ? { timestamp, timestampOrdinal } : {}),
  };
}

export function projectAgentSessionTurnItemsFromEvents(
  input: Omit<TurnProjectionInput, "timeline"> & TimelineProjectionInput
): TurnItem[] {
  const { metadata, onSourceRow, ...turnInput } = input;
  return projectAgentSessionTurnItems({
    ...turnInput,
    timeline: projectAgentSessionTimelineEvents(input.events, {
      metadata,
      onSourceRow,
    }),
  });
}

function markTurnStart(item: TurnItem): TurnItem {
  return item.type === "say" || item.type === "tools"
    ? { ...item, turnStart: true }
    : item;
}

/**
 * Every timestamp `projectAgentSessionTurnItemsFromEvents` can stamp on a turn
 * item, as a superset: timeline rows, each sub-agent time the item may fall back
 * to, and 0 (its unparsable fallback). Token cost attribution compares an event
 * only against item timestamps, so token events summed between consecutive
 * breakpoints attribute exactly as the individual events would.
 */
export function turnItemCostBreakpointsMs(
  input: Pick<TurnProjectionInput, "events" | "agents"> &
    TimelineProjectionInput
): number[] {
  const breakpoints = new Set<number>([0]);
  for (const row of projectAgentSessionTimelineEvents(input.events, {
    metadata: input.metadata,
  })) {
    addFiniteMs(breakpoints, row.tMs ?? Date.parse(row.t));
  }
  for (const agent of input.agents) {
    for (const time of [agent.startedAt, agent.updatedAt, agent.endedAt]) {
      if (time) {
        addFiniteMs(breakpoints, Date.parse(time));
      }
    }
  }
  return [...breakpoints].sort((left, right) => left - right);
}

function addFiniteMs(target: Set<number>, ms: number): void {
  if (Number.isFinite(ms)) {
    target.add(ms);
  }
}
