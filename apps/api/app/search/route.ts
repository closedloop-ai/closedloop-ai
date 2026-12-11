import {
  type GlobalSearchResponse,
  SearchMode,
  UNIFIED_SEARCH_OPT_IN_PARAMS,
  type UnifiedSearchResponse,
} from "@repo/api/src/types/search";
import {
  isSupportedSearchType,
  type SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import {
  hasStructuredFilters,
  type ParsedSearchQuery,
  parseSearchQuery,
} from "@repo/api/src/types/search-query";
import { uuidValidator } from "@/app/compute-targets/validators";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  successResponse,
} from "@/lib/route-utils";
import {
  clampSearchLimit,
  decodeCursor,
  searchFtsService,
  type UnifiedSearchParams,
} from "./search-fts-service";
import { searchService } from "./service";

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 200;

export const GET = withAnyAuth<
  GlobalSearchResponse | UnifiedSearchResponse,
  "/search"
>(async ({ user }, request) => {
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get("q")?.trim();
    const tagId = searchParams.get("tagId")?.trim();

    if (tagId) {
      const parseResult = uuidValidator.safeParse(tagId);
      if (!parseResult.success) {
        return badRequestResponse("tagId must be a valid UUID");
      }
      const results = await searchService.searchByTag(
        user.organizationId,
        tagId
      );
      return successResponse(results);
    }

    if (!query) {
      return badRequestResponse("q is required");
    }
    if (query.length < MIN_QUERY_LENGTH) {
      return badRequestResponse("q must be at least 2 characters");
    }
    if (query.length > MAX_QUERY_LENGTH) {
      return badRequestResponse("q must be 200 characters or fewer");
    }

    const parsed = parseSearchQuery(query);
    if (
      isUnifiedRequest(searchParams) ||
      hasStructuredFilters(parsed.filters)
    ) {
      return handleUnified(user.organizationId, parsed, searchParams);
    }

    const results = await searchService.search(user.organizationId, query);
    return successResponse(results);
  } catch (error) {
    return errorResponse("Failed to search", error);
  }
});

function isUnifiedRequest(searchParams: URLSearchParams): boolean {
  return UNIFIED_SEARCH_OPT_IN_PARAMS.some((param) => searchParams.has(param));
}

async function handleUnified(
  organizationId: string,
  parsed: ParsedSearchQuery,
  searchParams: URLSearchParams
) {
  if (parsed.errors.length > 0) {
    return badRequestResponse(parsed.errors[0].message);
  }
  const rawMode = searchParams.get("mode");
  if (
    rawMode !== null &&
    rawMode !== SearchMode.Fulltext &&
    rawMode !== SearchMode.Prefix
  ) {
    return badRequestResponse(
      `mode must be one of: ${SearchMode.Fulltext}, ${SearchMode.Prefix}`
    );
  }
  const mode: SearchMode =
    rawMode === SearchMode.Prefix ? SearchMode.Prefix : SearchMode.Fulltext;

  const types: SearchEntityType[] = [...(parsed.filters.type?.kinds ?? [])];
  const seenTypes = new Set<SearchEntityType>(types);
  const rawTypes = searchParams.getAll("types");
  for (const value of rawTypes) {
    if (!isSupportedSearchType(value)) {
      return badRequestResponse(`Unsupported types value: ${value}`);
    }
    if (!seenTypes.has(value)) {
      seenTypes.add(value);
      types.push(value);
    }
  }

  const since = parseDate(searchParams.get("since"));
  if (since === "invalid") {
    return badRequestResponse("since must be an ISO-8601 date");
  }
  const until = parseDate(searchParams.get("until"));
  if (until === "invalid") {
    return badRequestResponse("until must be an ISO-8601 date");
  }

  const limit = clampSearchLimit(numberParam(searchParams.get("limit")));
  const rawCursor = searchParams.get("cursor");
  const cursor = rawCursor ? decodeCursor(rawCursor) : null;

  const params: UnifiedSearchParams = {
    organizationId,
    query: parsed.text,
    mode,
    types,
    since,
    until,
    limit,
    cursor,
    filters: parsed.filters,
    idLookup: parsed.idLookup,
  };
  const results = await searchFtsService.searchUnified(params);
  return successResponse(results);
}

function parseDate(raw: string | null): Date | null | "invalid" {
  if (raw === null || raw.trim().length === 0) {
    return null;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? "invalid" : date;
}

function numberParam(raw: string | null): number | null {
  if (raw === null) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? null : parsed;
}
