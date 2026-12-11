import type { TurnItem } from "@repo/api/src/types/agent-session";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";

export const MERGED_TRACE_IDLE_THRESHOLD_MS = 120_000;

export function parseSubagentCostUsd(value: string | null): number | null {
  if (value == null) {
    return null;
  }
  const parsed = Number.parseFloat(value.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function mapTurnItemToTrace(
  item: TurnItem,
  sessionId: string
): MergedTraceItem | null {
  switch (item.type) {
    case "prompt":
    case "say":
      return {
        type: item.type,
        sessionId,
        t: item.t,
        tMs: item.tMs,
        cumCostUsd: item.cum,
        actorName: item.actor.name,
        text: item.text,
      };
    case "tools":
      return {
        type: "tools",
        sessionId,
        t: item.t,
        tMs: item.tMs,
        endMs: item.endMs,
        summary: item.summary,
        hasFail: item.hasFail,
        failN: item.failN,
        items: item.items,
      };
    case "subagent":
      return {
        type: "subagent",
        sessionId,
        t: item.t,
        tMs: item.tMs,
        sub: item.sub,
        model: item.model,
        costUsd: parseSubagentCostUsd(item.cost),
        costDeltaUsd: item.costDelta ?? null,
        cumCostUsd: item.cum,
      };
    case "event":
      return {
        type: "event",
        sessionId,
        t: item.t,
        dot: item.dot,
        text: item.text,
        tag: item.tag,
      };
    case "end":
      return { type: "end", sessionId, text: item.text };
    default:
      return null;
  }
}

export type MergedTraceSessionInput = {
  sessionId: string;
  startedAt: string;
  actorName: string | null;
  harness: string | null;
  turnItems: readonly TurnItem[];
};

export function collectSessionTraceItems(session: MergedTraceSessionInput): {
  stamped: { ms: number; item: MergedTraceItem }[];
  tail: MergedTraceItem[];
  unstampedCount: number;
} {
  const stamped: { ms: number; item: MergedTraceItem }[] = [];
  const tail: MergedTraceItem[] = [];
  let unstampedCount = 0;

  const startMs = Date.parse(session.startedAt);
  if (!Number.isNaN(startMs)) {
    stamped.push({
      ms: startMs,
      item: {
        type: "sessionstart",
        sessionId: session.sessionId,
        t: session.startedAt,
        actor: { name: session.actorName, harness: session.harness },
      },
    });
  }

  for (const turn of session.turnItems) {
    const mapped = mapTurnItemToTrace(turn, session.sessionId);
    if (!mapped) {
      continue;
    }
    if (mapped.type === "end") {
      tail.push(mapped);
      continue;
    }
    const ms = Date.parse(mapped.t);
    if (Number.isNaN(ms)) {
      unstampedCount += 1;
      continue;
    }
    stamped.push({ ms, item: mapped });
  }
  return { stamped, tail, unstampedCount };
}

export function buildMergedTrace(
  sessions: readonly MergedTraceSessionInput[]
): MergedTraceItem[] {
  return buildMergedTraceWithDiscards(sessions).items;
}

export function buildMergedTraceWithDiscards(
  sessions: readonly MergedTraceSessionInput[]
): {
  items: MergedTraceItem[];
  unstampedCountBySession: Map<string, number>;
} {
  return mergeCollectedTraceSessions(
    sessions.map((session) => ({
      sessionId: session.sessionId,
      ...collectSessionTraceItems(session),
    }))
  );
}

export function mergeCollectedTraceSessions(
  sessions: readonly (ReturnType<typeof collectSessionTraceItems> & {
    sessionId: string;
  })[]
): {
  items: MergedTraceItem[];
  unstampedCountBySession: Map<string, number>;
} {
  const stamped: { ms: number; item: MergedTraceItem }[] = [];
  const tail: MergedTraceItem[] = [];
  const unstampedCountBySession = new Map<string, number>();
  for (const session of sessions) {
    const collected = session;
    stamped.push(...collected.stamped);
    tail.push(...collected.tail);
    if (collected.unstampedCount > 0) {
      unstampedCountBySession.set(
        session.sessionId,
        (unstampedCountBySession.get(session.sessionId) ?? 0) +
          collected.unstampedCount
      );
    }
  }
  stamped.sort((a, b) => a.ms - b.ms);

  const merged: MergedTraceItem[] = [];
  let activeUntilMs = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < stamped.length; i += 1) {
    const current = stamped[i];
    if (i > 0) {
      const gapMs = current.ms - activeUntilMs;
      if (gapMs >= MERGED_TRACE_IDLE_THRESHOLD_MS) {
        merged.push({
          type: "idle",
          sessionId: current.item.sessionId,
          t: new Date(activeUntilMs).toISOString(),
          gapMs,
        });
      }
    }
    activeUntilMs = Math.max(
      activeUntilMs,
      mergedTraceItemEndMs(current.item, current.ms)
    );
    merged.push(current.item);
  }
  merged.push(...tail);
  return { items: merged, unstampedCountBySession };
}

export function mergedTraceItemEndMs(
  item: MergedTraceItem,
  startMs: number
): number {
  if (item.type !== "tools") {
    return startMs;
  }
  const { endMs } = item;
  return classifyTraceExtentRejection(endMs, startMs) === null
    ? endMs
    : startMs;
}

export const MAX_TRACE_INSTANT_MS = 8_640_000_000_000_000;

export const TraceExtentRejection = {
  NotFinite: "not_finite",
  FractionalMs: "fractional_ms",
  Negative: "negative",
  BeyondRepresentableInstant: "beyond_representable_instant",
  BeforeStart: "before_start",
} as const;
export type TraceExtentRejection =
  (typeof TraceExtentRejection)[keyof typeof TraceExtentRejection];

export function classifyTraceExtentRejection(
  endMs: number,
  startMs: number
): TraceExtentRejection | null {
  if (!Number.isFinite(endMs)) {
    return TraceExtentRejection.NotFinite;
  }
  if (!Number.isInteger(endMs)) {
    return TraceExtentRejection.FractionalMs;
  }
  if (endMs < 0) {
    return TraceExtentRejection.Negative;
  }
  if (endMs > MAX_TRACE_INSTANT_MS) {
    return TraceExtentRejection.BeyondRepresentableInstant;
  }
  if (endMs < startMs) {
    return TraceExtentRejection.BeforeStart;
  }
  return null;
}

export type UntrustworthyTraceExtent = {
  sessionId: string;
  t: string;
  endMs: number;
  reason: TraceExtentRejection;
};

export function untrustworthyTraceExtents(
  items: readonly MergedTraceItem[]
): UntrustworthyTraceExtent[] {
  const refused: UntrustworthyTraceExtent[] = [];
  for (const item of items) {
    if (item.type !== "tools") {
      continue;
    }
    const startMs = Date.parse(item.t);
    if (Number.isNaN(startMs)) {
      continue;
    }
    const reason = classifyTraceExtentRejection(item.endMs, startMs);
    if (reason !== null) {
      refused.push({
        sessionId: item.sessionId,
        t: item.t,
        endMs: item.endMs,
        reason,
      });
    }
  }
  return refused;
}
