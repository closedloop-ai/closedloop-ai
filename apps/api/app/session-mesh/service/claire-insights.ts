import { ClaireLookupOutcome } from "@repo/api/src/types/claire";
import {
  type ClaireInsights,
  claireCountValidator,
  claireInsightsValidator,
} from "@repo/api/src/types/claire-insights";
import { Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { ClaireEventType } from "../claire/policy";

const count = claireCountValidator;
const totalsSchema = z.object({
  lookups: count,
  hits: count,
  misses: count,
  refused: count,
  avoidedModelCalls: count,
  avoidedInputTokens: count,
  avoidedOutputTokens: count,
  pricedCostUsd: z.number().nonnegative().finite().nullable(),
  timeSavedMs: count,
  hitsWithoutAuthoringCost: count,
  unpricedHits: count,
  published: count,
  reusedArtifacts: count,
  announcements: count,
  delivered: count,
  acknowledged: count,
});

export async function readClaireInsights(
  organizationId: string,
  from: Date,
  to: Date,
  userId?: string
): Promise<ClaireInsights> {
  const byUser = (column: Prisma.Sql) =>
    userId ? Prisma.sql`AND ${column} = ${userId}::uuid` : Prisma.empty;
  const rows = await withDb((db) =>
    db.$queryRaw(Prisma.sql`
      WITH lookups AS (
        SELECT COUNT(*)::double precision AS lookups,
               COUNT(*) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit})::double precision AS hits,
               COUNT(*) FILTER (WHERE outcome = ${ClaireLookupOutcome.Miss})::double precision AS misses,
               COUNT(*) FILTER (WHERE outcome = ${ClaireLookupOutcome.Refused})::double precision AS refused,
               COALESCE(SUM(model_calls) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit}), 0)::double precision AS "avoidedModelCalls",
               COALESCE(SUM(input_tokens) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit}), 0)::double precision AS "avoidedInputTokens",
               COALESCE(SUM(output_tokens) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit}), 0)::double precision AS "avoidedOutputTokens",
               SUM(cost_usd) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit})::double precision AS "pricedCostUsd",
               COALESCE(SUM(duration_ms) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit}), 0)::double precision AS "timeSavedMs",
               COUNT(*) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit} AND model_calls IS NULL)::double precision AS "hitsWithoutAuthoringCost",
               COUNT(*) FILTER (WHERE outcome = ${ClaireLookupOutcome.Hit} AND cost_usd IS NULL)::double precision AS "unpricedHits"
        FROM claire_events
        WHERE organization_id = ${organizationId}::uuid
          AND event_type = ${ClaireEventType.Lookup}
          AND created_at BETWEEN ${from} AND ${to}
          ${byUser(Prisma.sql`user_id`)}
      ), published AS (
        SELECT COUNT(*)::double precision AS published,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM claire_events hit
                 WHERE hit.organization_id = publish.organization_id
                   AND hit.event_type = ${ClaireEventType.Lookup}
                   AND hit.outcome = ${ClaireLookupOutcome.Hit}
                   AND hit.artifact_id = publish.artifact_id
               ))::double precision AS "reusedArtifacts"
        FROM claire_events publish
        WHERE publish.organization_id = ${organizationId}::uuid
          AND publish.event_type = ${ClaireEventType.Publish}
          AND publish.created_at BETWEEN ${from} AND ${to}
          ${byUser(Prisma.sql`publish.user_id`)}
      ), coordination AS (
        SELECT COUNT(DISTINCT publish.artifact_id)::double precision AS announcements,
               COUNT(DISTINCT (publish.artifact_id, delivery.recipient_user_id, delivery.recipient_agent_id)) FILTER (WHERE delivery.delivered_at IS NOT NULL)::double precision AS delivered,
               COUNT(DISTINCT (publish.artifact_id, delivery.recipient_user_id, delivery.recipient_agent_id)) FILTER (WHERE delivery.acknowledged_at IS NOT NULL)::double precision AS acknowledged
        FROM claire_events publish
        JOIN session_mesh_messages message
          ON message.organization_id = publish.organization_id
         AND message.author_user_id = publish.user_id
         AND message.context -> 'claire' ->> 'artifactId' = publish.artifact_id::text
        LEFT JOIN session_mesh_deliveries delivery
          ON delivery.message_id = message.id
         AND delivery.organization_id = message.organization_id
        WHERE publish.organization_id = ${organizationId}::uuid
          AND publish.event_type = ${ClaireEventType.Publish}
          AND publish.created_at BETWEEN ${from} AND ${to}
          ${byUser(Prisma.sql`publish.user_id`)}
      )
      SELECT lookups.*, published.*, coordination.*
      FROM lookups CROSS JOIN published CROSS JOIN coordination
    `)
  );
  const [row] = z.array(totalsSchema).length(1).parse(rows);
  return claireInsightsValidator.parse({
    lookups: row.lookups,
    hits: row.hits,
    misses: row.misses,
    refused: row.refused,
    hitRate: ratio(row.hits, row.lookups),
    missRate: ratio(row.misses, row.lookups),
    unsafeReuseRate: ratio(row.refused, row.lookups),
    published: row.published,
    reusedArtifacts: row.reusedArtifacts,
    reuseRate: ratio(row.reusedArtifacts, row.published),
    avoidedModelCalls: row.avoidedModelCalls,
    avoidedInputTokens: row.avoidedInputTokens,
    avoidedOutputTokens: row.avoidedOutputTokens,
    avoidedCostUsd: avoidedCost(row.hits, row.unpricedHits, row.pricedCostUsd),
    timeSavedMs: row.timeSavedMs,
    hitsWithoutAuthoringCost: row.hitsWithoutAuthoringCost,
    unpricedHits: row.unpricedHits,
    coordination: {
      announcements: row.announcements,
      delivered: row.delivered,
      acknowledged: row.acknowledged,
    },
  });
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

/** Zero hits is a measured zero; hits that are all unpriced are unknown, never $0. */
function avoidedCost(
  hits: number,
  unpricedHits: number,
  pricedCostUsd: number | null
): number | null {
  if (hits === 0) {
    return 0;
  }
  return hits === unpricedHits ? null : pricedCostUsd;
}
