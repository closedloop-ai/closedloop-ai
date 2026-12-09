import { isRecord } from "@/lib/type-guards";
import { openSnapshot } from "../../perf-import-desktop-snapshot-reads";

export type CorpusShift = {
  readonly shiftMs: number;
  readonly nowMs: number;
};

export type CorpusShiftTally = { clampedToNow: number };

const UTC_DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/;
const UTC_DAY_LENGTH = 10;

const CHILD_TIMESTAMP_FIELDS = [
  {
    key: "agents",
    iso: ["startedAt", "updatedAt", "endedAt", "awaitingInputSince"],
    epochMs: [],
  },
  { key: "events", iso: ["createdAt"], epochMs: [] },
  { key: "tokenEvents", iso: ["createdAt"], epochMs: [] },
  { key: "components", iso: ["firstInvokedAt", "lastInvokedAt"], epochMs: [] },
  { key: "activitySegmentRows", iso: [], epochMs: ["startMs", "endMs"] },
] as const;

const SESSION_ISO_FIELDS = [
  "startedAt",
  "updatedAt",
  "endedAt",
  "awaitingInputSince",
] as const;

export function computeCorpusShiftMs(
  newestCorpusInstantIso: string,
  nowIso: string
): number {
  const newest = Date.parse(newestCorpusInstantIso);
  const now = Date.parse(nowIso);
  if (!(Number.isFinite(newest) && Number.isFinite(now))) {
    throw new Error(
      `cannot compute the corpus shift from newest='${newestCorpusInstantIso}' now='${nowIso}'`
    );
  }
  return now - newest;
}

export function readNewestCorpusActivity(storePath: string): string {
  const db = openSnapshot(storePath);
  try {
    const row = db
      .prepare("SELECT MAX(last_activity_at) AS newest FROM sessions")
      .get();
    const newest = isRecord(row) ? row.newest : null;
    if (typeof newest !== "string" || newest.trim().length === 0) {
      throw new Error(
        `Desktop store '${storePath}' has no session with last_activity_at; it cannot anchor the corpus shift.`
      );
    }
    return newest;
  } finally {
    db.close();
  }
}

export function shiftWireSession(
  session: Record<string, unknown>,
  shift: CorpusShift,
  tally: CorpusShiftTally
): Record<string, unknown> {
  const shifted: Record<string, unknown> = { ...session };
  for (const field of SESSION_ISO_FIELDS) {
    shifted[field] = shiftCorpusIso(session[field], shift, tally);
  }
  for (const child of CHILD_TIMESTAMP_FIELDS) {
    const rows = session[child.key];
    if (!Array.isArray(rows)) {
      continue;
    }
    shifted[child.key] = rows.map((row) =>
      shiftRecordFields(row, child.iso, child.epochMs, shift, tally)
    );
  }
  if (isRecord(session.sessionAnalytics)) {
    shifted.sessionAnalytics = shiftAnalytics(
      session.sessionAnalytics,
      shift,
      tally
    );
  }
  return shifted;
}

function shiftRecordFields(
  row: unknown,
  isoFields: readonly string[],
  epochFields: readonly string[],
  shift: CorpusShift,
  tally: CorpusShiftTally
): unknown {
  if (!isRecord(row)) {
    return row;
  }
  const shifted: Record<string, unknown> = { ...row };
  for (const field of isoFields) {
    shifted[field] = shiftCorpusIso(row[field], shift, tally);
  }
  for (const field of epochFields) {
    const value = row[field];
    if (typeof value === "number" && Number.isSafeInteger(value)) {
      shifted[field] = value + shift.shiftMs;
    }
  }
  return shifted;
}

function shiftAnalytics(
  analytics: Record<string, unknown>,
  shift: CorpusShift,
  tally: CorpusShiftTally
): Record<string, unknown> {
  const startedAt = shiftCorpusIso(analytics.startedAt, shift, tally);
  const shifted: Record<string, unknown> = {
    ...analytics,
    startedAt,
    updatedAt: shiftCorpusIso(analytics.updatedAt, shift, tally),
  };
  const startedDay = analytics.startedDay;
  if (typeof startedDay === "string" && UTC_DAY_PREFIX.test(startedDay)) {
    const anchor =
      typeof startedAt === "string"
        ? startedAt
        : shiftCorpusIso(
            `${startedDay.slice(0, UTC_DAY_LENGTH)}T00:00:00.000Z`,
            shift,
            tally
          );
    if (typeof anchor === "string") {
      shifted.startedDay = anchor.slice(0, UTC_DAY_LENGTH);
    }
  }
  return shifted;
}

export function shiftCorpusIso(
  value: unknown,
  shift: CorpusShift,
  tally: CorpusShiftTally
): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return value;
  }
  const moved = parsed + shift.shiftMs;
  if (moved > shift.nowMs) {
    tally.clampedToNow += 1;
    return new Date(shift.nowMs).toISOString();
  }
  return new Date(moved).toISOString();
}
