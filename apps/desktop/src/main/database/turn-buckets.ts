import { collectLegacyAgentTurnUnits } from "@repo/lib/agent-sessions/agent-turn-timestamps";
import { collectHumanTurnUnits } from "@repo/lib/agent-sessions/human-turn-timestamps";
import { isHeadlessSession } from "@repo/lib/session-trace/headless";
import { readZoneLessAsUtc, toCanonicalIso, validIso } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";

export type TurnKind = "human" | "agent";

export type SessionTurnBucketRow = {
  sessionId: string;
  ts: string;
  turnKind: TurnKind;
  turnCount: number;
};

const ISO_ZONED_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

const OFFSET_BEARING_INSTANT_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?[+-]\d{2}:\d{2}$/;

function isUnambiguousInstant(value: string): boolean {
  return ISO_ZONED_RE.test(value) || ISO_DATE_ONLY_RE.test(value);
}

const CALENDAR_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function namesARealCalendarDay(value: string): boolean {
  const match = CALENDAR_DAY_RE.exec(value);
  if (!match) {
    return false;
  }
  const [, year, month, day] = match;
  if (Number(year) === 0) {
    return false;
  }
  const probe = new Date(0);
  probe.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  return (
    probe.getUTCFullYear() === Number(year) &&
    probe.getUTCMonth() === Number(month) - 1 &&
    probe.getUTCDate() === Number(day)
  );
}

function toLegacyAgentInstant(value: string): string | null {
  if (OFFSET_BEARING_INSTANT_RE.test(value)) {
    return null;
  }
  const readable = readZoneLessAsUtc(value);
  if (!(isUnambiguousInstant(readable) && validIso(readable))) {
    return null;
  }
  if (!namesARealCalendarDay(readable)) {
    return null;
  }
  return toCanonicalIso(readable);
}

export function deriveSessionTurnBuckets(
  sessionId: string,
  metadataText: string | null,
  hasTokenEvents: boolean
): SessionTurnBucketRow[] {
  if (!metadataText) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(metadataText);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null) {
    return [];
  }
  const meta = parsed as {
    entrypoint?: unknown;
    permissionMode?: unknown;
    messages?: unknown;
    tokenSeries?: unknown;
  };
  const headless = isHeadlessSession({
    entrypoint: typeof meta.entrypoint === "string" ? meta.entrypoint : null,
    permissionMode:
      typeof meta.permissionMode === "string" ? meta.permissionMode : null,
  });
  const counts = new Map<string, SessionTurnBucketRow>();
  const add = (ts: string, turnKind: TurnKind): void => {
    const key = `${ts}\0${turnKind}`;
    const existing = counts.get(key);
    if (existing) {
      existing.turnCount += 1;
    } else {
      counts.set(key, { sessionId, ts, turnKind, turnCount: 1 });
    }
  };

  collectHumanUnits(meta.messages, headless, add);
  if (hasTokenEvents) {
    collectAgentUnits(meta.tokenSeries, add);
  } else {
    collectLegacyAgentMessageUnits(meta.messages, headless, add);
  }

  return [...counts.values()];
}

function collectHumanUnits(
  messages: unknown,
  headless: boolean,
  add: (ts: string, turnKind: TurnKind) => void
): void {
  for (const ts of collectHumanTurnUnits(messages, headless)) {
    add(ts, "human");
  }
}

function collectAgentUnits(
  tokenSeries: unknown,
  add: (ts: string, turnKind: TurnKind) => void
): void {
  if (!Array.isArray(tokenSeries)) {
    return;
  }
  for (const el of tokenSeries) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      continue;
    }
    const { timestamp } = el as {
      timestamp?: unknown;
    };
    if (typeof timestamp !== "string") {
      continue;
    }
    if (!(isUnambiguousInstant(timestamp) && validIso(timestamp))) {
      continue;
    }
    add(toCanonicalIso(timestamp), "agent");
  }
}

function collectLegacyAgentMessageUnits(
  messages: unknown,
  headless: boolean,
  add: (ts: string, turnKind: TurnKind) => void
): void {
  for (const timestamp of collectLegacyAgentTurnUnits(messages, headless)) {
    const instant = toLegacyAgentInstant(timestamp);
    if (instant === null) {
      continue;
    }
    add(instant, "agent");
  }
}

export async function rebuildSessionTurnBuckets(
  tx: Prisma.TransactionClient,
  sessionIds: string[]
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  await tx.$executeRawUnsafe(
    `DELETE FROM session_turn_bucket WHERE session_id IN (${placeholders})`,
    ...sessionIds
  );
  const rows = await tx.$queryRawUnsafe<
    { id: string; metadata: string | null }[]
  >(
    `SELECT id, metadata FROM sessions WHERE id IN (${placeholders})`,
    ...sessionIds
  );
  const withTokenEvents = await tx.$queryRawUnsafe<{ session_id: string }[]>(
    `SELECT DISTINCT session_id FROM token_events WHERE session_id IN (${placeholders})`,
    ...sessionIds
  );
  const tokenEventSessions = new Set(
    withTokenEvents.map((row) => row.session_id)
  );
  const bucketRows = rows.flatMap((row) =>
    deriveSessionTurnBuckets(
      row.id,
      row.metadata,
      tokenEventSessions.has(row.id)
    )
  );
  if (bucketRows.length === 0) {
    return;
  }
  const INSERT_ROW_CHUNK = 200;
  for (let i = 0; i < bucketRows.length; i += INSERT_ROW_CHUNK) {
    const slice = bucketRows.slice(i, i + INSERT_ROW_CHUNK);
    const valuesSql = slice
      .map((_, j) => {
        const p = j * 4;
        return `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4})`;
      })
      .join(", ");
    const params = slice.flatMap((r) => [
      r.sessionId,
      r.ts,
      r.turnKind,
      r.turnCount,
    ]);
    await tx.$executeRawUnsafe(
      `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count) VALUES ${valuesSql}`,
      ...params
    );
  }
}
