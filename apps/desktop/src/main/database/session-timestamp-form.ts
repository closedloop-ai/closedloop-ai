export const SESSION_TIMESTAMP_EPOCH = "1970-01-01T00:00:00.000Z";
const SESSION_STARTED_AT_EPOCH = SESSION_TIMESTAMP_EPOCH;

export const ISO_DATE_PREFIX_GLOB_SQL =
  "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'";

export const HEALABLE_TIMESTAMP_T_FORM_GLOB_SQL =
  "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'";

export const HEALABLE_TIMESTAMP_DATE_ONLY_GLOB_SQL =
  "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

const RANGE_INVALID_HOUR_GLOB_SQL =
  "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T24:*'";

export const SESSION_STARTED_AT_FLOOR_SQL = `CASE WHEN started_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL} THEN started_at ELSE '${SESSION_STARTED_AT_EPOCH}' END`;

export const CANONICAL_UTC_TIMESTAMP_GLOB_SQL =
  "'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'";

const CANONICAL_UTC_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

export function isCanonicalUtcTimestamp(value: string | null): boolean {
  return value !== null && CANONICAL_UTC_TIMESTAMP_RE.test(value);
}

export function sessionStartedAtFloor(startedAt: string | null): string {
  return startedAt !== null && ISO_DATE_PREFIX_RE.test(startedAt)
    ? startedAt
    : SESSION_STARTED_AT_EPOCH;
}

const CANONICAL_UTC_STRFTIME_FORMAT = "%Y-%m-%dT%H:%M:%fZ";

function canonicalUtcTimestampSql(timestampExpr: string): string {
  return `strftime('${CANONICAL_UTC_STRFTIME_FORMAT}', ${timestampExpr})`;
}

export function canonicalizeHealableTimestampSql(
  timestampExpr: string
): string {
  return `CASE
      WHEN ${timestampExpr} GLOB ${RANGE_INVALID_HOUR_GLOB_SQL}
        THEN NULL
      WHEN ${timestampExpr} GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
        THEN ${timestampExpr}
      WHEN ${timestampExpr} GLOB ${HEALABLE_TIMESTAMP_T_FORM_GLOB_SQL}
        OR ${timestampExpr} GLOB ${HEALABLE_TIMESTAMP_DATE_ONLY_GLOB_SQL}
        THEN ${canonicalUtcTimestampSql(timestampExpr)}
    END`;
}

const CANONICAL_STARTED_AT_FLOOR_SQL = `CASE WHEN started_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL} THEN ${canonicalizeHealableTimestampSql("started_at")} ELSE '${SESSION_STARTED_AT_EPOCH}' END`;

const EVENT_IS_DATE_SHAPED_SQL = `e.created_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL}`;

const SESSION_EVENT_SCOPE_SQL = "e.session_id = sessions.id";

const AGENT_EVENT_SCOPE_SQL = "e.agent_id = agents.id";

function canonicalEventFoldSql(eventScopeSql: string): string {
  return `(
      SELECT CASE
        WHEN COUNT(*) = 0 THEN ${CANONICAL_STARTED_AT_FLOOR_SQL}
        WHEN COUNT(canonical) = COUNT(*) THEN MAX(canonical)
      END
      FROM (
        SELECT ${canonicalizeHealableTimestampSql("e.created_at")} AS canonical
        FROM events e
        WHERE ${eventScopeSql}
          AND ${EVENT_IS_DATE_SHAPED_SQL}
      )
    )`;
}

function legacyEventFoldValueSql(eventScopeSql: string): string {
  return `MAX(
    ${SESSION_STARTED_AT_FLOOR_SQL},
    COALESCE(
      (
        SELECT MAX(CASE WHEN ${EVENT_IS_DATE_SHAPED_SQL} THEN e.created_at END)
        FROM events e
        WHERE ${eventScopeSql}
      ),
      ${SESSION_STARTED_AT_FLOOR_SQL}
    )
  )`;
}

export const SESSION_CANONICAL_LAST_ACTIVITY_AT_SQL =
  canonicalEventFoldValueSql(SESSION_EVENT_SCOPE_SQL);

export const SESSION_LAST_ACTIVITY_AT_VALUE_SQL = `COALESCE(
  ${SESSION_CANONICAL_LAST_ACTIVITY_AT_SQL},
  ${legacyEventFoldValueSql(SESSION_EVENT_SCOPE_SQL)}
)`;

export const AGENT_CANONICAL_ENDED_AT_SQL = canonicalEventFoldValueSql(
  AGENT_EVENT_SCOPE_SQL
);

export const AGENT_ENDED_AT_VALUE_SQL = `COALESCE(
  ${AGENT_CANONICAL_ENDED_AT_SQL},
  ${legacyEventFoldValueSql(AGENT_EVENT_SCOPE_SQL)}
)`;

function canonicalEventFoldValueSql(eventScopeSql: string): string {
  return `MAX(
    ${CANONICAL_STARTED_AT_FLOOR_SQL},
    ${canonicalEventFoldSql(eventScopeSql)}
  )`;
}

export function isRealInstantSql(timestampExpr: string): string {
  return `${timestampExpr} NOT GLOB ${RANGE_INVALID_HOUR_GLOB_SQL}
            AND ${canonicalUtcTimestampSql(timestampExpr)} IS NOT NULL`;
}

export function allOrNothingCanonicalSortSql(
  canonicalColumn: string,
  rawColumn: string,
  windowSpecSql: string
): string {
  return `CASE
        WHEN COUNT(${canonicalColumn}) OVER (${windowSpecSql})
           = COUNT(${rawColumn}) OVER (${windowSpecSql})
          THEN ${canonicalColumn}
        ELSE ${rawColumn}
      END`;
}

export function canonicalRankingKeySql(timestampExpr: string): string {
  return `CASE
      WHEN (${isRealInstantSql(timestampExpr)})
        THEN ${canonicalizeHealableTimestampSql(timestampExpr)}
    END`;
}

export function storedUtcDaySql(col: string): string {
  return `CASE WHEN ${col} GLOB ${ISO_DATE_PREFIX_GLOB_SQL} THEN substr(${col}, 1, 10) ELSE NULL END`;
}
