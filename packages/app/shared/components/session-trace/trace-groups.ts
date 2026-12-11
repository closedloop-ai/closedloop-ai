import type {
  TranscriptTurnIdentity,
  TurnActor,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { classifyTraceExtentRejection } from "@repo/lib/branches/merged-trace";
import type { ReactNode } from "react";
import type { TraceEventGroup } from "./trace-event-row";
import { formatTraceTimestamp } from "./trace-row-utils";

export type SessionTraceItem = TurnItem & {
  flag?: {
    reason?: string | null;
  } | null;
};

type TraceMessageSide = "agent" | "human";

type TraceMessageItem = Extract<
  SessionTraceItem,
  { type: "prompt" | "say" | "tools" | "subagent" }
>;

export type TraceMessageSegment =
  | {
      type: "text";
      text: string;
      row: number;
      traceId: string;
      turnId: string;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | { type: "tools"; item: Extract<TurnItem, { type: "tools" }> }
  | { type: "subagent"; item: Extract<TurnItem, { type: "subagent" }> };

export type SessionTraceInlineNotice = {
  lineNumber: number;
  beforeRow: number | null;
  content: ReactNode;
};

export type TraceGroup =
  | {
      kind: "msg";
      side: TraceMessageSide;
      sessionId?: string | null;
      actor: TurnActor;
      startLabel?: string | null;
      startMs?: number | null;
      endMs?: number | null;
      cumulativeCost?: number | null;
      costDelta?: number;
      model?: string | null;
      row: number;
      flagReason?: string | null;
      segments: TraceMessageSegment[];
    }
  | {
      kind: "reason";
      actor: TurnActor;
      sessionId?: string | null;
      startLabel?: string | null;
      startMs?: number | null;
      model?: string | null;
      row: number;
      traceId: string;
      turnId: string;
      text: string;
      transcriptIdentity?: TranscriptTurnIdentity;
    }
  | { kind: "inlineNotice"; notice: SessionTraceInlineNotice }
  | TraceEventGroup
  | {
      kind: "idle";
      gapMs: number;
      ordinal: number;
    }
  | {
      kind: "end";
      item: Extract<TurnItem, { type: "end" }>;
    };

type TraceSayItem = Extract<SessionTraceItem, { type: "say" }>;

export function buildTraceGroups(
  items: readonly SessionTraceItem[]
): TraceGroup[] {
  return collectTraceGroups(items, false);
}

export function buildTraceGroupsWithIdleRows(
  items: readonly SessionTraceItem[],
  notices: readonly SessionTraceInlineNotice[] = []
): TraceGroup[] {
  return collectTraceGroups(items, true, notices);
}

function collectTraceGroups(
  items: readonly SessionTraceItem[],
  idleRows: boolean,
  notices: readonly SessionTraceInlineNotice[] = []
): TraceGroup[] {
  const groups: TraceGroup[] = [];
  let current: Extract<TraceGroup, { kind: "msg" }> | null = null;
  let idleOrdinal = 0;
  const inlineGroups = groupNoticesByRow(notices);

  for (const item of retainedTraceItems(items, idleRows)) {
    const before = "_row" in item ? inlineGroups.get(item._row) : undefined;
    if (before) {
      current = flushTraceMessageGroup(groups, current);
      groups.push(...before);
    }
    if (item.type === "idle") {
      current = flushTraceMessageGroup(groups, current);
      groups.push({ kind: "idle", gapMs: item.gap, ordinal: idleOrdinal });
      idleOrdinal += 1;
      continue;
    }
    if (item.type === "event") {
      current = flushTraceMessageGroup(groups, current);
      groups.push({
        kind: "event",
        item,
        row: item._row,
      });
      continue;
    }
    if (item.type === "end") {
      current = flushTraceMessageGroup(groups, current);
      groups.push({ kind: "end", item });
      continue;
    }

    if (isBlankTextItem(item)) {
      continue;
    }

    if (item.type === "say" && item.isThinking) {
      current = flushTraceMessageGroup(groups, current);
      groups.push(createTraceReasonGroup(item));
      continue;
    }

    if (canAppendTraceItem(current, item)) {
      current = appendTraceItem(current, item);
      continue;
    }

    current = flushTraceMessageGroup(groups, current);
    current = createTraceMessageGroup(item);
  }
  flushTraceMessageGroup(groups, current);
  groups.push(...(inlineGroups.get(null) ?? []));
  return groups;
}

function retainedTraceItems(
  items: readonly SessionTraceItem[],
  idleRows: boolean
): RetainedTraceItem[] {
  return items.filter(
    (item): item is RetainedTraceItem =>
      Boolean(item) &&
      item.type !== "sessionstart" &&
      (idleRows || item.type !== "idle")
  );
}

type RetainedTraceItem = Exclude<SessionTraceItem, { type: "sessionstart" }>;

function flushTraceMessageGroup(
  groups: TraceGroup[],
  group: Extract<TraceGroup, { kind: "msg" }> | null
): null {
  if (group) {
    groups.push(group);
  }
  return null;
}

function canAppendTraceItem(
  group: Extract<TraceGroup, { kind: "msg" }> | null,
  item: TraceMessageItem
): group is Extract<TraceGroup, { kind: "msg" }> {
  return (
    group !== null &&
    group.side === getMessageSide(item) &&
    group.sessionId === item.actor.sessionId &&
    !("turnStart" in item && item.turnStart)
  );
}

function appendTraceItem(
  group: Extract<TraceGroup, { kind: "msg" }>,
  item: TraceMessageItem
): Extract<TraceGroup, { kind: "msg" }> {
  return {
    ...group,
    cumulativeCost: item.cum,
    costDelta:
      group.costDelta !== undefined || item.costDelta !== undefined
        ? (group.costDelta ?? 0) + (item.costDelta ?? 0)
        : undefined,
    endMs: maxMaybe(group.endMs, getSegmentEndMs(item)),
    flagReason: group.flagReason ?? item.flag?.reason ?? null,
    model: getItemModel(item) ?? group.model ?? null,
    segments: [...group.segments, toMessageSegment(item)],
  };
}

function createTraceMessageGroup(
  item: TraceMessageItem
): Extract<TraceGroup, { kind: "msg" }> {
  return {
    kind: "msg",
    side: getMessageSide(item),
    sessionId: item.actor.sessionId,
    actor: item.actor,
    startLabel: formatTraceTimestamp(item.t),
    startMs: item.tMs,
    endMs: getSegmentEndMs(item),
    cumulativeCost: item.cum,
    costDelta: item.costDelta,
    model: getItemModel(item),
    row: item._row,
    flagReason: item.flag?.reason ?? null,
    segments: [toMessageSegment(item)],
  };
}

function createTraceReasonGroup(
  item: TraceSayItem
): Extract<TraceGroup, { kind: "reason" }> {
  const identity = getTraceItemIdentity(item, item.text);
  return {
    kind: "reason",
    actor: item.actor,
    sessionId: item.actor.sessionId,
    startLabel: formatTraceTimestamp(item.t),
    startMs: item.tMs,
    model: item.model ?? null,
    row: item._row,
    traceId: identity.traceId,
    turnId: identity.turnId,
    text: item.text,
    transcriptIdentity: item.transcriptIdentity,
  };
}

function getItemModel(item: TraceMessageItem): string | null {
  return item.type === "say" ? (item.model ?? null) : null;
}

function isBlankTextItem(item: TraceMessageItem): boolean {
  return (
    (item.type === "prompt" || item.type === "say") &&
    item.text.trim().length === 0
  );
}

function getMessageSide(item: TraceMessageItem): TraceMessageSide {
  if (item.type === "prompt") {
    return "human";
  }
  return "agent";
}

function toMessageSegment(item: TraceMessageItem): TraceMessageSegment {
  if (item.type === "tools") {
    return { type: "tools", item };
  }
  if (item.type === "subagent") {
    return { type: "subagent", item };
  }
  return {
    type: "text",
    text: item.text,
    row: item._row,
    ...getTraceItemIdentity(item, item.text),
    transcriptIdentity: item.transcriptIdentity,
  };
}

function getTraceItemIdentity(
  item: TraceMessageItem,
  text: string
): { traceId: string; turnId: string } {
  const sessionId = item.actor.sessionId || "unknown-session";
  const base = [
    sessionId,
    item._row,
    item.type,
    item.t,
    item.tMs,
    item.actor.name ?? "",
    item.actor.human ?? "",
    text,
  ].join("\u001f");
  return {
    traceId: `trace:${sessionId}:${item._row}`,
    turnId: `turn:${stableTraceHash(base)}`,
  };
}

function stableTraceHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33 + value.charCodeAt(index)) % 4_294_967_291;
  }
  return hash.toString(36);
}

function getSegmentEndMs(item: TraceMessageItem): number | null {
  if (item.type === "tools") {
    return classifyTraceExtentRejection(item.endMs, item.tMs) === null
      ? item.endMs
      : item.tMs;
  }
  return item.tMs;
}

function maxMaybe(
  left: number | null | undefined,
  right: number | null | undefined
): number | null {
  if (left == null) {
    return right ?? null;
  }
  if (right == null) {
    return left;
  }
  return Math.max(left, right);
}

function groupNoticesByRow(notices: readonly SessionTraceInlineNotice[]) {
  const groups = new Map<number | null, TraceGroup[]>();
  for (const notice of notices) {
    let row = groups.get(notice.beforeRow);
    if (!row) {
      row = [];
      groups.set(notice.beforeRow, row);
    }
    row.push({ kind: "inlineNotice", notice });
  }
  return groups;
}
