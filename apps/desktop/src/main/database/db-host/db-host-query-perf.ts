import {
  type QueryPerfFamilyDiagnostics,
  SqlStatementFamily,
} from "../../telemetry/telemetry-protocol.js";

export const QUERY_DURATION_BUCKET_BOUNDS_MS: readonly number[] = [
  1, 5, 10, 50, 100, 500, 1000,
];

export const SLOW_QUERY_THRESHOLD_MS_DEFAULT = 100;

export type QueryPerfFamilySample = QueryPerfFamilyDiagnostics;

export type QueryPerfSample = {
  windowMs: number;
  slowQueryThresholdMs: number;
  families: QueryPerfFamilySample[];
};

export type QueryPerfRecorder = {
  record(sql: string, durationMs: number): void;
  drain(): QueryPerfSample | null;
};

export type QueryPerfRecorderOptions = {
  slowQueryThresholdMs?: number;
  now?: () => number;
};

export function createQueryPerfRecorder(
  options?: QueryPerfRecorderOptions
): QueryPerfRecorder {
  const slowQueryThresholdMs =
    options?.slowQueryThresholdMs ?? SLOW_QUERY_THRESHOLD_MS_DEFAULT;
  const now = options?.now ?? (() => performance.now());
  const rows = new Map<SqlStatementFamily, QueryPerfFamilySample>();
  let windowStartedAt = now();

  return {
    record(sql: string, durationMs: number): void {
      if (!(Number.isFinite(durationMs) && durationMs >= 0)) {
        return;
      }
      const family = sqlStatementFamily(sql);
      let row = rows.get(family);
      if (row === undefined) {
        row = emptyFamilySample(family);
        rows.set(family, row);
      }
      row.count += 1;
      row.buckets[bucketIndex(durationMs)] += 1;
      if (durationMs >= slowQueryThresholdMs) {
        row.slowCount += 1;
      }
      if (durationMs > row.maxDurationMs) {
        row.maxDurationMs = durationMs;
      }
    },
    drain(): QueryPerfSample | null {
      if (rows.size === 0) {
        return null;
      }
      const at = now();
      const families = [...rows.values()].map((row) => ({
        family: row.family,
        count: row.count,
        slowCount: row.slowCount,
        maxDurationMs: Math.round(row.maxDurationMs),
        buckets: row.buckets,
      }));
      rows.clear();
      const windowMs = Math.max(0, Math.round(at - windowStartedAt));
      windowStartedAt = at;
      return { windowMs, slowQueryThresholdMs, families };
    },
  };
}

const CHAR_A = 65;
const CHAR_Z = 90;
const LOWER_TO_UPPER_OFFSET = 32;
const CHAR_SPACE = 32;
const CHAR_TAB = 9;
const CHAR_NEWLINE = 10;
const CHAR_CARRIAGE_RETURN = 13;
const CHAR_OPEN_PAREN = 40;
const CHAR_SLASH = 47;
const CHAR_STAR = 42;
const CHAR_HYPHEN = 45;

const KEYWORD_SCAN_LIMIT = 512;

function isSpace(code: number): boolean {
  return (
    code === CHAR_SPACE ||
    code === CHAR_TAB ||
    code === CHAR_NEWLINE ||
    code === CHAR_CARRIAGE_RETURN
  );
}

function firstKeywordIndex(sql: string): number {
  const limit = Math.min(sql.length, KEYWORD_SCAN_LIMIT);
  let i = 0;
  while (i < limit) {
    const code = sql.charCodeAt(i);
    if (isSpace(code) || code === CHAR_OPEN_PAREN) {
      i += 1;
    } else if (code === CHAR_HYPHEN && sql.charCodeAt(i + 1) === CHAR_HYPHEN) {
      i = skipToLineEnd(sql, i + 2, limit);
    } else if (code === CHAR_SLASH && sql.charCodeAt(i + 1) === CHAR_STAR) {
      i = skipBlockComment(sql, i + 2, limit);
    } else {
      return i;
    }
  }
  return limit;
}

function skipToLineEnd(sql: string, from: number, limit: number): number {
  let i = from;
  while (i < limit && sql.charCodeAt(i) !== CHAR_NEWLINE) {
    i += 1;
  }
  return i;
}

function skipBlockComment(sql: string, from: number, limit: number): number {
  let i = from;
  while (i < limit) {
    if (
      sql.charCodeAt(i) === CHAR_STAR &&
      sql.charCodeAt(i + 1) === CHAR_SLASH
    ) {
      return i + 2;
    }
    i += 1;
  }
  return limit;
}

function keywordAt(sql: string, from: number, keyword: string): boolean {
  if (from + keyword.length > sql.length) {
    return false;
  }
  for (let i = 0; i < keyword.length; i++) {
    let code = sql.charCodeAt(from + i);
    if (code >= CHAR_A + LOWER_TO_UPPER_OFFSET) {
      code -= LOWER_TO_UPPER_OFFSET;
    }
    if (code !== keyword.charCodeAt(i)) {
      return false;
    }
  }
  const next = sql.charCodeAt(from + keyword.length);
  if (Number.isNaN(next)) {
    return true;
  }
  const upper =
    next >= CHAR_A + LOWER_TO_UPPER_OFFSET
      ? next - LOWER_TO_UPPER_OFFSET
      : next;
  return !(upper >= CHAR_A && upper <= CHAR_Z);
}

const FAMILY_KEYWORDS: readonly (readonly [string, SqlStatementFamily])[] = [
  ["SELECT", SqlStatementFamily.Select],
  ["WITH", SqlStatementFamily.Select],
  ["INSERT", SqlStatementFamily.Insert],
  ["REPLACE", SqlStatementFamily.Insert],
  ["UPDATE", SqlStatementFamily.Update],
  ["DELETE", SqlStatementFamily.Delete],
  ["PRAGMA", SqlStatementFamily.Pragma],
  ["CREATE", SqlStatementFamily.Ddl],
  ["ALTER", SqlStatementFamily.Ddl],
  ["DROP", SqlStatementFamily.Ddl],
  ["BEGIN", SqlStatementFamily.Transaction],
  ["COMMIT", SqlStatementFamily.Transaction],
  ["ROLLBACK", SqlStatementFamily.Transaction],
  ["SAVEPOINT", SqlStatementFamily.Transaction],
  ["RELEASE", SqlStatementFamily.Transaction],
];

export function sqlStatementFamily(sql: string): SqlStatementFamily {
  const start = firstKeywordIndex(sql);
  for (const [keyword, family] of FAMILY_KEYWORDS) {
    if (keywordAt(sql, start, keyword)) {
      return family;
    }
  }
  return SqlStatementFamily.Other;
}

function bucketIndex(durationMs: number): number {
  for (let i = 0; i < QUERY_DURATION_BUCKET_BOUNDS_MS.length; i++) {
    if (durationMs <= QUERY_DURATION_BUCKET_BOUNDS_MS[i]) {
      return i;
    }
  }
  return QUERY_DURATION_BUCKET_BOUNDS_MS.length;
}

function emptyFamilySample(family: SqlStatementFamily): QueryPerfFamilySample {
  return {
    family,
    count: 0,
    slowCount: 0,
    maxDurationMs: 0,
    buckets: new Array<number>(QUERY_DURATION_BUCKET_BOUNDS_MS.length + 1).fill(
      0
    ),
  };
}
