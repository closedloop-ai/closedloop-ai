import {
  AGENT_SESSION_COUNTED_STATUSES,
  type AgentSessionStatusCounts,
  type AgentSessionStatusCountsResponse,
} from "@repo/api/src/types/agent-session-status-counts";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { Prisma, withDb } from "@repo/database";
import type { SessionUsageInput } from "./records";
import { compileSessionSummaryCohorts } from "./session-summary-cohort";

export async function buildAgentSessionStatusCounts(
  input: SessionUsageInput
): Promise<AgentSessionStatusCountsResponse> {
  const { excluding } = await compileSessionSummaryCohorts(input);
  const cohort = excluding(SessionListField.Status);
  const buckets = AGENT_SESSION_COUNTED_STATUSES.map(
    (status, index) =>
      Prisma.sql`count(*) FILTER (WHERE a.status = ${status})::int AS ${Prisma.raw(`"b${index}"`)}`
  );
  const [row] = await withDb((db) =>
    db.$queryRaw<Record<string, number>[]>(Prisma.sql`
      SELECT count(*)::int AS "total", ${Prisma.join(buckets)}
      FROM ${cohort.fromSql}
      WHERE ${cohort.whereSql}
    `)
  );
  const countsByStatus = Object.fromEntries(
    AGENT_SESSION_COUNTED_STATUSES.map((status, index) => [
      status,
      Number(row?.[`b${index}`] ?? 0),
    ])
  ) as AgentSessionStatusCounts;
  return { countsByStatus, total: Number(row?.total ?? 0) };
}
