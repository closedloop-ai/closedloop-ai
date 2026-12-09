import type { ActivityHeatmap } from "@repo/api/src/types/insights";
import { Prisma, withDb } from "@repo/database";
import { AGENT_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/agent-turn-timestamps";
import { HUMAN_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/human-turn-timestamps";
import {
  HEADLESS_ENTRYPOINT_PREFIXES,
  HEADLESS_ENTRYPOINT_TOKENS,
  HEADLESS_PERMISSION_MODES,
} from "@repo/lib/session-trace/headless";
import { toNumber } from "@/lib/prisma-number";
import { eachDayKey, runDailyBucketedQuery } from "./daily-buckets";

function headlessSessionSql(): Prisma.Sql {
  const entrypoint = Prisma.sql`lower(s.metadata ->> 'entrypoint')`;
  const conditions: Prisma.Sql[] = [
    ...HEADLESS_ENTRYPOINT_PREFIXES.map(
      (prefix) => Prisma.sql`${entrypoint} LIKE ${`${prefix.toLowerCase()}%`}`
    ),
    ...HEADLESS_ENTRYPOINT_TOKENS.map(
      (token) => Prisma.sql`${entrypoint} LIKE ${`%${token.toLowerCase()}%`}`
    ),
    ...HEADLESS_PERMISSION_MODES.map(
      (mode) => Prisma.sql`(s.metadata ->> 'permissionMode') = ${mode}`
    ),
  ];
  return Prisma.join(conditions, " OR ");
}

function localTsSql(
  utcTs: Prisma.Sql,
  timeZone: string | undefined
): Prisma.Sql {
  if (!timeZone) {
    return utcTs;
  }
  return Prisma.sql`((${utcTs}) AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}`;
}

function humanTurnsSql(timeZone: string | undefined): Prisma.Sql {
  const localTs = localTsSql(
    Prisma.sql`(m ->> 'timestamp')::timestamp`,
    timeZone
  );
  return Prisma.sql`
    SELECT
      date_trunc('hour', ${localTs}) AS bucket_hour,
      1 AS human,
      0 AS agent
    FROM scoped_sessions s
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(s.metadata -> 'messages') = 'array'
        THEN s.metadata -> 'messages'
        ELSE '[]'::jsonb
      END
    ) AS m
    WHERE NOT (${hasTurnTimestampsSql(HUMAN_TURN_TIMESTAMPS_METADATA_KEY)})
      AND jsonb_typeof(m) = 'object'
      AND (m ->> 'role') = 'human'
      AND jsonb_typeof(m -> 'timestamp') = 'string'
      AND pg_input_is_valid((m ->> 'timestamp'), 'timestamp')
      -- COALESCE to false: headlessSessionSql is an OR of LIKE/eq terms over
      -- entrypoint/permissionMode, each of which is NULL (not false) when its
      -- signal is absent, so the whole predicate is NULL for a session with
      -- neither key. A NULL headless would make NOT headless evaluate to NULL
      -- and silently drop a genuine human turn. An absent signal means not
      -- headless (matching isHeadlessSession), so pin it to false.
      AND NOT COALESCE((${headlessSessionSql()}), false)
  `;
}

function agentRoundTripsSql(timeZone: string | undefined): Prisma.Sql {
  const localTs = localTsSql(Prisma.sql`te.event_created_at`, timeZone);
  return Prisma.sql`
    SELECT
      date_trunc('hour', ${localTs}) AS bucket_hour,
      0 AS human,
      te.n AS agent
    FROM scoped_sessions s
    CROSS JOIN LATERAL (
      SELECT event_created_at, COUNT(*)::int AS n
      FROM agent_session_token_events
      WHERE agent_session_id = s.artifact_id
      GROUP BY event_created_at
    ) te
  `;
}

function agentLegacyMessageRowsSql(timeZone: string | undefined): Prisma.Sql {
  const localTs = localTsSql(
    Prisma.sql`(m ->> 'timestamp')::timestamp`,
    timeZone
  );
  return Prisma.sql`
    SELECT
      date_trunc('hour', ${localTs}) AS bucket_hour,
      0 AS human,
      1 AS agent
    FROM scoped_sessions s
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(s.metadata -> 'messages') = 'array'
        THEN s.metadata -> 'messages'
        ELSE '[]'::jsonb
      END
    ) AS m
    WHERE NOT EXISTS (
        SELECT 1
        FROM agent_session_token_events te
        WHERE te.agent_session_id = s.artifact_id
      )
      AND NOT (${hasTurnTimestampsSql(AGENT_TURN_TIMESTAMPS_METADATA_KEY)})
      AND jsonb_typeof(m) = 'object'
      AND (m -> 'isForkReplayed') IS DISTINCT FROM 'true'::jsonb
      AND (
        (m ->> 'role') = 'assistant'
        OR (
          (m ->> 'role') = 'human'
          AND COALESCE((${headlessSessionSql()}), false)
        )
      )
      AND jsonb_typeof(m -> 'timestamp') = 'string'
      AND pg_input_is_valid((m ->> 'timestamp'), 'timestamp')
  `;
}

export async function fetchActivityHeatmap(
  scopeSql: Prisma.Sql,
  requestedTimeZone: string | undefined,
  trendStart: Date,
  end: Date
): Promise<ActivityHeatmap> {
  const runQuery = (timeZone: string | undefined) => {
    const sources = Prisma.join(
      [
        humanTurnTimestampsSql(timeZone),
        humanTurnsSql(timeZone),
        agentRoundTripsSql(timeZone),
        agentTurnTimestampsSql(timeZone),
        agentLegacyMessageRowsSql(timeZone),
      ],
      " UNION ALL "
    );
    return withDb((db) =>
      db.$queryRaw<
        { day: string; hour: number; human: number; agent: number }[]
      >(
        Prisma.sql`
          WITH scoped_session_rows AS MATERIALIZED (
            SELECT s.artifact_id, s.metadata
            FROM session_detail s
            JOIN artifacts a ON a.id = s.artifact_id
            WHERE s.session_started_at >= ${trendStart}
              AND s.session_started_at <= ${end}
              AND (${scopeSql})
          ),
          scoped_sessions AS MATERIALIZED (
            SELECT r.artifact_id,
              jsonb_build_object(
                'messages', d.metadata -> 'messages',
                ${HUMAN_TURN_TIMESTAMPS_METADATA_KEY}::text,
                  d.metadata -> ${HUMAN_TURN_TIMESTAMPS_METADATA_KEY}::text,
                ${AGENT_TURN_TIMESTAMPS_METADATA_KEY}::text,
                  d.metadata -> ${AGENT_TURN_TIMESTAMPS_METADATA_KEY}::text,
                'entrypoint', d.metadata -> 'entrypoint',
                'permissionMode', d.metadata -> 'permissionMode'
              ) AS metadata
            FROM scoped_session_rows r
            CROSS JOIN LATERAL (
              SELECT r.metadata || '{}'::jsonb AS metadata OFFSET 0
            ) d
          )
          SELECT
            to_char(g.bucket_hour, 'YYYY-MM-DD') AS day,
            EXTRACT(HOUR FROM g.bucket_hour)::int AS hour,
            SUM(g.human)::int AS human,
            SUM(g.agent)::int AS agent
          FROM (
            SELECT
              turns.bucket_hour,
              SUM(turns.human) AS human,
              SUM(turns.agent) AS agent
            FROM (${sources}) turns
            GROUP BY turns.bucket_hour
          ) g
          GROUP BY 1, 2
        `
      )
    );
  };
  const { rows, bucketedZone } = await runDailyBucketedQuery(
    requestedTimeZone,
    runQuery
  );
  const cells = rows
    .map((row) => ({
      day: row.day,
      hour: toNumber(row.hour),
      human: toNumber(row.human),
      agent: toNumber(row.agent),
    }))
    .sort((left, right) => {
      if (left.day !== right.day) {
        return left.day < right.day ? -1 : 1;
      }
      return left.hour - right.hour;
    });
  return {
    days: eachDayKey(trendStart, end, bucketedZone),
    cells,
  };
}

function hasTurnTimestampsSql(key: string): Prisma.Sql {
  return Prisma.sql`
    COALESCE(jsonb_typeof(${turnTimestampsJsonSql(key)}) = 'array', false)
  `;
}

function turnTimestampsJsonSql(key: string): Prisma.Sql {
  return Prisma.sql`s.metadata -> ${key}::text`;
}

function turnTimestampsArraySql(key: string): Prisma.Sql {
  return Prisma.sql`
    CASE
      WHEN jsonb_typeof(${turnTimestampsJsonSql(key)}) = 'array'
      THEN ${turnTimestampsJsonSql(key)}
      ELSE '[]'::jsonb
    END
  `;
}

function humanTurnTimestampsSql(timeZone: string | undefined): Prisma.Sql {
  const localTs = localTsSql(Prisma.sql`(t #>> '{}')::timestamp`, timeZone);
  return Prisma.sql`
    SELECT
      date_trunc('hour', ${localTs}) AS bucket_hour,
      1 AS human,
      0 AS agent
    FROM scoped_sessions s
    CROSS JOIN LATERAL jsonb_array_elements(
      ${turnTimestampsArraySql(HUMAN_TURN_TIMESTAMPS_METADATA_KEY)}
    ) AS t
    WHERE (${hasTurnTimestampsSql(HUMAN_TURN_TIMESTAMPS_METADATA_KEY)})
      AND jsonb_typeof(t) = 'string'
      AND pg_input_is_valid((t #>> '{}'), 'timestamp')
      AND NOT COALESCE((${headlessSessionSql()}), false)
  `;
}

function agentTurnTimestampsSql(timeZone: string | undefined): Prisma.Sql {
  const localTs = localTsSql(Prisma.sql`(t #>> '{}')::timestamp`, timeZone);
  return Prisma.sql`
    SELECT
      date_trunc('hour', ${localTs}) AS bucket_hour,
      0 AS human,
      1 AS agent
    FROM scoped_sessions s
    CROSS JOIN LATERAL jsonb_array_elements(
      ${turnTimestampsArraySql(AGENT_TURN_TIMESTAMPS_METADATA_KEY)}
    ) AS t
    WHERE NOT EXISTS (
        SELECT 1
        FROM agent_session_token_events te
        WHERE te.agent_session_id = s.artifact_id
      )
      AND (${hasTurnTimestampsSql(AGENT_TURN_TIMESTAMPS_METADATA_KEY)})
      AND jsonb_typeof(t) = 'string'
      AND pg_input_is_valid((t #>> '{}'), 'timestamp')
  `;
}
