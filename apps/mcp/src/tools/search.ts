import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  GlobalSearchResponse,
  UnifiedSearchResponse,
} from "@repo/api/src/types/search.js";
import {
  MAX_UNIFIED_SEARCH_LIMIT,
  type SearchHit,
  SearchMode,
  searchHitDeepLink,
  searchHitRoute,
} from "@repo/api/src/types/search.js";
import {
  OFFERED_SEARCH_ENTITY_TYPES,
  PHASE_1_SEARCH_ENTITY_TYPES,
  type SearchEntityType,
} from "@repo/api/src/types/search-entity-kind.js";
import {
  hasStructuredFilters,
  parseSearchQuery,
} from "@repo/api/src/types/search-query.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  asRecord,
  DOCUMENT_DOC_HELP,
  extractArrayItems,
  MAX_CURSOR_CHARS,
  type McpUrlBuilder,
  readNumber,
  readString,
  withErrorHandling,
} from "./tool-utils.js";

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 200;

function shapeAssignee(value: unknown) {
  if (!value) {
    return null;
  }
  const raw = asRecord(value);
  return {
    id: readString(raw.id),
    email: readString(raw.email),
    firstName: readString(raw.firstName),
    lastName: readString(raw.lastName),
    avatarUrl: readString(raw.avatarUrl),
  };
}

function shapeSearchDocument(value: unknown, urls: McpUrlBuilder) {
  const row = asRecord(value);
  return {
    id: readString(row.id),
    title: readString(row.title),
    slug: readString(row.slug),
    type: readString(row.type),
    status: readString(row.status),
    priority: readString(row.priority),
    projectName: readString(row.projectName),
    assignee: shapeAssignee(row.assignee),
    updatedAt: readString(row.updatedAt),
    webUrl: urls.buildDocumentUrlFromRecord(row),
  };
}

function shapeSearchProject(value: unknown) {
  const row = asRecord(value);
  return {
    id: readString(row.id),
    name: readString(row.name),
    slug: readString(row.slug),
    status: readString(row.status),
    priority: readString(row.priority),
    teamName: readString(row.teamName),
    teamId: readString(row.teamId),
    assignee: shapeAssignee(row.assignee),
    updatedAt: readString(row.updatedAt),
  };
}

function shapeSearchHit(value: unknown, urls: McpUrlBuilder) {
  const row = asRecord(value);
  const entityType = readString(row.entityType);
  const entityId = readString(row.entityId);
  const resolvedRoute = resolveHitRoute(row, entityType, entityId);
  return {
    entityType,
    entityId,
    title: readString(row.title),
    snippet: readString(row.snippet),
    rank: readNumber(row.rank),
    updatedAt: readString(row.updatedAt),
    webUrl: resolvedRoute === null ? null : urls.withOrgPrefix(resolvedRoute),
  };
}

function resolveHitRoute(
  row: Record<string, unknown>,
  entityType: string | null,
  entityId: string | null
): string | null {
  if (isPhase1SearchEntityType(entityType) && entityId !== null) {
    const hit: SearchHit = {
      entityType: entityType as SearchEntityType,
      entityId,
      title: readString(row.title) ?? "",
      snippet: readString(row.snippet) ?? "",
      rank: readNumber(row.rank) ?? 0,
      updatedAt: new Date(readString(row.updatedAt) ?? 0),
      deepLink: readString(row.deepLink) ?? "",
      slug: readString(row.slug) ?? undefined,
      entitySubtype: readString(row.entitySubtype) ?? undefined,
      teamId: readString(row.teamId) ?? undefined,
      anchorEntityId: readString(row.anchorEntityId) ?? undefined,
    };
    const route = searchHitRoute(hit);
    if (route !== null) {
      return route;
    }
  }
  const deepLink = readString(row.deepLink);
  if (deepLink !== null) {
    return deepLink;
  }
  return isPhase1SearchEntityType(entityType) && entityId !== null
    ? searchHitDeepLink(entityType, entityId)
    : null;
}

function isPhase1SearchEntityType(
  value: string | null
): value is (typeof PHASE_1_SEARCH_ENTITY_TYPES)[number] {
  return (
    value !== null &&
    (PHASE_1_SEARCH_ENTITY_TYPES as readonly string[]).includes(value)
  );
}

async function runLegacySearch(
  apiClient: ApiClient,
  q: string,
  urls: McpUrlBuilder
) {
  const response = await apiClient.get<GlobalSearchResponse>("/search", { q });
  const record = asRecord(response);
  const documents = extractArrayItems<unknown>(record.documents ?? []).map(
    (item) => shapeSearchDocument(item, urls)
  );
  const projects = extractArrayItems<unknown>(record.projects ?? []).map(
    shapeSearchProject
  );
  return {
    query: readString(record.query) ?? q,
    documentCount: documents.length,
    projectCount: projects.length,
    documents,
    projects,
  };
}

async function runUnifiedSearch(
  apiClient: ApiClient,
  q: string,
  mode: SearchMode,
  types: readonly string[],
  limit: number | undefined,
  cursor: string | undefined,
  urls: McpUrlBuilder
) {
  const query: Record<string, string | readonly string[]> = { q, mode };
  const distinctTypes = [...new Set(types)];
  if (distinctTypes.length > 0) {
    query.types = distinctTypes;
  }
  if (limit !== undefined) {
    query.limit = String(limit);
  }
  if (cursor !== undefined) {
    query.cursor = cursor;
  }
  const response = await apiClient.get<UnifiedSearchResponse>("/search", query);
  const record = asRecord(response);
  const results = extractArrayItems<unknown>(record.results ?? []).map((item) =>
    shapeSearchHit(item, urls)
  );
  return {
    mode: readString(record.mode) ?? mode,
    query: readString(record.query) ?? q,
    resultCount: results.length,
    nextCursor: readString(record.nextCursor),
    results,
  };
}

export function registerSearch(
  server: McpServer,
  apiClient: ApiClient,
  urls: McpUrlBuilder
): void {
  server.registerTool(
    "search",
    {
      description: `Full-text search across the platform. Default returns documents (by title, slug, type, tag) and projects (by name, slug, description). Pass \`mode\`/\`types\` — or inline query-language filters in \`q\` such as \`@owner\` or \`status:TODO\` — to run the unified full-text search across documents and projects with ranked results and highlighted snippets. ${DOCUMENT_DOC_HELP} Returned \`slug\` values are the preferred user-facing handles for follow-up calls.`,
      inputSchema: {
        q: z
          .string()
          .min(MIN_QUERY_LENGTH)
          .max(MAX_QUERY_LENGTH)
          .describe(
            `Free-text search query (${MIN_QUERY_LENGTH}-${MAX_QUERY_LENGTH} characters).`
          ),
        mode: z
          .enum([SearchMode.Fulltext, SearchMode.Prefix])
          .optional()
          .describe(
            `Search mode. \`${SearchMode.Fulltext}\` (default) is phrase/operator-aware full-text; \`${SearchMode.Prefix}\` is typeahead (matches a partially-typed trailing word). Supplying this runs the unified corpus search.`
          ),
        types: z
          .array(z.enum(PHASE_1_SEARCH_ENTITY_TYPES))
          .optional()
          .describe(
            `Restrict the unified search to these entity types (${OFFERED_SEARCH_ENTITY_TYPES.join(", ")}). Omit for all. Supplying this runs the unified corpus search.`
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_UNIFIED_SEARCH_LIMIT)
          .optional()
          .describe(
            `Unified-search page size (1-${MAX_UNIFIED_SEARCH_LIMIT}). Applies only to the unified corpus search; omit for the server default. Ignored by the default documents+projects search.`
          ),
        cursor: z
          .string()
          .min(1)
          .max(MAX_CURSOR_CHARS)
          .optional()
          .describe(
            "Continuation token from a prior response's `nextCursor` to fetch the next page of unified results. Supplying this runs the unified corpus search; re-send the same `q`/`mode`/`types` alongside it."
          ),
      },
    },
    ({ q, mode, types, limit, cursor }) =>
      withErrorHandling(async () => {
        const parsed = parseSearchQuery(q);
        const useUnified =
          mode !== undefined ||
          types !== undefined ||
          cursor !== undefined ||
          hasStructuredFilters(parsed.filters);
        const payload = useUnified
          ? await runUnifiedSearch(
              apiClient,
              q,
              mode ?? SearchMode.Fulltext,
              types ?? [],
              limit,
              cursor,
              urls
            )
          : await runLegacySearch(apiClient, q, urls);
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}
