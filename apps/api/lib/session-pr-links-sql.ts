import { LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";

export function metricSessionPrLinkSql(link: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${link}.link_type = ${LinkType.RelatesTo}::"LinkType"
    AND ${metricSessionPrKindSql(link)}
  )`;
}

export function sessionLinkedPopulationLinkSql(link: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${link}.link_type = ${LinkType.RelatesTo}::"LinkType"
    AND (
      ${metricSessionPrKindSql(link)}
      OR (
        ${linkKindSql(link, SessionArtifactLinkKind.SessionBranch)}
        AND (
          ${link}.metadata -> 'method' IS NULL
          OR ${link}.metadata -> 'method' = 'null'::jsonb
          OR ${link}.metadata ->> 'method' NOT IN (
            ${ArtifactRefMethod.PrMentionInProse},
            ${ArtifactRefMethod.BranchMentionInProse}
          )
        )
      )
    )
  )`;
}

function metricSessionPrKindSql(link: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${link}.metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionPr}
    OR ${linkKindsContainSql(link, SessionArtifactLinkKind.SessionPrSet)}
  )`;
}

function linkKindSql(link: Prisma.Sql, kind: string): Prisma.Sql {
  return Prisma.sql`(
    ${link}.metadata ->> 'linkKind' = ${kind}
    OR ${linkKindsContainSql(link, kind)}
  )`;
}

function linkKindsContainSql(link: Prisma.Sql, kind: string): Prisma.Sql {
  return Prisma.sql`COALESCE(
    jsonb_typeof(${link}.metadata -> 'linkKinds') = 'array'
      AND ${link}.metadata -> 'linkKinds' @> jsonb_build_array(${kind}::text),
    FALSE
  )`;
}

export type SessionPopulation = {
  containsSql: (sessionId: Prisma.Sql) => Prisma.Sql;
};
