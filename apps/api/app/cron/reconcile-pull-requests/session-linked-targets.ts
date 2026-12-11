import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma, withDb } from "@repo/database";
import { DESKTOP_PR_FETCHABLE_FACT_COLUMNS } from "@/lib/desktop-pull-request-facts";
import {
  RECONCILE_COVERAGE_GAP_BATCH,
  RECONCILE_DESKTOP_STUB_ATTEMPT_DEBOUNCE_MS,
  RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS,
} from "./constants";
import { DELIVERY_COVERAGE_LOC_FIELDS } from "./delivery-coverage-predicate";

export const RECONCILE_SESSION_LINKED_TARGET_BATCH = 25;

export const RECONCILE_VERIFIED_TAIL_BATCH_RESERVE = 13;

export type SessionLinkedPullRequestTarget = {
  pullRequestDetailId: string;
  branchArtifactId: string;
  number: number;
};

export type SelectSessionLinkedPullRequestTargetsInput = {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  now: Date;
  limit?: number;
  branchArtifactId?: string;
  pullRequestDetailId?: string;
  ignoreAttemptDebounce?: boolean;
};

type SessionLinkedPullRequestTargetRow = {
  id: string;
  branchArtifactId: string;
  number: number;
};

export async function selectSessionLinkedPullRequestTargets(
  input: SelectSessionLinkedPullRequestTargetsInput
): Promise<SessionLinkedPullRequestTarget[]> {
  const repositoryFullName = normalizeRepoFullName(input.repositoryFullName);
  const staleBefore = new Date(
    input.now.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS
  );
  const batch = Math.max(
    1,
    input.limit ?? RECONCILE_SESSION_LINKED_TARGET_BATCH
  );
  const stubBudget = Math.max(0, batch - RECONCILE_VERIFIED_TAIL_BATCH_RESERVE);
  const stubs =
    stubBudget === 0 || input.ignoreAttemptDebounce
      ? []
      : await selectTargetRows(
          input,
          repositoryFullName,
          stubOnlyAttemptEligibilitySql(input, staleBefore),
          stubBudget
        );
  const ordinary = await selectTargetRows(
    input,
    repositoryFullName,
    ordinaryAttemptEligibilitySql(input, staleBefore),
    batch - stubs.length
  );
  return [...stubs, ...ordinary].map((row) => ({
    pullRequestDetailId: row.id,
    branchArtifactId: row.branchArtifactId,
    number: row.number,
  }));
}

async function selectTargetRows(
  input: SelectSessionLinkedPullRequestTargetsInput,
  repositoryFullName: string,
  eligibilitySql: Prisma.Sql,
  limit: number
): Promise<SessionLinkedPullRequestTargetRow[]> {
  if (limit <= 0) {
    return [];
  }
  return await withDb((db) =>
    db.$queryRaw<SessionLinkedPullRequestTargetRow[]>(Prisma.sql`
      SELECT
        prd.id,
        prd.branch_artifact_id AS "branchArtifactId",
        prd.number
      FROM pull_request_detail prd
      INNER JOIN artifacts branch
        ON branch.id = prd.branch_artifact_id
        AND branch.organization_id = ${input.organizationId}::uuid
        AND branch.type = ${ArtifactType.Branch}::"ArtifactType"
      WHERE prd.organization_id = ${input.organizationId}::uuid
        AND ${repositoryScopeSql(input.repositoryId, repositoryFullName)}
        AND ${exactTargetScopeSql(input)}
        AND ${eligibilitySql}
        AND ${sessionLinkEvidenceSql(input.organizationId, repositoryFullName)}
      ORDER BY
        prd.last_verified_at ASC NULLS FIRST,
        prd.last_refresh_attempt_at ASC NULLS FIRST,
        prd.github_updated_at DESC NULLS LAST,
        prd.id ASC
      LIMIT ${limit}
    `)
  );
}

function exactTargetScopeSql(
  input: SelectSessionLinkedPullRequestTargetsInput
): Prisma.Sql {
  if (input.branchArtifactId && input.pullRequestDetailId) {
    return Prisma.sql`prd.branch_artifact_id = ${input.branchArtifactId}::uuid
      AND branch.id = ${input.branchArtifactId}::uuid
      AND prd.id = ${input.pullRequestDetailId}::uuid`;
  }
  if (input.branchArtifactId) {
    return Prisma.sql`prd.branch_artifact_id = ${input.branchArtifactId}::uuid
      AND branch.id = ${input.branchArtifactId}::uuid`;
  }
  if (input.pullRequestDetailId) {
    return Prisma.sql`prd.id = ${input.pullRequestDetailId}::uuid`;
  }
  return Prisma.sql`TRUE`;
}

function ordinaryAttemptEligibilitySql(
  input: SelectSessionLinkedPullRequestTargetsInput,
  staleBefore: Date
): Prisma.Sql {
  if (input.ignoreAttemptDebounce) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`(
    prd.last_refresh_attempt_at IS NULL
    OR prd.last_refresh_attempt_at < ${staleBefore}
  )`;
}

function stubOnlyAttemptEligibilitySql(
  input: SelectSessionLinkedPullRequestTargetsInput,
  staleBefore: Date
): Prisma.Sql {
  const stubStaleBefore = new Date(
    input.now.getTime() - RECONCILE_DESKTOP_STUB_ATTEMPT_DEBOUNCE_MS
  );
  return Prisma.sql`(
    prd.fetch_mechanism = ${GitHubFetchMechanism.DesktopSync}
    AND ${desktopRowWithNoFetchableFactsSql()}
    AND prd.last_refresh_attempt_at < ${stubStaleBefore}
    AND NOT ${ordinaryAttemptEligibilitySql(input, staleBefore)}
  )`;
}

function desktopRowWithNoFetchableFactsSql(): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    DESKTOP_PR_FETCHABLE_FACT_COLUMNS.map(
      (column) => Prisma.sql`prd.${Prisma.raw(column)} IS NULL`
    ),
    " AND "
  )})`;
}

function repositoryScopeSql(
  repositoryId: string | null,
  repositoryFullName: string
): Prisma.Sql {
  if (repositoryId) {
    return Prisma.sql`(
      prd.repository_id = ${repositoryId}::uuid
      OR (
        prd.repository_id IS NULL
        AND prd.repository_full_name = ${repositoryFullName}
      )
    )`;
  }
  return Prisma.sql`prd.repository_id IS NULL AND prd.repository_full_name = ${repositoryFullName}`;
}

function commandDerivedPrIdentitySql(repositoryFullName: string): Prisma.Sql {
  return Prisma.sql`(
    (
      link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionPr}
      AND lower(trim(link.metadata ->> 'repositoryFullName')) = ${repositoryFullName}
      AND ${prNumberMatchesPullRequestSql(Prisma.sql`link.metadata ->> 'prNumber'`)}
      AND NOT (
        COALESCE(link.metadata ? 'method', FALSE)
        AND link.metadata ->> 'method' IN (
          ${ArtifactRefMethod.PrMentionInProse},
          ${ArtifactRefMethod.BranchMentionInProse}
        )
      )
    )
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(link.metadata -> 'prRefs') = 'array'
            THEN link.metadata -> 'prRefs'
          ELSE '[]'::jsonb
        END
      ) AS pr_ref(value)
      WHERE lower(trim(pr_ref.value ->> 'repositoryFullName')) = ${repositoryFullName}
        AND ${prNumberMatchesPullRequestSql(Prisma.sql`pr_ref.value ->> 'prNumber'`)}
        AND NOT (
          COALESCE(pr_ref.value ? 'method', FALSE)
          AND pr_ref.value ->> 'method' IN (
            ${ArtifactRefMethod.PrMentionInProse},
            ${ArtifactRefMethod.BranchMentionInProse}
          )
        )
    )
  )`;
}

function sessionBranchLinkSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`link.organization_id = ${organizationId}::uuid
    AND link.target_id = branch.id
    AND link.link_type = ${LinkType.RelatesTo}::"LinkType"
    AND (
      link.branch_participation IS NULL
      OR link.branch_participation = ${BranchParticipationKind.Wrote}
    )`;
}

function sessionBranchPushLinkSql(): Prisma.Sql {
  return Prisma.sql`(
    link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionBranch}
    OR COALESCE(
      jsonb_typeof(link.metadata -> 'linkKinds') = 'array'
      AND (link.metadata -> 'linkKinds') ? ${SessionArtifactLinkKind.SessionBranch},
      FALSE
    )
  )
  AND NOT (
    COALESCE(link.metadata ? 'method', FALSE)
    AND link.metadata ->> 'method' IN (
      ${ArtifactRefMethod.PrMentionInProse},
      ${ArtifactRefMethod.BranchMentionInProse}
    )
  )`;
}

function commandDerivedPrLinkSql(repositoryFullName: string): Prisma.Sql {
  return Prisma.sql`(
    link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionPr}
    OR COALESCE(
      jsonb_typeof(link.metadata -> 'linkKinds') = 'array'
      AND (link.metadata -> 'linkKinds') ? ${SessionArtifactLinkKind.SessionPrSet},
      FALSE
    )
  )
  AND ${commandDerivedPrIdentitySql(repositoryFullName)}`;
}

function sessionProsePrLinkSql(
  organizationId: string,
  repositoryFullName: string
): Prisma.Sql {
  return Prisma.sql`prose_link.organization_id = ${organizationId}::uuid
    AND prose_link.target_id = branch.id
    AND prose_link.link_type = ${LinkType.RelatesTo}::"LinkType"
    AND (
      prose_link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionPrProse}
      OR COALESCE(
        jsonb_typeof(prose_link.metadata -> 'linkKinds') = 'array'
        AND (prose_link.metadata -> 'linkKinds') ? ${SessionArtifactLinkKind.SessionPrProse},
        FALSE
      )
    )
    AND (
      (
        lower(trim(prose_link.metadata ->> 'repositoryFullName')) = ${repositoryFullName}
        AND ${prNumberMatchesPullRequestSql(Prisma.sql`prose_link.metadata ->> 'prNumber'`)}
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE
            WHEN jsonb_typeof(prose_link.metadata -> 'prRefs') = 'array'
              THEN prose_link.metadata -> 'prRefs'
            ELSE '[]'::jsonb
          END
        ) AS prose_ref(value)
        WHERE lower(trim(prose_ref.value ->> 'repositoryFullName')) = ${repositoryFullName}
          AND ${prNumberMatchesPullRequestSql(Prisma.sql`prose_ref.value ->> 'prNumber'`)}
          AND (
            NOT COALESCE(prose_ref.value ? 'method', FALSE)
            OR prose_ref.value ->> 'method' IN (
              ${ArtifactRefMethod.PrMentionInProse},
              ${ArtifactRefMethod.BranchMentionInProse}
            )
          )
      )
    )`;
}

function prNumberMatchesPullRequestSql(valueSql: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${valueSql}) ~ '^[0-9]{1,10}$'
    AND (${valueSql})::bigint <= ${POSTGRES_INT4_MAX}
    AND (${valueSql})::bigint = prd.number`;
}

const POSTGRES_INT4_MAX = 2_147_483_647;

function desktopOriginArmSql(): Prisma.Sql {
  return Prisma.sql`(
    prd.desktop_originated
    OR prd.fetch_mechanism = ${GitHubFetchMechanism.DesktopSync}
  )`;
}

function commandDerivedSessionPrEvidenceSql(
  organizationId: string,
  repositoryFullName: string
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM artifact_links link
    INNER JOIN artifacts source
      ON source.id = link.source_id
      AND source.organization_id = ${organizationId}::uuid
      AND source.type = ${ArtifactType.Session}::"ArtifactType"
    INNER JOIN session_detail session
      ON session.artifact_id = source.id
    WHERE ${sessionBranchLinkSql(organizationId)}
      AND ${commandDerivedPrLinkSql(repositoryFullName)}
  )`;
}

export function sessionLinkEvidenceSql(
  organizationId: string,
  repositoryFullName: string
): Prisma.Sql {
  return Prisma.sql`(
    ${commandDerivedSessionPrEvidenceSql(organizationId, repositoryFullName)}
    OR (
      ${desktopOriginArmSql()}
      AND EXISTS (
        SELECT 1
        FROM artifact_links link
        INNER JOIN artifacts source
          ON source.id = link.source_id
          AND source.organization_id = ${organizationId}::uuid
          AND source.type = ${ArtifactType.Session}::"ArtifactType"
        INNER JOIN session_detail session
          ON session.artifact_id = source.id
        WHERE ${sessionBranchLinkSql(organizationId)}
          AND ${sessionBranchPushLinkSql()}
      )
      AND NOT EXISTS (
        SELECT 1
        FROM artifact_links prose_link
        INNER JOIN artifacts source
          ON source.id = prose_link.source_id
          AND source.organization_id = ${organizationId}::uuid
          AND source.type = ${ArtifactType.Session}::"ArtifactType"
        INNER JOIN session_detail session
          ON session.artifact_id = source.id
        WHERE ${sessionProsePrLinkSql(organizationId, repositoryFullName)}
      )
    )
  )`;
}

function deliveryCoverageGapSql(): Prisma.Sql {
  return Prisma.sql`(
    NOT prd.is_current
    AND (${Prisma.join(
      DELIVERY_COVERAGE_LOC_FIELDS.map(
        ({ column }) => Prisma.sql`prd.${Prisma.raw(column)} IS NULL`
      ),
      " OR "
    )})
  )`;
}

export async function selectCoverageGapPullRequestTargets(input: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  now: Date;
  limit?: number;
}): Promise<SessionLinkedPullRequestTarget[]> {
  const repositoryFullName = normalizeRepoFullName(input.repositoryFullName);
  const staleBefore = new Date(
    input.now.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS
  );
  const limit = Math.max(1, input.limit ?? RECONCILE_COVERAGE_GAP_BATCH);
  const rows = await withDb((db) =>
    db.$queryRaw<SessionLinkedPullRequestTargetRow[]>(Prisma.sql`
      SELECT
        prd.id,
        prd.branch_artifact_id AS "branchArtifactId",
        prd.number
      FROM pull_request_detail prd
      INNER JOIN artifacts branch
        ON branch.id = prd.branch_artifact_id
        AND branch.organization_id = ${input.organizationId}::uuid
        AND branch.type = ${ArtifactType.Branch}::"ArtifactType"
      WHERE prd.organization_id = ${input.organizationId}::uuid
        AND ${coverageGapRepositoryScopeSql(
          input.repositoryId,
          repositoryFullName
        )}
        AND ${deliveryCoverageGapSql()}
        AND (
          prd.last_refresh_attempt_at IS NULL
          OR prd.last_refresh_attempt_at < ${staleBefore}
        )
        AND ${coverageSessionPrEvidenceSql({
          organizationId: input.organizationId,
          repositoryId: input.repositoryId,
          repositoryFullName,
        })}
      ORDER BY
        prd.last_verified_at ASC NULLS FIRST,
        prd.last_refresh_attempt_at ASC NULLS FIRST,
        prd.github_updated_at DESC NULLS LAST,
        prd.id ASC
      LIMIT ${limit}
    `)
  );
  return rows.map((row) => ({
    pullRequestDetailId: row.id,
    branchArtifactId: row.branchArtifactId,
    number: row.number,
  }));
}

export function coverageGapRepositoryScopeSql(
  repositoryId: string | null,
  repositoryFullName: string
): Prisma.Sql {
  if (repositoryId) {
    return Prisma.sql`prd.repository_id = ${repositoryId}::uuid`;
  }
  return Prisma.sql`prd.repository_id IS NULL AND prd.repository_full_name = ${repositoryFullName}`;
}

function coverageSessionLinkSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`link.organization_id = ${organizationId}::uuid
    AND link.target_id = branch.id
    AND link.link_type = ${LinkType.RelatesTo}::"LinkType"`;
}

function coverageSessionPrEvidenceSql(input: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
}): Prisma.Sql {
  const linkSource = Prisma.sql`FROM artifact_links link
    INNER JOIN artifacts source
      ON source.id = link.source_id
      AND source.organization_id = ${input.organizationId}::uuid
      AND source.type = ${ArtifactType.Session}::"ArtifactType"
    INNER JOIN session_detail session
      ON session.artifact_id = source.id`;
  return Prisma.sql`(
    EXISTS (
      SELECT 1
      ${linkSource}
      WHERE ${coverageSessionLinkSql(input.organizationId)}
        AND ${commandDerivedPrLinkSql(input.repositoryFullName)}
    )
    OR (
      (
        SELECT count(*)
        FROM pull_request_detail sibling
        WHERE sibling.branch_artifact_id = branch.id
      ) = 1
      AND EXISTS (
        SELECT 1
        FROM branch_detail branch_scope
        WHERE branch_scope.artifact_id = branch.id
          AND ${branchDetailRepositoryScopeSql(
            input.repositoryId,
            input.repositoryFullName
          )}
      )
      AND EXISTS (
        SELECT 1
        ${linkSource}
        WHERE ${coverageSessionLinkSql(input.organizationId)}
          AND ${legacyUniqueBranchPrLinkSql()}
      )
    )
  )`;
}

function legacyUniqueBranchPrLinkSql(): Prisma.Sql {
  return Prisma.sql`(
    link.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionPr}
    AND NOT (link.metadata ? 'prRefs')
    AND NOT (link.metadata ? 'prNumber')
    AND NOT (link.metadata ? 'repositoryFullName')
    AND NOT COALESCE(
      jsonb_typeof(link.metadata -> 'linkKinds') = 'array'
      AND (link.metadata -> 'linkKinds') ? ${SessionArtifactLinkKind.SessionPrSet},
      FALSE
    )
  )`;
}

function branchDetailRepositoryScopeSql(
  repositoryId: string | null,
  repositoryFullName: string
): Prisma.Sql {
  if (repositoryId) {
    return Prisma.sql`branch_scope.repository_id = ${repositoryId}::uuid`;
  }
  return Prisma.sql`branch_scope.repository_full_name = ${repositoryFullName}`;
}
