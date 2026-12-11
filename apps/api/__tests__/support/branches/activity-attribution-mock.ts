import type { Mock } from "vitest";
import {
  BRANCH_SPAN_SPEND_STATEMENT_MARKER,
  SpendRowKind,
} from "@/app/branches/branch-read-service/activity-segments";

export type ActivityAttributionEventInput = {
  agentSessionId: string;
  eventCreatedAt: Date | null;
  externalEventId?: string;
  estimatedCost?: { toString(): string } | string | number | null;
  inputTokens?: number | bigint;
  outputTokens?: number | bigint;
  cacheReadTokens?: number | bigint;
  cacheWriteTokens?: number | bigint;
};

const seededEvents = new WeakMap<object, ActivityAttributionEventInput[]>();

type SpanFixtureSource = {
  agentSessionActivitySegment: { findMany: Mock };
};

type SpanFixture = {
  agentSessionId: string;
  phase: string;
  startMs: number | bigint;
  endMs: number | bigint;
  confidence: number;
};

export function isActivityAttributionStatement(sql: string): boolean {
  return sql.includes(BRANCH_SPAN_SPEND_STATEMENT_MARKER);
}

export async function activityAttributionAnswer(
  mockDb: SpanFixtureSource,
  boundValues: unknown[],
  events: ActivityAttributionEventInput[] = seededEvents.get(mockDb) ?? []
): Promise<Record<string, unknown>[]> {
  const wanted = new Set<string>();
  for (const value of boundValues) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === "string") {
        wanted.add(item);
      }
    }
  }
  const spans =
    ((await mockDb.agentSessionActivitySegment.findMany.getMockImplementation()?.(
      { where: { agentSessionId: { in: [...wanted] } } }
    )) ?? []) as SpanFixture[];
  return [
    ...toActivityAttributionRows(
      events.filter((event) => wanted.has(event.agentSessionId))
    ),
    ...spans
      .filter((span) => wanted.has(span.agentSessionId))
      .map((span) => ({
        rowKind: SpendRowKind.Span,
        agentSessionId: span.agentSessionId,
        phase: span.phase,
        startMs: Number(span.startMs),
        endMs: Number(span.endMs),
        confidence: span.confidence,
      })),
  ];
}

export function mockActivityAttributionEvents(
  mockDb: object,
  events: ActivityAttributionEventInput[]
): void {
  seededEvents.set(mockDb, events);
}

function toActivityAttributionRows(
  events: ActivityAttributionEventInput[]
): Record<string, unknown>[] {
  const rows = events.flatMap((event, index) => {
    const row = rawActivityAttributionRow(event, index);
    return row ? [row] : [];
  });
  return [
    ...rows,
    {
      rowKind: SpendRowKind.Census,
      agentSessionId: null,
      invalidEventCount: events.length - rows.length,
    },
  ];
}

function rawActivityAttributionRow(
  event: ActivityAttributionEventInput,
  index: number
): Record<string, unknown> | null {
  const tMs = event.eventCreatedAt?.getTime() ?? 0;
  const cost =
    event.estimatedCost == null ? 0 : Number(String(event.estimatedCost));
  const tokens = [
    Number(event.inputTokens ?? 0),
    Number(event.outputTokens ?? 0),
    Number(event.cacheReadTokens ?? 0),
    Number(event.cacheWriteTokens ?? 0),
  ];
  if (
    !(Number.isFinite(tMs) && Number.isFinite(cost) && cost >= 0) ||
    tokens.some((count) => !(count >= 0))
  ) {
    return null;
  }
  return {
    rowKind: SpendRowKind.Spend,
    agentSessionId: event.agentSessionId,
    spanKey: `mock-${index}`,
    identified: Boolean(event.externalEventId),
    tMs,
    costMicroCents: Math.round(cost * 1_000_000),
    inputTokens: tokens[0],
    outputTokens: tokens[1],
    cacheReadTokens: tokens[2],
    cacheWriteTokens: tokens[3],
  };
}

export function tokenEventStatements(
  mockDb: { $queryRaw: { mock: { calls: unknown[][] } } },
  render: (query: unknown) => string
): unknown[] {
  return mockDb.$queryRaw.mock.calls
    .map(([query]) => query)
    .filter((query) => isActivityAttributionStatement(render(query)));
}
