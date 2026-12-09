import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import {
  BRANCH_PUSH_METHOD_VALUES,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { branchListTextCollationSql } from "../branch-list-sql/branch-list-filter-sql";

export function branchOwnerIdentityLateralSql(): Prisma.Sql {
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        observed_push.owner_key AS observed_owner_key,
        observed_push.owner_label AS observed_owner_label,
        observed_push.owner_availability AS observed_owner_availability
      FROM (${observedPushOwnerSql()}) observed_push
    ) branch_owner_identity ON TRUE
  `;
}

export function closedloopPersonKeySql(userIdColumn: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${BranchPersonProvider.ClosedLoop}::text || ':' || ${userIdColumn}::text)`;
}

export function displayUserNameSql(
  user: Prisma.Sql = Prisma.sql`u`
): Prisma.Sql {
  return Prisma.sql`COALESCE(NULLIF(btrim(concat_ws(' ', ${user}.first_name, ${user}.last_name)), ''), ${user}.email)`;
}

function branchPushMethodSql(): Prisma.Sql {
  return Prisma.sql`al.branch_participation_method IN (${Prisma.join([
    ...BRANCH_PUSH_METHOD_VALUES,
  ])})`;
}

export function sessionEvidenceLinkJoinSql(): Prisma.Sql {
  return Prisma.sql`
    FROM artifact_links al
    INNER JOIN artifacts session_artifact
      ON session_artifact.id = al.source_id
    INNER JOIN session_detail sd
      ON sd.artifact_id = session_artifact.id
  `;
}

export function sessionEvidenceLinkPredicateSql(): Prisma.Sql {
  return Prisma.sql`(
    al.organization_id = a.organization_id
    AND al.target_id = a.id
    AND (al.branch_participation IS NULL OR al.branch_participation IN (${BranchParticipationKind.Wrote}, ${BranchParticipationKind.Reviewed}))
    AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
    AND session_artifact.organization_id = a.organization_id
    AND session_artifact.type = ${ArtifactType.Session}::"ArtifactType"
    AND (
      al.metadata ->> 'linkKind' IN (
        ${SessionArtifactLinkKind.SessionPr},
        ${SessionArtifactLinkKind.SessionBranch}
      )
      OR al.metadata -> 'linkKinds' @> ${JSON.stringify([
        SessionArtifactLinkKind.SessionPrSet,
      ])}::jsonb
    )
  )`;
}

function ownerPersonKeySql(): Prisma.Sql {
  return Prisma.sql`(
    CASE
      WHEN gc.user_id IS NOT NULL OR u.id IS NOT NULL
        THEN ${closedloopPersonKeySql(Prisma.sql`session_artifact.created_by_id`)}
    END
  )`;
}

function ownerPersonLabelSql(): Prisma.Sql {
  return Prisma.sql`COALESCE(${displayUserNameSql()}, gc.login)`;
}

export function observedPushOwnerSql(): Prisma.Sql {
  return Prisma.sql`
    WITH push_owner_links AS MATERIALIZED (
      SELECT session_artifact.created_by_id, al.branch_participation_observed_at
      ${branchKeyedSessionEvidenceLinkJoinSql()}
      WHERE ${sessionEvidenceLinkPredicateSql()}
        AND ${branchPushMethodSql()}
    ),
    push_owner_stats AS (
      SELECT count(*) AS total_count,
        count(branch_participation_observed_at) AS dated_count,
        min(branch_participation_observed_at) AS earliest_at
      FROM push_owner_links
    )
    SELECT
      owner.owner_key,
      owner.owner_label,
      CASE
        WHEN b.first_pushed_at IS NULL AND stats.total_count = 0
          THEN ${BranchIdentityAvailability.Complete}::text
        WHEN owner.resolved_count > 0
          AND owner.resolved_count = owner.earliest_count
          AND (b.first_pushed_at IS NOT NULL OR stats.total_count = stats.dated_count)
          THEN ${BranchIdentityAvailability.Complete}::text
        ELSE ${BranchIdentityAvailability.Incomplete}::text
      END AS owner_availability
    FROM push_owner_stats stats
    CROSS JOIN LATERAL (
      SELECT
      (
        array_agg(${ownerPersonKeySql()} ORDER BY ${ownerPersonKeySql()} ${branchListTextCollationSql()})
          FILTER (WHERE ${ownerPersonKeySql()} IS NOT NULL)
      )[1] AS owner_key,
      (
        array_agg(${ownerPersonLabelSql()} ORDER BY ${ownerPersonKeySql()} ${branchListTextCollationSql()})
          FILTER (WHERE ${ownerPersonKeySql()} IS NOT NULL)
      )[1] AS owner_label,
      count(${ownerPersonKeySql()}) AS resolved_count,
      count(*) AS earliest_count
    FROM push_owner_links session_artifact
    LEFT JOIN github_user_connections gc
      ON gc.organization_id = a.organization_id
      AND gc.user_id = session_artifact.created_by_id
    LEFT JOIN users u
      ON u.organization_id = a.organization_id
      AND u.id = session_artifact.created_by_id
    WHERE session_artifact.branch_participation_observed_at IS NOT NULL
      AND (
        stats.dated_count <= 1
        OR session_artifact.branch_participation_observed_at = COALESCE(
          b.first_pushed_at, stats.earliest_at
        )
      )
    ) owner
  `;
}

function branchKeyedSessionEvidenceLinkJoinSql(): Prisma.Sql {
  return Prisma.sql`
    FROM artifact_links al
    CROSS JOIN LATERAL (
      SELECT linked.id, linked.organization_id, linked.type, linked.created_by_id
      FROM artifacts linked
      WHERE linked.id = al.source_id
      OFFSET 0
    ) session_artifact
    INNER JOIN session_detail sd
      ON sd.artifact_id = session_artifact.id
  `;
}
