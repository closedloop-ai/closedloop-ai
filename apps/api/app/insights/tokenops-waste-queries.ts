import { Prisma, withDb } from "@repo/database";
import {
  assertGroupSafe,
  PRODUCED_ARTIFACT,
  sessionWindow,
  WALL_CLOCK_MINUTES,
} from "./session-analytics-sql";

const SPEND_GRID_DIMENSIONS = assertGroupSafe(
  "SPEND_GRID_DIMENSIONS",
  Prisma.sql`
  s.ends_with_error,
  ${PRODUCED_ARTIFACT},
  (${WALL_CLOCK_MINUTES} > 0),
  a.status
`
);

const SPEND_GRID_SELECT = assertGroupSafe(
  "SPEND_GRID_SELECT",
  Prisma.sql`
  s.ends_with_error AS "endsWithError",
  ${PRODUCED_ARTIFACT} AS "producedArtifact",
  (${WALL_CLOCK_MINUTES} > 0) AS "hasWallClock",
  a.status AS "status"
`
);

const BILLED_TOKEN_SUM = Prisma.sql`
  (
    tu.input_tokens + tu.output_tokens
    + tu.cache_read_tokens + tu.cache_write_tokens
  )
`;

const WORK_TOKEN_SUM = Prisma.sql`
  (tu.input_tokens + tu.output_tokens + tu.cache_write_tokens)
`;

const SPEND_FROM = Prisma.sql`
  FROM session_detail s
  JOIN artifacts a ON a.id = s.artifact_id
  LEFT JOIN agent_session_token_usage tu ON tu.agent_session_id = s.artifact_id
`;

const MODEL_SPEND_FROM = Prisma.sql`
  FROM agent_session_token_usage tu
  JOIN session_detail s ON s.artifact_id = tu.agent_session_id
  JOIN artifacts a ON a.id = s.artifact_id
`;

export type SpendGridRow = {
  endsWithError: boolean | null;
  producedArtifact: boolean;
  hasWallClock: boolean;
  status: string | null;
  usd: number | null;
  sessions: number;
};

export type ModelSpendGridRow = SpendGridRow & {
  model: string;
  tokens: number | null;
};

export type ModelMedianRow = {
  model: string;
  medianTokens: number | null;
  medianWorkTokens: number | null;
};

export function fetchSpendGrid(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<SpendGridRow[]> {
  return withDb((db) =>
    db.$queryRaw<SpendGridRow[]>(Prisma.sql`
      SELECT
        ${SPEND_GRID_SELECT},
        COALESCE(SUM(tu.estimated_cost), 0)::float8 AS "usd",
        COUNT(DISTINCT s.artifact_id)::int AS "sessions"
      ${SPEND_FROM}
      WHERE ${sessionWindow(start, end)}
        AND (${scopeSql})
      GROUP BY ${SPEND_GRID_DIMENSIONS}
    `)
  );
}

export function fetchModelSpendGrid(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<ModelSpendGridRow[]> {
  return withDb((db) =>
    db.$queryRaw<ModelSpendGridRow[]>(Prisma.sql`
      SELECT
        tu.model AS "model",
        ${SPEND_GRID_SELECT},
        SUM(tu.estimated_cost)::float8 AS "usd",
        SUM(${BILLED_TOKEN_SUM})::float8 AS "tokens",
        COUNT(DISTINCT tu.agent_session_id)::int AS "sessions"
      ${MODEL_SPEND_FROM}
      WHERE ${sessionWindow(start, end)}
        AND (${scopeSql})
      GROUP BY tu.model, ${SPEND_GRID_DIMENSIONS}
    `)
  );
}

export function fetchModelMedianTokens(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<ModelMedianRow[]> {
  return withDb((db) =>
    db.$queryRaw<ModelMedianRow[]>(Prisma.sql`
      WITH per_session AS (
        SELECT
          tu.model AS model,
          tu.agent_session_id AS session_id,
          SUM(${BILLED_TOKEN_SUM})::float8 AS billed_tokens,
          SUM(${WORK_TOKEN_SUM})::float8 AS work_tokens
        ${MODEL_SPEND_FROM}
        WHERE ${sessionWindow(start, end)}
          AND (${scopeSql})
        GROUP BY tu.model, tu.agent_session_id
      )
      SELECT
        model AS "model",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY billed_tokens)::float8
          AS "medianTokens",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY work_tokens)::float8
          AS "medianWorkTokens"
      FROM per_session
      GROUP BY model
    `)
  );
}
