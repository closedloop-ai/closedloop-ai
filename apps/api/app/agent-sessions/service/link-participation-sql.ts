import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";

export function branchLaneParticipationSql(): Prisma.Sql {
  const metadata = Prisma.sql`al.metadata`;
  const stated = Prisma.sql`al.branch_participation IN (${BranchParticipationKind.Wrote}, ${BranchParticipationKind.Reviewed})`;
  return Prisma.sql`CASE
    WHEN ${stated} THEN al.branch_participation
    WHEN NOT (
      (${hasSessionPrLinkKindSql(metadata)} OR ${hasBranchLinkKindSql(metadata)})
      AND ${sessionPrLinkMetadataValidSql(metadata)}
    ) THEN NULL
    WHEN ${metadata}->>'branchParticipation' IN (${BranchParticipationKind.Wrote}, ${BranchParticipationKind.Reviewed})
      THEN ${metadata}->>'branchParticipation'
    WHEN ${metadata}->'relationTypes' ? ${SessionPrRelationType.Created}
      THEN ${BranchParticipationKind.Wrote}
    WHEN ${metadata}->'relationTypes' ? ${SessionPrRelationType.Reviewed}
      THEN ${BranchParticipationKind.Reviewed}
    WHEN ${metadata}->>'relation' IN (${ArtifactRefRelation.Created}, ${ArtifactRefRelation.Output})
      THEN ${BranchParticipationKind.Wrote}
    WHEN ${metadata}->>'method' = ${ArtifactRefMethod.PrReviewFeedbackCommand}
      OR ${metadata}->>'relation' = ${ArtifactRefRelation.Reviewed}
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(${arrayOrEmptySql(Prisma.sql`${metadata}->'branchLifecycleEvents'`)}) AS lifecycle_event
        WHERE lifecycle_event->>'kind' = ${BranchLifecycleBoundaryKind.ReviewFeedback}
      )
      THEN ${BranchParticipationKind.Reviewed}
    ELSE NULL
  END`;
}

function hasSessionPrLinkKindSql(metadata: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${sessionPrIdentityValidSql(metadata)} AND (
    ${metadata} ? 'prRefs'
    OR (
      NOT COALESCE(${metadata}->'linkKinds' ? ${SessionArtifactLinkKind.SessionPrSet}, false)
      AND COALESCE(${metadata}->>'linkKind' = ${SessionArtifactLinkKind.SessionPr}, false)
      AND (${metadata} ? 'repositoryFullName') = (${metadata} ? 'prNumber')
    )
  ))`;
}

function hasBranchLinkKindSql(metadata: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(
    jsonb_typeof(${metadata}) = 'object'
    AND (NOT (${metadata} ? 'linkKind') OR jsonb_typeof(${metadata}->'linkKind') IN ('string', 'null'))
    AND (
      NOT (${metadata} ? 'linkKinds')
      OR jsonb_typeof(${metadata}->'linkKinds') = 'null'
      OR (
        jsonb_typeof(${metadata}->'linkKinds') = 'array'
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(${arrayOrEmptySql(Prisma.sql`${metadata}->'linkKinds'`)}) AS link_kind
          WHERE jsonb_typeof(link_kind) <> 'string'
        )
      )
    )
    AND (
      ${metadata}->>'linkKind' = ${SessionArtifactLinkKind.SessionBranch}
      OR COALESCE(${metadata}->'linkKinds' ? ${SessionArtifactLinkKind.SessionBranch}, false)
    ),
    false
  )`;
}

function sessionPrIdentityValidSql(metadata: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(
    jsonb_typeof(${metadata}) = 'object'
    AND (
      NOT (${metadata} ? 'linkKind')
      OR ${metadata}->>'linkKind' IN (
        ${SessionArtifactLinkKind.SessionPr},
        ${SessionArtifactLinkKind.SessionPrProse},
        ${SessionArtifactLinkKind.SessionBranch}
      )
    )
    AND (NOT (${metadata} ? 'linkKinds') OR jsonb_typeof(${metadata}->'linkKinds') = 'array')
    AND (NOT (${metadata} ? 'repositoryFullName') OR ${nonEmptyStringSql(Prisma.sql`${metadata}->'repositoryFullName'`)})
    AND (NOT (${metadata} ? 'prNumber') OR ${positiveSafeIntegerSql(Prisma.sql`${metadata}->'prNumber'`)})
    AND (
      NOT (${metadata} ? 'prRefs')
      OR (
        jsonb_typeof(${metadata}->'prRefs') = 'array'
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(${arrayOrEmptySql(Prisma.sql`${metadata}->'prRefs'`)}) AS pr_ref
          WHERE NOT ${prRefValidSql(Prisma.sql`pr_ref`)}
        )
      )
    )
    AND (NOT (${metadata} ? 'relationTypes') OR jsonb_typeof(${metadata}->'relationTypes') = 'array'),
    false
  )`;
}

function sessionPrLinkMetadataValidSql(metadata: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${sessionPrIdentityValidSql(metadata)} AND COALESCE(
    (
      NOT (${metadata} ? 'confidence')
      OR CASE
        WHEN jsonb_typeof(${metadata}->'confidence') = 'number'
          THEN (${metadata}->'confidence')::numeric BETWEEN 0 AND 1
        ELSE false
      END
    )
    AND (NOT (${metadata} ? 'method') OR ${nonEmptyStringSql(Prisma.sql`${metadata}->'method'`)})
    AND (
      NOT (${metadata} ? 'branchLifecycleEvents')
      OR (
        jsonb_typeof(${metadata}->'branchLifecycleEvents') = 'array'
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(${arrayOrEmptySql(Prisma.sql`${metadata}->'branchLifecycleEvents'`)}) AS lifecycle_event
          WHERE NOT ${lifecycleEventValidSql(Prisma.sql`lifecycle_event`)}
        )
      )
    ),
    false
  ))`;
}

function prRefValidSql(ref: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(
    jsonb_typeof(${ref}) = 'object'
    AND ${nonEmptyStringSql(Prisma.sql`${ref}->'repositoryFullName'`)}
    AND ${positiveSafeIntegerSql(Prisma.sql`${ref}->'prNumber'`)}
    AND jsonb_typeof(${ref}->'relationTypes') = 'array'
    AND (NOT (${ref} ? 'method') OR ${nonEmptyStringSql(Prisma.sql`${ref}->'method'`)}),
    false
  )`;
}

function lifecycleEventValidSql(event: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE(
    jsonb_typeof(${event}) = 'object'
    AND (
      NOT (${event} ? 'observedAt')
      OR CASE
        WHEN jsonb_typeof(${event}->'observedAt') = 'string'
          THEN pg_input_is_valid(btrim(${event}->>'observedAt', ' ' || chr(9) || chr(10) || chr(13)), 'timestamptz')
        ELSE false
      END
    )
    AND (NOT (${event} ? 'evidenceId') OR ${nonEmptyStringSql(Prisma.sql`${event}->'evidenceId'`)}),
    false
  )`;
}

function nonEmptyStringSql(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(jsonb_typeof(${value}) = 'string' AND ${value}#>>'{}' <> '')`;
}

function positiveSafeIntegerSql(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN jsonb_typeof(${value}) = 'number'
      THEN (${value})::numeric > 0
        AND (${value})::numeric = trunc((${value})::numeric)
        AND (${value})::numeric <= ${Number.MAX_SAFE_INTEGER}
    ELSE false
  END`;
}

function arrayOrEmptySql(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE WHEN jsonb_typeof(${value}) = 'array' THEN ${value} ELSE '[]'::jsonb END`;
}
