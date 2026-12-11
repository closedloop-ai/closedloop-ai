import {
  boundSearchText,
  MAX_SEARCH_BODY_CHARS,
  MAX_SEARCH_TITLE_CHARS,
} from "@repo/api/src/types/search";
import {
  isStatusTriggerOwned,
  SearchEntityType,
  type StatusTriggerOwnedEntityType,
} from "@repo/api/src/types/search-entity-kind";
import { Prisma } from "@repo/database";
import type { SearchProjectionInput } from "./search-index-service";

export function projectionValuesRow(input: SearchProjectionInput): Prisma.Sql {
  const title = boundSearchText(input.title, MAX_SEARCH_TITLE_CHARS) ?? "";
  const body = boundSearchText(input.body, MAX_SEARCH_BODY_CHARS);
  return Prisma.sql`(
    gen_random_uuid(),
    ${input.organizationId}::uuid,
    ${input.entityType},
    ${input.entityId}::uuid,
    ${title},
    ${body},
    ${input.projectId ? Prisma.sql`${input.projectId}::uuid` : Prisma.sql`NULL`},
    ${input.assigneeId ? Prisma.sql`${input.assigneeId}::uuid` : Prisma.sql`NULL`},
    ${insertedStatusSql(input)},
    ${insertedPrioritySql(input)},
    ${input.updatedAt},
    ${input.slug},
    ${input.entitySubtype},
    ${input.teamId ? Prisma.sql`${input.teamId}::uuid` : Prisma.sql`NULL`},
    ${input.anchorEntityId ? Prisma.sql`${input.anchorEntityId}::uuid` : Prisma.sql`NULL`}
  )`;
}

function insertedStatusSql(input: SearchProjectionInput): Prisma.Sql {
  if (isStatusTriggerOwned(input.entityType)) {
    const readSource = STATUS_SOURCE_READS[input.entityType];
    return Prisma.sql`COALESCE((${readSource(input.entityId, input.organizationId)}), ${input.status})`;
  }
  return Prisma.sql`${input.status}`;
}

function insertedPrioritySql(input: SearchProjectionInput): Prisma.Sql {
  if (
    input.entityType !== SearchEntityType.AgentSession &&
    input.entityType !== SearchEntityType.Branch
  ) {
    return Prisma.sql`${input.priority}`;
  }
  const source = Prisma.sql`FROM "artifacts" AS a WHERE a."id" = ${input.entityId}::uuid AND a."organization_id" = ${input.organizationId}::uuid`;
  return Prisma.sql`CASE WHEN EXISTS (SELECT 1 ${source}) THEN (SELECT a."priority"::text ${source}) ELSE ${input.priority} END`;
}

const STATUS_SOURCE_READS: Record<
  StatusTriggerOwnedEntityType,
  (entityId: string, organizationId: string) => Prisma.Sql
> = {
  [SearchEntityType.Document]: (entityId, organizationId) =>
    Prisma.sql`SELECT a."status" FROM "artifacts" AS a WHERE a."id" = ${entityId}::uuid AND a."organization_id" = ${organizationId}::uuid`,
};
