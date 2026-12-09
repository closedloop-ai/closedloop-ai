import {
  DOCUMENT_ROUTE_PREFIX,
  ISSUES_LIST_ROUTE_SEGMENT,
  LEGACY_TYPE_ROUTE_PREFIXES,
  RETIRED_ISSUES_ROUTE_SEGMENT,
} from "@repo/api/src/types/document";

export const LEGACY_ISSUE_LIST_ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
  RETIRED_ISSUES_ROUTE_SEGMENT,
]);

export type LegacyDocumentRouteRewrite = {
  segment: string;
  permanent: boolean;
};

const LEGACY_DOCUMENT_DETAIL_PREFIXES: ReadonlySet<string> = new Set(
  Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat()
);

export function resolveLegacyDocumentRouteRewrite(
  segments: readonly string[],
  routeSegmentIndex: number
): LegacyDocumentRouteRewrite | null {
  const routeSegment = segments[routeSegmentIndex];
  if (!routeSegment) {
    return null;
  }
  if (
    LEGACY_DOCUMENT_DETAIL_PREFIXES.has(routeSegment) &&
    isSingleSlugTail(segments, routeSegmentIndex)
  ) {
    return {
      segment: DOCUMENT_ROUTE_PREFIX,
      permanent: routeSegment === RETIRED_ISSUES_ROUTE_SEGMENT,
    };
  }
  if (LEGACY_ISSUE_LIST_ROUTE_SEGMENTS.has(routeSegment)) {
    return { segment: ISSUES_LIST_ROUTE_SEGMENT, permanent: true };
  }
  return null;
}

function isSingleSlugTail(
  segments: readonly string[],
  routeSegmentIndex: number
): boolean {
  const tail = segments.slice(routeSegmentIndex + 1);
  const [slug, ...rest] = tail;
  if (!slug) {
    return false;
  }
  return rest.length === 0 || (rest.length === 1 && rest[0] === "");
}
