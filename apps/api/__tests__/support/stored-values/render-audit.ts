import { pathToFileURL } from "node:url";
import { Prisma } from "@repo/database";
import { z } from "zod";
import { STORED_VALUES } from "@/app/stored-values/registry";
import {
  type StoredValue,
  StoredValueKey,
} from "@/app/stored-values/stored-value-types";
import { resolvedTargetsSql } from "@/app/stored-values/subject-resolvers";
import { lastActivityOracleSql } from "./derived-branch-oracle/last-activity";
import { pullRequestAndChangesOracleSql } from "./derived-branch-oracle/pull-request-and-changes";
import { repositoryAuthorityOracleSql } from "./derived-branch-oracle/repository-authority";
import { sessionLinkFactsOracleSql } from "./derived-branch-oracle/session-link-facts";
import { verifiedPublicationOracleSql } from "./derived-branch-oracle/verified-publication";

export type StoredValueOracleSql = (
  organizationId: string,
  targetIds?: readonly string[]
) => Prisma.Sql;

export const STORED_VALUE_ORACLES: Readonly<
  Record<StoredValueKey, StoredValueOracleSql>
> = {
  [StoredValueKey.SessionLinkFacts]: sessionLinkFactsOracleSql,
  [StoredValueKey.VerifiedPublication]: verifiedPublicationOracleSql,
  [StoredValueKey.RepositoryAuthority]: repositoryAuthorityOracleSql,
  [StoredValueKey.PullRequestAndChanges]: pullRequestAndChangesOracleSql,
  [StoredValueKey.LastActivity]: lastActivityOracleSql,
};

export function oracleJoinStoredSql(
  value: StoredValue,
  oracle: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`
        FROM (${oracle}) oracle
        INNER JOIN ${Prisma.raw(`"${value.target.table}"`)} stored
          ON stored.${Prisma.raw(`"${value.target.keyColumn}"`)}::text = oracle.target_id`;
}

export function renderStoredValueAuditSql(
  values: readonly StoredValue[] = STORED_VALUES
): string {
  return inlineSql(Prisma.sql`
    WITH subjects AS MATERIALIZED (
      SELECT value_key, subject_kind, subject_key, min(marked_at) AS marked_at
      FROM stored_value_marks
      WHERE value_key = ANY (${values.map((value) => value.key)}::text[])
      GROUP BY value_key, subject_kind, subject_key
    ),
    pending AS MATERIALIZED (
      SELECT dirty.value_key, dirty.target_key, min(dirty.since) AS since
      FROM (
        SELECT value_key, target_key, first_dirtied_at AS since
        FROM stored_value_queue
        WHERE parked_at IS NULL
        UNION ALL
        SELECT resolved.value_key, resolved.target_key, resolved.marked_at
        FROM (${resolvedTargetsSql()}) resolved
      ) dirty
      GROUP BY dirty.value_key, dirty.target_key
    ),
    parked AS MATERIALIZED (
      SELECT value_key, target_key
      FROM stored_value_queue
      WHERE parked_at IS NOT NULL
    )
    SELECT org.id AS organization_id, audit.*
    FROM organizations org
    CROSS JOIN LATERAL (
      ${Prisma.join(values.map(valueAuditSql), " UNION ALL ")}
    ) audit
    WHERE audit.checked > 0
    ORDER BY audit.settled_mismatches DESC, audit.pending DESC,
             org.id, audit.value_key`);
}

export function renderStoredValueAuditScript(): string {
  return `${AUDIT_SCRIPT_HEADER}
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '${AUDIT_STATEMENT_TIMEOUT}';
${renderStoredValueAuditSql()};
ROLLBACK;
`;
}

const AUDITED_ORGANIZATION = "00000000-0000-4000-8000-0000a0d17000";
const AUDIT_SAMPLE_SIZE = 20;
const AUDIT_STATEMENT_TIMEOUT = "30min";

const AUDIT_SCRIPT_HEADER = `-- ISS-13964 (PLN-2267 T-7.6, AC-025): stored Branch values against their oracles.
-- Rendered by apps/api/__tests__/support/stored-values/render-audit.ts; do not edit.
--
-- Read-only: one SELECT in a READ ONLY transaction. It writes nothing, takes
-- no lock a reader does not take, and creates no temporary object.
--
-- Run it after the pre-switch sweep has settled. The gate is
-- settled_mismatches = 0 on every row. pending and oldest_pending_age report
-- the Branches the drain has not reached yet; they are not mismatches.
-- parked reports the Branches whose recompute the drain gave up on. Nothing
-- retries them, so they are compared, and a wrong one is a settled mismatch.
--
-- Cost: every value's live derivation once for every Branch of every
-- organization, the work one full drain sweep does, plus one pass over the
-- marks and the queue. Measured at 8 s for one organization of 4,000 Branches
-- on a local PostgreSQL 16; production sizes are not measured. The statement
-- timeout below ends a run that takes longer. To run it one organization at a
-- time, add
--   AND org.id = '<organization id>'
-- to the final WHERE.`;

function valueAuditSql(value: StoredValue): Prisma.Sql {
  const row = (alias: string) =>
    Prisma.raw(
      `ROW(${value.columns.map((column) => `${alias}."${column}"`).join(", ")})`
    );
  const mismatch = Prisma.sql`pending.target_key IS NULL
               AND ${row("stored")} IS DISTINCT FROM ${row("oracle")}`;
  return Prisma.sql`
      SELECT ${value.key} AS value_key,
             count(*) AS checked,
             count(*) FILTER (WHERE pending.target_key IS NOT NULL) AS pending,
             count(*) FILTER (WHERE parked.target_key IS NOT NULL) AS parked,
             count(*) FILTER (WHERE ${mismatch}) AS settled_mismatches,
             (array_agg(oracle.target_id ORDER BY oracle.target_id)
               FILTER (WHERE ${mismatch}))[1:${AUDIT_SAMPLE_SIZE}] AS sample_ids,
             max(now() - pending.since) AS oldest_pending_age
      ${oracleJoinStoredSql(value, STORED_VALUE_ORACLES[value.key](AUDITED_ORGANIZATION))}
        LEFT JOIN pending
          ON pending.value_key = ${value.key}
         AND pending.target_key = oracle.target_id
        LEFT JOIN parked
          ON parked.value_key = ${value.key}
         AND parked.target_key = oracle.target_id`;
}

function inlineSql(statement: Prisma.Sql): string {
  return statement.strings.reduce(
    (text, part, index) =>
      `${text}${sqlLiteralSchema.parse(statement.values[index - 1])}${part}`
  );
}

function quoteLiteral(value: string): string {
  if (value === AUDITED_ORGANIZATION) {
    return "org.id";
  }
  if (value.includes(AUDITED_ORGANIZATION)) {
    throw new Error(
      "an oracle composes the organization into a value; the audit cannot correlate it"
    );
  }
  return `'${value.replaceAll("'", "''")}'`;
}

const sqlLiteralSchema = z.union([
  z.string().transform(quoteLiteral),
  z.number().int().transform(String),
  z.boolean().transform((value) => (value ? "TRUE" : "FALSE")),
  z
    .array(z.string())
    .transform((items) => `ARRAY[${items.map(quoteLiteral).join(", ")}]`),
]);

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.stdout.write(renderStoredValueAuditScript());
}
