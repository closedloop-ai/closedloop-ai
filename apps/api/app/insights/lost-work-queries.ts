import { Prisma, withDb } from "@repo/database";
import { runDailyBucketedQuery } from "./lib/daily-buckets";
import {
  dayBucket,
  ENGINEER_NAME,
  FAILURE_THROTTLE_SOURCE,
  NOT_CLEAN_OUTCOME,
  PRODUCED_ARTIFACT,
  SESSION_ANALYTICS_FROM,
  SIGNAL_GRID_GROUP_BY,
  SIGNAL_GRID_SELECT,
  type SignalGridRow,
  sessionWindow,
  WALL_CLOCK_MINUTES,
} from "./session-analytics-sql";

export type LossTrendGridRow = SignalGridRow & {
  day: string;
};

export type LossPersonGridRow = SignalGridRow & {
  userId: string | null;
  engineer: string;
  isEarly: boolean;
};

export type LostSessionCandidate = {
  id: string;
  name: string | null;
  engineer: string;
  repositoryFullName: string | null;
  startedAt: Date;
  minutes: number | null;
  endsWithError: boolean | null;
  throttleSource: string | null;
  producedArtifact: boolean;
  status: string | null;
};

const LOST_SESSION_PREFILTER = Prisma.sql`
  NOT ${PRODUCED_ARTIFACT}
  AND ${NOT_CLEAN_OUTCOME}
  AND ${WALL_CLOCK_MINUTES} > 0
`;

export function fetchLossGrid(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<SignalGridRow[]> {
  return withDb((db) =>
    db.$queryRaw<SignalGridRow[]>(Prisma.sql`
      SELECT ${SIGNAL_GRID_SELECT}
      ${SESSION_ANALYTICS_FROM}
      WHERE ${sessionWindow(start, end)}
        AND (${scopeSql})
      GROUP BY ${SIGNAL_GRID_GROUP_BY}
    `)
  );
}

export async function fetchLossTrendGrid(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date,
  timeZone: string | undefined
): Promise<{ rows: LossTrendGridRow[]; bucketedZone: string | undefined }> {
  return await runDailyBucketedQuery(timeZone, (zone) => {
    const day = dayBucket(zone);
    return withDb((db) =>
      db.$queryRaw<LossTrendGridRow[]>(Prisma.sql`
        SELECT to_char(${day}, 'YYYY-MM-DD') AS "day", ${SIGNAL_GRID_SELECT}
        ${SESSION_ANALYTICS_FROM}
        WHERE ${sessionWindow(start, end)}
          AND (${scopeSql})
        GROUP BY "day", ${SIGNAL_GRID_GROUP_BY}
        ORDER BY "day" ASC
      `)
    );
  });
}

export function fetchLossPersonGrid(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date,
  splitAt: Date
): Promise<LossPersonGridRow[]> {
  return withDb((db) =>
    db.$queryRaw<LossPersonGridRow[]>(Prisma.sql`
      SELECT
        a.created_by_id AS "userId",
        ${ENGINEER_NAME} AS "engineer",
        (s.session_started_at < ${splitAt}) AS "isEarly",
        ${SIGNAL_GRID_SELECT}
      ${SESSION_ANALYTICS_FROM}
      LEFT JOIN users u ON u.id = a.created_by_id
      WHERE ${sessionWindow(start, end)}
        AND (${scopeSql})
      GROUP BY
        a.created_by_id,
        ${ENGINEER_NAME},
        "isEarly",
        ${SIGNAL_GRID_GROUP_BY}
    `)
  );
}

export function fetchLostSessionCandidates(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date,
  limit: number
): Promise<LostSessionCandidate[]> {
  return withDb((db) =>
    db.$queryRaw<LostSessionCandidate[]>(Prisma.sql`
      SELECT
        s.artifact_id AS "id",
        a.name AS "name",
        ${ENGINEER_NAME} AS "engineer",
        s.repository_full_name AS "repositoryFullName",
        s.session_started_at AS "startedAt",
        ${WALL_CLOCK_MINUTES}::float8 AS "minutes",
        s.ends_with_error AS "endsWithError",
        ${FAILURE_THROTTLE_SOURCE} AS "throttleSource",
        ${PRODUCED_ARTIFACT} AS "producedArtifact",
        a.status AS "status"
      ${SESSION_ANALYTICS_FROM}
      LEFT JOIN users u ON u.id = a.created_by_id
      WHERE ${sessionWindow(start, end)}
        AND (${scopeSql})
        AND ${LOST_SESSION_PREFILTER}
      ORDER BY ${WALL_CLOCK_MINUTES} DESC
      LIMIT ${limit}
    `)
  );
}
