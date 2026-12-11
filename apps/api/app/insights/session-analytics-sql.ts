import { Prisma } from "@repo/database";
import {
  FAILURE_THROTTLE_SOURCE_TYPES,
  TERMINAL_ANALYTICS_SESSION_STATUSES,
} from "./session-analytics-classify";

const SECONDS_PER_MINUTE = 60;

const SQL_ENUM_VALUE = /^[a-z0-9_]+$/i;

export const WALL_CLOCK_MINUTES = assertGroupSafe(
  "WALL_CLOCK_MINUTES",
  Prisma.sql`
  GREATEST(
    EXTRACT(EPOCH FROM (
      COALESCE(s.session_ended_at, s.last_activity_at)
      - s.session_started_at
    )),
    0
  ) / ${Prisma.raw(String(SECONDS_PER_MINUTE))}
`
);

export const PRODUCED_ARTIFACT = assertGroupSafe(
  "PRODUCED_ARTIFACT",
  Prisma.sql`
  (
    CASE
      WHEN jsonb_typeof(s.pull_requests) = 'array'
      THEN jsonb_array_length(s.pull_requests) > 0
      ELSE false
    END
    OR COALESCE(s.files_changed, 0) > 0
  )
`
);

export const FAILURE_THROTTLE_SOURCE = assertGroupSafe(
  "FAILURE_THROTTLE_SOURCE",
  Prisma.sql`
  (
    SELECT throttle ->> 'sourceType'
    FROM jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(s.throttle_sources) = 'array'
        THEN s.throttle_sources
        ELSE '[]'::jsonb
      END
    ) AS throttle
    WHERE jsonb_typeof(throttle) = 'object'
      AND throttle ->> 'sourceType' IN (${sqlEnumList(
        FAILURE_THROTTLE_SOURCE_TYPES
      )})
    LIMIT 1
  )
`
);

export const NOT_CLEAN_OUTCOME = Prisma.sql`
  NOT COALESCE(
    s.ends_with_error = false
    AND (
      a.status IS NULL
      OR a.status IN (${sqlEnumList(TERMINAL_ANALYTICS_SESSION_STATUSES)})
    ),
    false
  )
`;

export const SESSION_ANALYTICS_FROM = Prisma.sql`
  FROM session_detail s
  JOIN artifacts a ON a.id = s.artifact_id
`;

export const ENGINEER_NAME = assertGroupSafe(
  "ENGINEER_NAME",
  Prisma.sql`
  COALESCE(
    NULLIF(btrim(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
    u.email,
    'Unknown engineer'
  )
`
);

export function sessionWindow(start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`s.session_started_at >= ${start} AND s.session_started_at <= ${end}`;
}

export type SignalGridRow = {
  endsWithError: boolean | null;
  throttleSource: string | null;
  producedArtifact: boolean;
  status: string | null;
  hasWallClock: boolean;
  sessions: number;
  minutes: number | null;
};

export const SIGNAL_GRID_SELECT = assertGroupSafe(
  "SIGNAL_GRID_SELECT",
  Prisma.sql`
  s.ends_with_error AS "endsWithError",
  ${FAILURE_THROTTLE_SOURCE} AS "throttleSource",
  ${PRODUCED_ARTIFACT} AS "producedArtifact",
  a.status AS "status",
  (${WALL_CLOCK_MINUTES} > 0) AS "hasWallClock",
  COUNT(*)::int AS "sessions",
  COALESCE(SUM(${WALL_CLOCK_MINUTES}), 0)::float8 AS "minutes"
`
);

export const SIGNAL_GRID_GROUP_BY = assertGroupSafe(
  "SIGNAL_GRID_GROUP_BY",
  Prisma.sql`
  s.ends_with_error,
  ${FAILURE_THROTTLE_SOURCE},
  ${PRODUCED_ARTIFACT},
  a.status,
  (${WALL_CLOCK_MINUTES} > 0)
`
);

export function signalsOf(row: SignalGridRow): {
  endsWithError: boolean | null;
  hasFailureThrottle: boolean;
  producedArtifact: boolean;
  status: string | null;
  wallClockMinutes: number;
} {
  return {
    endsWithError: row.endsWithError,
    hasFailureThrottle: row.throttleSource !== null,
    producedArtifact: row.producedArtifact,
    status: row.status,
    wallClockMinutes: row.hasWallClock ? Number(row.minutes ?? 0) : 0,
  };
}

export function dayBucket(timeZone: string | undefined): Prisma.Sql {
  return timeZone
    ? Prisma.sql`date_trunc('day', (s.session_started_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})`
    : Prisma.sql`date_trunc('day', s.session_started_at)`;
}

function sqlEnumList(values: readonly string[]): Prisma.Sql {
  const unsafe = values.filter((value) => !SQL_ENUM_VALUE.test(value));
  if (unsafe.length > 0 || values.length === 0) {
    throw new Error(
      `sqlEnumList expects a non-empty list of bare alphanumeric contract values; got ${JSON.stringify(values)}`
    );
  }
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

export function assertGroupSafe(
  name: string,
  fragment: Prisma.Sql
): Prisma.Sql {
  if (fragment.values.length > 0) {
    throw new Error(
      `${name} is interpolated into both a SELECT list and a GROUP BY, so it must carry no bound parameters (ISS-5263). Use a SQL literal for internal constants, or project the value once and GROUP BY its alias.`
    );
  }
  return fragment;
}
