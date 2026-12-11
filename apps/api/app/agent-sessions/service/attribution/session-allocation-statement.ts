import { UsageTokenCategory } from "@repo/api/src/types/attribution-evidence";
import {
  TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIER_LENGTH,
  TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS,
  TOKEN_SOURCE_IDENTITY_MAX_SCHEME_LENGTH,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { Prisma } from "@repo/database";
import type {
  AssociationSegment,
  QualifyingOperation,
} from "@repo/lib/allocation/allocation-contract";
import { PHASE_OPERATION_CLASS } from "@repo/lib/allocation/allocation-contract";
import { allocateCtes } from "@repo/lib/allocation/sql/allocate";
import { associationCtes } from "@repo/lib/allocation/sql/association";
import { priceCtes } from "@repo/lib/allocation/sql/price";
import {
  ALLOCATION_ROLLUP_SELECT,
  allocationRollupCtes,
} from "@repo/lib/allocation/sql/rollup";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { storedIsAVersionOfIncomingSql } from "../token-event-source-identity";
import { lowerComputeTargetCopySql } from "./session-allocation-owned-usage";

export type SessionAllocationInputs = {
  includeRecipientPricingCoverage?: boolean;
  segments: readonly AssociationSegment[];
  operations: readonly QualifyingOperation[];
  workItemRecipients: ReadonlyMap<string, string>;
  recipients: readonly string[];
  readFrom: Date | undefined;
  window: { start?: Date; end?: Date };
};

export function sessionAllocationStatement(
  session: { organizationId: string; agentSessionId: string },
  inputs: SessionAllocationInputs
): Prisma.Sql {
  return Prisma.sql`
    ${sessionUnitsSql(session, inputs)},
    ${Prisma.raw(associationCtes)},
    ${Prisma.raw(allocateCtes)},
    ${sessionPriceEventsSql()},
    ${Prisma.raw(priceCtes)},
    ${Prisma.raw(allocationRollupCtes)}
    ${Prisma.raw(ALLOCATION_ROLLUP_SELECT)}
  `;
}

export function sessionUnitsSql(
  session: { organizationId: string; agentSessionId: string },
  inputs: SessionAllocationInputs
): Prisma.Sql {
  const doc = JSON.stringify({
    ...(inputs.includeRecipientPricingCoverage
      ? { includeRecipientPricingCoverage: true }
      : {}),
    segments: inputs.segments,
    operations: inputs.operations,
    workItemRecipients: [...inputs.workItemRecipients],
    recipients: inputs.recipients,
    phaseClasses: PHASE_OPERATION_CLASS,
  });
  const org = session.organizationId;
  return Prisma.sql`
    WITH input AS (SELECT ${doc}::jsonb AS doc),
    own AS (
      SELECT d.artifact_id, d.harness, d.external_session_id,
             d.compute_target_id, d.session_started_at
      FROM session_detail AS d
      JOIN artifacts AS a ON a.id = d.artifact_id
      WHERE d.artifact_id = ${session.agentSessionId}::uuid
        AND a.organization_id = ${org}::uuid
    ),
    own_artifact AS (
      SELECT a.id, a.organization_id, a.created_by_id
      FROM own JOIN artifacts AS a ON a.id = own.artifact_id
    ),
    stored AS (
      SELECT e.id, e.external_event_id, e.agent_external_id, e.model,
             e.input_tokens, e.output_tokens, e.cache_read_tokens,
             e.cache_write_tokens, e.estimated_cost, e.source_identity,
             e.event_created_at
      FROM agent_session_token_events AS e
      WHERE e.agent_session_id = ${session.agentSessionId}::uuid
        AND EXISTS (SELECT 1 FROM own)
        ${eventTimeSql("e.event_created_at", { start: inputs.readFrom })}
    ),
    named_request_keys AS (
      SELECT array_agg(k.key) AS keys
      FROM input, jsonb_array_elements(input.doc->'operations') AS o
      CROSS JOIN LATERAL (
        SELECT o->>'requestKey' AS key
        UNION ALL
        SELECT jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(o->'candidateRequestKeys') = 'array'
               THEN o->'candidateRequestKeys' ELSE '[]'::jsonb END)
      ) AS k
      WHERE k.key IS NOT NULL
    ),
    parsed AS (
      SELECT s.*, ident.identity_key, ident.request_keys,
             COALESCE(ident.valid AND ident.scheme = ${claudeTranscriptEntryUuidScheme}, false)
               AS claude
      FROM stored AS s
      CROSS JOIN LATERAL (
        SELECT v.scheme, v.valid,
               CASE WHEN v.valid THEN v.scheme || ':' || v.joined END AS identity_key,
               CASE WHEN v.valid AND v.request_keys ?| (SELECT keys FROM named_request_keys)
                    THEN v.request_keys ELSE '[]'::jsonb END AS request_keys
        FROM (
          SELECT s.source_identity->>'scheme' AS scheme, ids.joined, ids.request_keys,
                 CASE WHEN jsonb_typeof(s.source_identity) = 'object'
                      THEN s.source_identity->'availability'
                             = to_jsonb(${TokenSourceIdentityAvailability.Available}::text)
                       AND s.source_identity - 'availability' - 'scheme'
                             - 'sourceRecordIds' = '{}'::jsonb
                       AND jsonb_typeof(s.source_identity->'scheme') = 'string'
                       AND ${validStringSql("s.source_identity->>'scheme'", TOKEN_SOURCE_IDENTITY_MAX_SCHEME_LENGTH)}
                       AND jsonb_typeof(s.source_identity->'sourceRecordIds') = 'array'
                       AND ids.n BETWEEN 1 AND ${TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS}
                       AND ids.all_valid
                      ELSE false END AS valid
          FROM (
            SELECT count(*) AS n,
                   COALESCE(bool_and(jsonb_typeof(t.id) = 'string'
                     AND ${validStringSql("t.id #>> '{}'", TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIER_LENGTH)}), false)
                     AS all_valid,
                   string_agg(t.id #>> '{}', chr(1) ORDER BY t.ord) AS joined,
                   jsonb_agg(to_jsonb((s.source_identity->>'scheme') || ':' || (t.id #>> '{}'))
                             ORDER BY t.ord)
                     FILTER (WHERE (SELECT keys FROM named_request_keys) IS NOT NULL)
                     AS request_keys
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(s.source_identity->'sourceRecordIds') = 'array'
                   THEN s.source_identity->'sourceRecordIds' ELSE '[]'::jsonb END
            ) WITH ORDINALITY AS t(id, ord)
          ) AS ids
        ) AS v
      ) AS ident
    ),
    copy_sessions AS (
      SELECT other.artifact_id
      FROM own
      JOIN own_artifact ON own_artifact.id = own.artifact_id
      JOIN session_detail AS other
        ON other.harness = own.harness
       AND other.external_session_id = own.external_session_id
       AND other.artifact_id <> own.artifact_id
      JOIN artifacts AS other_artifact ON other_artifact.id = other.artifact_id
      WHERE ${lowerComputeTargetCopySql(org, {
        other: Prisma.sql`other`,
        otherArtifact: Prisma.sql`other_artifact`,
        own: Prisma.sql`own`,
        ownArtifact: Prisma.sql`own_artifact`,
      })}
    ),
    fork_flags AS (
      SELECT p.id, p.identity_key, f.earlier, f.tied
      FROM parsed AS p
      CROSS JOIN own
      CROSS JOIN own_artifact
      CROSS JOIN LATERAL (
        SELECT bool_or(od.session_started_at < own.session_started_at) AS earlier,
               bool_or(od.session_started_at = own.session_started_at) AS tied
        FROM (
          SELECT o.agent_session_id FROM agent_session_token_events AS o
          WHERE o.source_identity = p.source_identity
          UNION
          SELECT o.agent_session_id FROM agent_session_token_events AS o
          WHERE ${storedIsAVersionOfIncomingSql(Prisma.raw("o"), Prisma.raw("p"))}
        ) AS o
        JOIN session_detail AS od ON od.artifact_id = o.agent_session_id
        JOIN artifacts AS oa ON oa.id = o.agent_session_id
        WHERE o.agent_session_id <> own.artifact_id
          AND oa.organization_id = ${org}::uuid
          AND own_artifact.organization_id = ${org}::uuid
          -- A NULL owner matches nothing, so a session with no owner is never
          -- deduped: no owner proves no fork pair (PRD-800, ISS-12744).
          AND oa.created_by_id = own_artifact.created_by_id
          AND NOT (od.harness = own.harness
                   AND od.external_session_id = own.external_session_id)
          AND od.session_started_at <= own.session_started_at
      ) AS f
      WHERE p.claude
    ),
    ambiguous AS (
      SELECT MIN(identity_key COLLATE "C") AS source_key
      FROM fork_flags WHERE tied AND NOT earlier
    ),
    owned_elsewhere AS (
      SELECT p.id FROM parsed AS p
      WHERE EXISTS (
        SELECT 1 FROM agent_session_token_events AS o
        WHERE o.agent_session_id IN (SELECT artifact_id FROM copy_sessions)
          AND o.external_event_id = p.external_event_id
      )
      UNION
      SELECT id FROM fork_flags WHERE earlier
    ),
    ev AS (
      SELECT p.id, p.external_event_id, p.agent_external_id, p.model,
             p.input_tokens, p.output_tokens, p.cache_read_tokens,
             p.cache_write_tokens, p.estimated_cost, p.event_created_at,
             p.identity_key, p.request_keys,
             row_number() OVER (ORDER BY p.id) AS evord,
             CASE WHEN p.estimated_cost IS NULL
                  THEN p.model || ${UNPRICED_PRICE_KEY_SUFFIX} ELSE p.model END
               AS price_key,
             round(extract(epoch FROM p.event_created_at) * 1000) AS at_ms
      FROM parsed AS p
      WHERE NOT EXISTS (SELECT 1 FROM owned_elsewhere AS x WHERE x.id = p.id)
        ${eventTimeSql("p.event_created_at", inputs.window)}
    ),
    units AS (
      SELECT e.evord * 4 + c.position AS ord,
             COALESCE(e.identity_key, 'event:' || e.external_event_id)
               || '#' || c.category AS source_key,
             COALESCE(e.agent_external_id, '') AS agent_key,
             e.price_key, c.category, c.tokens::numeric AS tokens, e.at_ms,
             e.request_keys, e.event_created_at::date AS day,
             e.evord AS event_ord
      FROM ev AS e
      CROSS JOIN LATERAL (VALUES
        (0, ${UsageTokenCategory.Input}::text, e.input_tokens),
        (1, ${UsageTokenCategory.Output}::text, e.output_tokens),
        (2, ${UsageTokenCategory.CacheRead}::text, e.cache_read_tokens),
        (3, ${UsageTokenCategory.CacheWrite}::text, e.cache_write_tokens)
      ) AS c(position, category, tokens)
      WHERE c.tokens > 0
    )
  `;
}

function sessionPriceEventsSql(): Prisma.Sql {
  return Prisma.sql`
    price_events AS (
      SELECT e.evord AS event_ord, e.price_key, e.estimated_cost AS cost
      FROM ev AS e
      WHERE EXISTS (SELECT 1 FROM ev WHERE estimated_cost IS NOT NULL)
    )
  `;
}

function eventTimeSql(
  column: string,
  bounds: { start?: Date; end?: Date }
): Prisma.Sql {
  const start = bounds.start
    ? Prisma.sql` AND ${Prisma.raw(column)} >= ${bounds.start.toISOString()}::timestamp`
    : Prisma.empty;
  const end = bounds.end
    ? Prisma.sql` AND ${Prisma.raw(column)} < ${bounds.end.toISOString()}::timestamp`
    : Prisma.empty;
  return Prisma.sql`${start}${end}`;
}

const UNPRICED_PRICE_KEY_SUFFIX = " (unpriced)";

function validStringSql(value: string, max: number): Prisma.Sql {
  return Prisma.raw(`(char_length(${value}) >= 1
      AND CASE WHEN char_length(${value}) * 2 <= ${max} THEN true
               ELSE char_length(${value}) + regexp_count(${value}, '${ASTRAL_CHARACTER}') <= ${max} END
      AND ${value} ~ '${NON_WHITESPACE_CHARACTER}')`);
}

const ASTRAL_CHARACTER = String.raw`[\U00010000-\U0010FFFF]`;
const NON_WHITESPACE_CHARACTER = String.raw`[^\t\n\u000B\f\r    -     　﻿]`;
