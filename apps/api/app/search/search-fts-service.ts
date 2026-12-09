import { ProjectStatus } from "@repo/api/src/types/project";
import {
  MAX_UNIFIED_SEARCH_LIMIT,
  type SearchHit,
  SearchMode,
  searchHitDeepLink,
  type UnifiedSearchResponse,
} from "@repo/api/src/types/search";
import {
  isOfferedSearchType,
  OFFERED_SEARCH_ENTITY_TYPES,
  PRIORITY_BEARING_ENTITY_TYPES,
  SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import {
  hasStructuredFilters,
  type IdLookup,
  PRIORITY_ORDINAL,
  type PriorityFilter,
  PriorityFilterKind,
  SearchFilterOperator,
  type SearchFilters,
  type StatusFilter,
  type UpdatedFilter,
} from "@repo/api/src/types/search-query";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import { Prisma, withDb } from "@repo/database";
import {
  sourceVisibleArtifactWhere,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import { withCommentAnchorDocumentSlugs } from "./comment-anchor-document-slugs";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = MAX_UNIFIED_SEARCH_LIMIT;

const NON_ALPHANUMERIC = /[^a-z0-9]+/i;

const MS_PER_DAY = 86_400_000;

export type UnifiedSearchParams = {
  organizationId: string;
  query: string;
  mode: SearchMode;
  types: SearchEntityType[];
  since: Date | null;
  until: Date | null;
  limit: number;
  cursor: UnifiedSearchCursor | null;
  filters: SearchFilters;
  idLookup?: IdLookup;
};

export type UnifiedSearchCursor = {
  rank: number;
  updatedAt: string;
  entityType: string;
  entityId: string;
  ftsStart?: boolean;
};

type CandidateRow = {
  entity_type: string;
  entity_id: string;
  title: string;
  snippet: string;
  rank: number;
  updated_at: Date;
  slug: string | null;
  entity_subtype: string | null;
  team_id: string | null;
  anchor_entity_id: string | null;
};

export const searchFtsService = {
  async searchUnified(
    params: UnifiedSearchParams
  ): Promise<UnifiedSearchResponse> {
    const tsQuery =
      params.query.trim().length === 0
        ? null
        : buildTsQuery(params.mode, params.query);

    const exactOnly =
      params.idLookup !== undefined &&
      tsQuery === null &&
      params.cursor === null &&
      !hasStructuredFilters(params.filters);

    const [ownerIds, projectIds] = exactOnly
      ? [null, null]
      : await Promise.all([
          resolveOwnerFilter(params),
          resolveProjectFilter(params),
        ]);
    if (
      (ownerIds !== null && ownerIds.length === 0) ||
      (projectIds !== null && projectIds.length === 0)
    ) {
      const exactCandidates =
        params.cursor === null ? await runExactLookupQuery(params) : [];
      const exactHits = await authorizeAndMap(
        params.organizationId,
        exactCandidates
      );
      return {
        query: params.query,
        mode: params.mode,
        results: await withCommentAnchorDocumentSlugs(
          params.organizationId,
          exactHits
        ),
        nextCursor: null,
      };
    }
    const fetchLimit = Math.min(params.limit * 2 + 1, MAX_LIMIT * 2 + 1);

    const [exactCandidates, candidates] = await Promise.all([
      runExactLookupQuery(params),
      exactOnly
        ? Promise.resolve<CandidateRow[]>([])
        : runCandidateQuery(params, tsQuery, ownerIds, projectIds, fetchLimit),
    ]);

    const exactKeys = new Set(
      exactCandidates.map((c) => candidateKey(c.entity_type, c.entity_id))
    );
    const ftsCandidates = candidates.filter(
      (c) => !exactKeys.has(candidateKey(c.entity_type, c.entity_id))
    );

    const emitExact = params.cursor === null;
    const authorizedIds = await reauthorizeHits(params.organizationId, [
      ...(emitExact ? exactCandidates : []),
      ...ftsCandidates,
    ]);
    const isAuthorized = (c: CandidateRow) =>
      authorizedIds.has(candidateKey(c.entity_type, c.entity_id));

    const authorizedExact = emitExact
      ? exactCandidates.filter(isAuthorized)
      : [];
    const authorizedFts = ftsCandidates.filter(isAuthorized);

    const remaining = Math.max(0, params.limit - authorizedExact.length);
    const results: SearchHit[] = [
      ...authorizedExact.map(toSearchHit),
      ...authorizedFts.slice(0, remaining).map(toSearchHit),
    ];

    return {
      query: params.query,
      mode: params.mode,
      results: await withCommentAnchorDocumentSlugs(
        params.organizationId,
        results
      ),
      nextCursor: nextCursorFor(
        params,
        candidates,
        authorizedFts,
        fetchLimit,
        authorizedExact.length
      ),
    };
  },
};

async function authorizeAndMap(
  organizationId: string,
  candidates: CandidateRow[]
): Promise<SearchHit[]> {
  if (candidates.length === 0) {
    return [];
  }
  const authorizedIds = await reauthorizeHits(organizationId, candidates);
  return candidates
    .filter((c) => authorizedIds.has(candidateKey(c.entity_type, c.entity_id)))
    .map(toSearchHit);
}

function runExactLookupQuery(
  params: UnifiedSearchParams
): Promise<CandidateRow[]> {
  const lookup = params.idLookup;
  if (lookup === undefined) {
    return Promise.resolve([]);
  }
  const matchClauses: Prisma.Sql[] = [];
  if (lookup.uuid !== undefined) {
    matchClauses.push(Prisma.sql`"entity_id" = ${lookup.uuid}::uuid`);
  }
  if (lookup.slug !== undefined) {
    const aliasSlugs = expandSlugAliases(lookup.slug);
    matchClauses.push(
      Prisma.sql`lower("slug") IN (${Prisma.join(
        aliasSlugs.map((slug) => Prisma.sql`lower(${slug})`)
      )})`
    );
  }
  if (matchClauses.length === 0) {
    return Promise.resolve([]);
  }
  const matchPredicate = Prisma.join(matchClauses, " OR ");
  const typeFilter = corpusTypeFilter(params.types);
  return withDb((db) =>
    db.$queryRaw<CandidateRow[]>(Prisma.sql`
      SELECT
        "entity_type",
        "entity_id"::text AS "entity_id",
        "title",
        "title" AS "snippet",
        1::float8 AS "rank",
        "updated_at",
        "slug",
        "entity_subtype",
        "team_id"::text AS "team_id",
        "anchor_entity_id"::text AS "anchor_entity_id"
      FROM "search_document"
      WHERE "organization_id" = ${params.organizationId}::uuid
        AND (${matchPredicate})
        ${typeFilter}
      ORDER BY "updated_at" DESC, "entity_type" ASC, "entity_id" ASC
      LIMIT ${MAX_LIMIT}
    `)
  );
}

function nextCursorFor(
  params: UnifiedSearchParams,
  candidates: CandidateRow[],
  authorizedFts: CandidateRow[],
  fetchLimit: number,
  exactCount: number
): string | null {
  const ftsSlots = Math.max(0, params.limit - exactCount);
  const moreAuthorized = authorizedFts.length > ftsSlots;
  const scanFilled = candidates.length >= fetchLimit;
  if (!(moreAuthorized || scanFilled)) {
    return null;
  }
  if (ftsSlots === 0 && candidates.length > 0) {
    return encodeCursor(FTS_START_CURSOR);
  }
  const anchor =
    moreAuthorized && ftsSlots > 0
      ? authorizedFts[ftsSlots - 1]
      : candidates.at(-1);
  if (!anchor) {
    return null;
  }
  return encodeCursor({
    rank: anchor.rank,
    updatedAt: anchor.updated_at.toISOString(),
    entityType: anchor.entity_type,
    entityId: anchor.entity_id,
  });
}

function buildTsQuery(mode: SearchMode, query: string): Prisma.Sql {
  if (mode === SearchMode.Prefix) {
    const prefixExpr = toPrefixTsQueryExpression(query);
    if (prefixExpr === null) {
      return Prisma.sql`websearch_to_tsquery('english', ${query})`;
    }
    return Prisma.sql`to_tsquery('english', ${prefixExpr})`;
  }
  return Prisma.sql`websearch_to_tsquery('english', ${query})`;
}

function toPrefixTsQueryExpression(query: string): string | null {
  const tokens = query
    .toLowerCase()
    .split(NON_ALPHANUMERIC)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return null;
  }
  const last = tokens.length - 1;
  return tokens.map((t, i) => (i === last ? `${t}:*` : t)).join(" & ");
}

function runCandidateQuery(
  params: UnifiedSearchParams,
  tsQuery: Prisma.Sql | null,
  ownerIds: string[] | null,
  projectIds: string[] | null,
  fetchLimit: number
): Promise<CandidateRow[]> {
  const typeFilter = corpusTypeFilter(params.types);
  const sinceFilter = params.since
    ? Prisma.sql`AND "updated_at" >= ${params.since}`
    : Prisma.empty;
  const untilFilter = params.until
    ? Prisma.sql`AND "updated_at" <= ${params.until}`
    : Prisma.empty;

  const ftsFilter = tsQuery
    ? Prisma.sql`AND "tsv" @@ ${tsQuery}`
    : Prisma.empty;
  const ownerFilter = ownerPredicate(ownerIds);
  const projectFilter = projectPredicate(projectIds);
  const statusFilter = statusPredicate(params.filters.status);
  const priorityFilter = priorityPredicate(params.filters.priority);
  const updatedFilter = updatedPredicate(params.filters.updated);

  const rankExpr = tsQuery
    ? Prisma.sql`ts_rank_cd("tsv", ${tsQuery})::float8`
    : Prisma.sql`0::float8`;
  const snippetExpr = tsQuery
    ? Prisma.sql`ts_headline(
        'english',
        COALESCE("title", '') || ' ' || COALESCE("body", ''),
        ${tsQuery},
        'MaxWords=18, MinWords=5, ShortWord=2, MaxFragments=1'
      )`
    : Prisma.sql`"title"`;

  return withDb((db) =>
    db.$queryRaw<CandidateRow[]>(Prisma.sql`
      SELECT
        "entity_type",
        "entity_id"::text AS "entity_id",
        "title",
        ${snippetExpr} AS "snippet",
        ${rankExpr} AS "rank",
        "updated_at",
        "slug",
        "entity_subtype",
        "team_id"::text AS "team_id",
        "anchor_entity_id"::text AS "anchor_entity_id"
      FROM "search_document"
      WHERE "organization_id" = ${params.organizationId}::uuid
        ${ftsFilter}
        ${typeFilter}
        ${sinceFilter}
        ${untilFilter}
        ${ownerFilter}
        ${projectFilter}
        ${statusFilter}
        ${priorityFilter}
        ${updatedFilter}
        ${cursorPredicate(params.cursor, tsQuery)}
      ORDER BY "rank" DESC, "updated_at" DESC, "entity_type" ASC, "entity_id" ASC
      LIMIT ${fetchLimit}
    `)
  );
}

function ownerPredicate(ownerIds: string[] | null): Prisma.Sql {
  if (ownerIds === null || ownerIds.length === 0) {
    return Prisma.empty;
  }
  const casted = ownerIds.map((id) => Prisma.sql`${id}::uuid`);
  return Prisma.sql`AND "assignee_id" IN (${Prisma.join(casted)})`;
}

function projectPredicate(projectIds: string[] | null): Prisma.Sql {
  if (projectIds === null || projectIds.length === 0) {
    return Prisma.empty;
  }
  const casted = projectIds.map((id) => Prisma.sql`${id}::uuid`);
  return Prisma.sql`AND "project_id" IN (${Prisma.join(casted)})`;
}

function statusPredicate(status: StatusFilter | undefined): Prisma.Sql {
  if (!status) {
    return Prisma.empty;
  }
  if (status.operator === SearchFilterOperator.Neq) {
    return Prisma.sql`AND ("status" IS DISTINCT FROM ${status.value})`;
  }
  return Prisma.sql`AND "status" = ${status.value}`;
}

function priorityPredicate(priority: PriorityFilter | undefined): Prisma.Sql {
  if (!priority) {
    return Prisma.empty;
  }
  if (priority.kind === PriorityFilterKind.Unset) {
    return priority.operator === SearchFilterOperator.Eq
      ? Prisma.sql`AND "priority" IS NULL AND "entity_type" IN (${Prisma.join([
          ...PRIORITY_BEARING_ENTITY_TYPES,
        ])})`
      : Prisma.sql`AND "priority" IS NOT NULL`;
  }
  const target = PRIORITY_ORDINAL[priority.value];
  const ordinal = priorityOrdinalSql();
  switch (priority.operator) {
    case SearchFilterOperator.Eq:
      return Prisma.sql`AND ${ordinal} = ${target}`;
    case SearchFilterOperator.Neq:
      return Prisma.sql`AND ${ordinal} IS DISTINCT FROM ${target}`;
    case SearchFilterOperator.Gt:
      return Prisma.sql`AND ${ordinal} > ${target}`;
    case SearchFilterOperator.Lt:
      return Prisma.sql`AND ${ordinal} < ${target}`;
    case SearchFilterOperator.Gte:
      return Prisma.sql`AND ${ordinal} >= ${target}`;
    case SearchFilterOperator.Lte:
      return Prisma.sql`AND ${ordinal} <= ${target}`;
    default:
      return Prisma.empty;
  }
}

function priorityOrdinalSql(): Prisma.Sql {
  const whens = Object.entries(PRIORITY_ORDINAL).map(
    ([value, ordinal]) => Prisma.sql`WHEN ${value} THEN ${ordinal}`
  );
  return Prisma.sql`(CASE "priority" ${Prisma.join(whens, " ")} ELSE NULL END)`;
}

function updatedPredicate(updated: UpdatedFilter | undefined): Prisma.Sql {
  if (!updated) {
    return Prisma.empty;
  }
  if (updated.kind === "range") {
    return Prisma.sql`AND "updated_at" >= ${updated.from} AND "updated_at" <= ${updated.to}`;
  }
  switch (updated.operator) {
    case SearchFilterOperator.Gt:
      return Prisma.sql`AND "updated_at" > ${updated.date}`;
    case SearchFilterOperator.Lt:
      return Prisma.sql`AND "updated_at" < ${updated.date}`;
    case SearchFilterOperator.Gte:
      return Prisma.sql`AND "updated_at" >= ${updated.date}`;
    case SearchFilterOperator.Lte:
      return Prisma.sql`AND "updated_at" <= ${updated.date}`;
    default:
      return Prisma.sql`AND "updated_at" >= ${updated.date} AND "updated_at" < ${nextDay(updated.date)}`;
  }
}

function nextDay(date: Date): Date {
  return new Date(date.getTime() + MS_PER_DAY);
}

function resolveOwnerFilter(
  params: UnifiedSearchParams
): Promise<string[] | null> {
  const owner = params.filters.owner;
  if (!owner || owner.length === 0) {
    return Promise.resolve(null);
  }
  return withDb(async (db) => {
    const rows = await db.user.findMany({
      where: {
        organizationId: params.organizationId,
        OR: owner.flatMap((token) => [
          { email: { equals: token, mode: Prisma.QueryMode.insensitive } },
          {
            githubUsername: {
              equals: token,
              mode: Prisma.QueryMode.insensitive,
            },
          },
          { firstName: { equals: token, mode: Prisma.QueryMode.insensitive } },
          { lastName: { equals: token, mode: Prisma.QueryMode.insensitive } },
        ]),
      },
      select: { id: true },
    });
    return [...new Set(rows.map((r) => r.id))];
  });
}

function resolveProjectFilter(
  params: UnifiedSearchParams
): Promise<string[] | null> {
  const project = params.filters.project;
  if (!project) {
    return Promise.resolve(null);
  }
  return withDb(async (db) => {
    const rows = await db.project.findMany({
      where: {
        organizationId: params.organizationId,
        OR: [{ slug: project.value }, { name: project.value }],
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  });
}

function cursorPredicate(
  cursor: UnifiedSearchCursor | null,
  tsQuery: Prisma.Sql | null
): Prisma.Sql {
  if (cursor === null || cursor.ftsStart === true) {
    return Prisma.empty;
  }
  const rank = tsQuery
    ? Prisma.sql`ts_rank_cd("tsv", ${tsQuery})::float8`
    : Prisma.sql`0::float8`;
  const cRank = cursor.rank;
  const cUpdated = new Date(cursor.updatedAt);
  const cType = cursor.entityType;
  const cId = cursor.entityId;
  return Prisma.sql`AND (
    ${rank} < ${cRank}
    OR (${rank} = ${cRank} AND "updated_at" < ${cUpdated})
    OR (${rank} = ${cRank} AND "updated_at" = ${cUpdated} AND "entity_type" > ${cType})
    OR (${rank} = ${cRank} AND "updated_at" = ${cUpdated} AND "entity_type" = ${cType} AND "entity_id"::text > ${cId})
  )`;
}

export async function reauthorizeHits(
  organizationId: string,
  candidates: CandidateRow[]
): Promise<Set<string>> {
  const byType = new Map<string, string[]>();
  for (const c of candidates) {
    const list = byType.get(c.entity_type);
    if (list) {
      list.push(c.entity_id);
    } else {
      byType.set(c.entity_type, [c.entity_id]);
    }
  }

  const transcriptGateOn = byType.has(SearchEntityType.AgentSession)
    ? await isTranscriptSearchEnabled(organizationId)
    : false;

  const authorized = new Set<string>();
  await Promise.all(
    [...byType.entries()].map(async ([entityType, ids]) => {
      const allowedIds = await authorizedIdsForType(
        organizationId,
        entityType,
        ids,
        transcriptGateOn
      );
      for (const id of allowedIds) {
        authorized.add(candidateKey(entityType, id));
      }
    })
  );
  return authorized;
}

function authorizedIdsForType(
  organizationId: string,
  entityType: string,
  ids: string[],
  transcriptGateOn: boolean
): Promise<string[]> {
  if (ids.length === 0) {
    return Promise.resolve([]);
  }
  return withDb(async (db) => {
    switch (entityType) {
      case SearchEntityType.Document: {
        const rows = await db.artifact.findMany({
          where: {
            id: { in: ids },
            organizationId,
            AND: [sourceVisibleArtifactWhere(organizationId)],
          },
          select: { id: true },
        });
        return rows.map((r) => r.id);
      }
      case SearchEntityType.Project: {
        const rows = await db.project.findMany({
          where: {
            id: { in: ids },
            organizationId,
            status: { not: ProjectStatus.Archived },
            AND: [sourceVisibleProjectWhere(organizationId)],
          },
          select: { id: true },
        });
        return rows.map((r) => r.id);
      }
      case SearchEntityType.AgentSession: {
        if (!transcriptGateOn) {
          return [];
        }
        const rows = await db.sessionDetail.findMany({
          where: {
            artifactId: { in: ids },
            artifact: { is: { organizationId } },
          },
          select: { artifactId: true },
        });
        return rows.map((r) => r.artifactId);
      }
      case SearchEntityType.Comment: {
        const rows = await db.comment.findMany({
          where: {
            id: { in: ids },
            deletedAt: null,
            thread: {
              is: {
                organizationId,
                artifact: { is: sourceVisibleArtifactWhere(organizationId) },
              },
            },
            NOT: {
              thread: {
                is: {
                  artifact: {
                    is: { branch: { is: { deletedAt: { not: null } } } },
                  },
                },
              },
            },
          },
          select: { id: true },
        });
        return rows.map((r) => r.id);
      }
      case SearchEntityType.PullRequest: {
        const rows = await db.pullRequestDetail.findMany({
          where: {
            id: { in: ids },
            organizationId,
            branchArtifact: { is: { branch: { is: { deletedAt: null } } } },
          },
          select: { id: true },
        });
        return rows.map((r) => r.id);
      }
      case SearchEntityType.Branch: {
        const rows = await db.branchDetail.findMany({
          where: { artifactId: { in: ids }, organizationId, deletedAt: null },
          select: { artifactId: true },
        });
        return rows.map((r) => r.artifactId);
      }
      case SearchEntityType.AgentComponent: {
        const rows = await db.agentComponent.findMany({
          where: { id: { in: ids }, organizationId, uninstalledAt: null },
          select: { id: true },
        });
        return rows.map((r) => r.id);
      }
      default:
        return [];
    }
  });
}

function isTranscriptSearchEnabled(organizationId: string): Promise<boolean> {
  return withDb(async (db) => {
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { searchIncludeTranscripts: true },
    });
    return org?.searchIncludeTranscripts ?? false;
  });
}

function candidateKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function toSearchHit(row: CandidateRow): SearchHit {
  const entityType = row.entity_type as SearchEntityType;
  const hit: SearchHit = {
    entityType,
    entityId: row.entity_id,
    title: row.title,
    snippet: row.snippet.trim().length > 0 ? row.snippet : row.title,
    rank: row.rank,
    updatedAt: row.updated_at,
    deepLink: searchHitDeepLink(entityType, row.entity_id),
  };
  if (row.slug != null) {
    hit.slug = row.slug;
  }
  if (row.entity_subtype != null) {
    hit.entitySubtype = row.entity_subtype;
  }
  if (row.team_id != null) {
    hit.teamId = row.team_id;
  }
  if (row.anchor_entity_id != null) {
    hit.anchorEntityId = row.anchor_entity_id;
  }
  return hit;
}

function encodeCursor(cursor: UnifiedSearchCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(raw: string): UnifiedSearchCursor | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as Partial<UnifiedSearchCursor>;
    if (
      typeof parsed.rank === "number" &&
      Number.isFinite(parsed.rank) &&
      typeof parsed.updatedAt === "string" &&
      !Number.isNaN(new Date(parsed.updatedAt).getTime()) &&
      typeof parsed.entityType === "string" &&
      typeof parsed.entityId === "string"
    ) {
      const cursor: UnifiedSearchCursor = {
        rank: parsed.rank,
        updatedAt: parsed.updatedAt,
        entityType: parsed.entityType,
        entityId: parsed.entityId,
      };
      if (parsed.ftsStart === true) {
        cursor.ftsStart = true;
      }
      return cursor;
    }
    return null;
  } catch {
    return null;
  }
}

const FTS_START_CURSOR: UnifiedSearchCursor = {
  rank: 0,
  updatedAt: new Date(0).toISOString(),
  entityType: "",
  entityId: "",
  ftsStart: true,
};

export function clampSearchLimit(raw: number | null): number {
  if (raw === null || Number.isNaN(raw)) {
    return DEFAULT_LIMIT;
  }
  return Math.max(1, Math.min(Math.floor(raw), MAX_LIMIT));
}

function corpusTypeFilter(types: SearchEntityType[]): Prisma.Sql {
  const offered =
    types.length > 0
      ? types.filter(isOfferedSearchType)
      : OFFERED_SEARCH_ENTITY_TYPES;
  if (offered.length === 0) {
    return Prisma.sql`AND FALSE`;
  }
  return Prisma.sql`AND "entity_type" IN (${Prisma.join(offered)})`;
}
