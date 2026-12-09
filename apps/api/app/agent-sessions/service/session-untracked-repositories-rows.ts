import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/branch-activity-kind";
import {
  MonitoredHoldExpiryCause,
  MonitoredTargetDisposition,
} from "@repo/api/src/types/monitored-activity-target";
import {
  ArtifactRefTargetKind,
  PR_INT_MAX,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";

export function sessionUntrackedRepositoryRowsQuery(input: {
  organizationId: string;
  sessionArtifactId: string;
  untrackedDispositions: readonly MonitoredTargetDisposition[];
}): Prisma.Sql {
  const retainedAction = Prisma.raw(
    sqlLiteral(ArtifactActivityAction.MonitoredActivityRetained)
  );
  const uncertified = Prisma.raw(UNCERTIFIED_RETAINED_SNAPSHOT_SQL);
  return Prisma.sql`
    WITH uncertified AS MATERIALIZED (
      SELECT id
        FROM artifact_activity_events
       WHERE organization_id = ${input.organizationId}::uuid
         AND artifact_id = ${input.sessionArtifactId}::uuid
         AND action = ${retainedAction}
         AND ${uncertified}
    ),
    earliest AS (
      SELECT DISTINCT ON (
               (after->>'kind') COLLATE "C",
               (after->>'repositoryFullName') COLLATE "C",
               COALESCE(after->>'branchName', after->>'prNumber') COLLATE "C"
             ) id
        FROM artifact_activity_events
       WHERE organization_id = ${input.organizationId}::uuid
         AND artifact_id = ${input.sessionArtifactId}::uuid
         AND action = ${retainedAction}
         AND (after->>'disposition') = ANY(${[...input.untrackedDispositions]}::text[])
         AND id NOT IN (SELECT id FROM uncertified)
       ORDER BY (after->>'kind') COLLATE "C",
                (after->>'repositoryFullName') COLLATE "C",
                COALESCE(after->>'branchName', after->>'prNumber') COLLATE "C",
                created_at,
                id
    )
    SELECT event.id, event.after
      FROM artifact_activity_events AS event
     WHERE event.id = ANY(ARRAY(SELECT id FROM uncertified UNION ALL SELECT id FROM earliest))
       AND event.organization_id = ${input.organizationId}::uuid
       AND event.artifact_id = ${input.sessionArtifactId}::uuid
     ORDER BY event.created_at, event.id
  `;
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlTextArray(values: readonly string[]): string {
  return `ARRAY[${values.map(sqlLiteral).join(", ")}]`;
}

const CERTIFIED_OCCURRED_AT_PATTERN =
  "^[0-9]{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12][0-9]|3[01])|(?:0[469]|11)-(?:0[1-9]|[12][0-9]|30)|02-(?:0[1-9]|1[0-9]|2[0-8]))T(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\\.[0-9]+)?)?Z$";

const CERTIFIED_RETAINED_SNAPSHOT_SQL = [
  "jsonb_typeof(after -> 'repositoryFullName') = 'string'",
  "(after ->> 'repositoryFullName') <> ''",
  `CASE (after ->> 'kind')
     WHEN ${sqlLiteral(ArtifactRefTargetKind.Branch)} THEN
       jsonb_typeof(after -> 'branchName') = 'string' AND length(after ->> 'branchName') >= 1
     WHEN ${sqlLiteral(ArtifactRefTargetKind.PullRequest)} THEN
       CASE WHEN jsonb_typeof(after -> 'prNumber') = 'number' THEN
         (after ->> 'prNumber')::numeric = trunc((after ->> 'prNumber')::numeric)
         AND (after ->> 'prNumber')::numeric > 0
         AND (after ->> 'prNumber')::numeric <= ${PR_INT_MAX}
       ELSE false END
     ELSE false
   END`,
  "jsonb_typeof(after -> 'kind') = 'string'",
  "((after -> 'url') IS NULL OR jsonb_typeof(after -> 'url') = 'string')",
  "jsonb_typeof(after -> 'eventKind') = 'string'",
  `(after ->> 'eventKind') = ANY (${sqlTextArray(Object.values(MonitoredSessionActivityEventKind))})`,
  "jsonb_typeof(after -> 'occurredAt') = 'string'",
  `(after ->> 'occurredAt') ~ ${sqlLiteral(CERTIFIED_OCCURRED_AT_PATTERN)}`,
  "jsonb_typeof(after -> 'completeness') = 'string'",
  `(after ->> 'completeness') = ANY (${sqlTextArray([
    BranchActivityEvidenceCompleteness.Complete,
    BranchActivityEvidenceCompleteness.Partial,
  ])})`,
  "jsonb_typeof(after -> 'disposition') = 'string'",
  `(after ->> 'disposition') = ANY (${sqlTextArray(Object.values(MonitoredTargetDisposition))})`,
  `((after -> 'holdExpiryCause') IS NULL OR (jsonb_typeof(after -> 'holdExpiryCause') = 'string' AND (after ->> 'holdExpiryCause') = ANY (${sqlTextArray(Object.values(MonitoredHoldExpiryCause))})))`,
].join("\n   AND ");

export const UNCERTIFIED_RETAINED_SNAPSHOT_SQL = `(${CERTIFIED_RETAINED_SNAPSHOT_SQL}) IS NOT TRUE`;
