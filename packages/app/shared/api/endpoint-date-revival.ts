import {
  ENDPOINT_STRING_ONLY_DATE_KEYS,
  type EndpointStringOnlyDateKeys,
} from "./endpoint-date-revival-table";

const DYNAMIC_SEGMENT = /^\[.*\]$/;
const QUERY_OR_HASH = /[?#]/;
const EMPTY_KEYS: ReadonlySet<string> = new Set<string>();

type CompiledEndpoint = {
  segments: readonly (string | null)[];
  keys: ReadonlySet<string>;
};

const ENDPOINTS_BY_SEGMENT_COUNT: ReadonlyMap<number, CompiledEndpoint[]> =
  groupBySegmentCount(ENDPOINT_STRING_ONLY_DATE_KEYS.map(toCompiledEndpoint));

/**
 * The allowlisted keys this request's endpoint declares only as `string`, and so
 * must NOT be revived into a `Date`.
 *
 * @param requestPath - The path passed to the API client, query string and all.
 * @returns The suppressed keys, or an empty set both for a path this table does
 *   not describe and for a shadow entry — either way the unscoped allowlist
 *   behavior stands for that request.
 */
export function stringOnlyDateKeysForPath(
  requestPath: string
): ReadonlySet<string> {
  const segments = toRequestSegments(requestPath);
  if (segments.length === 0) {
    return EMPTY_KEYS;
  }
  for (const endpoint of ENDPOINTS_BY_SEGMENT_COUNT.get(segments.length) ??
    []) {
    if (matches(endpoint.segments, segments)) {
      return endpoint.keys;
    }
  }
  return EMPTY_KEYS;
}

function toCompiledEndpoint(
  endpoint: EndpointStringOnlyDateKeys
): CompiledEndpoint {
  return {
    keys: new Set(endpoint.keys),
    segments: toSegments(endpoint.route).map((segment) =>
      DYNAMIC_SEGMENT.test(segment) ? null : segment
    ),
  };
}

function toSegments(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0);
}

function toRequestSegments(requestPath: string): string[] {
  const withoutQuery = requestPath.split(QUERY_OR_HASH)[0];
  return toSegments(withoutQuery).map(decodeSegment);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function matches(
  pattern: readonly (string | null)[],
  segments: readonly string[]
): boolean {
  return pattern.every(
    (segment, index) => segment === null || segment === segments[index]
  );
}

function compareSpecificity(
  left: CompiledEndpoint,
  right: CompiledEndpoint
): number {
  for (let index = 0; index < left.segments.length; index += 1) {
    const leftDynamic = left.segments[index] === null;
    const rightDynamic = right.segments[index] === null;
    if (leftDynamic !== rightDynamic) {
      return leftDynamic ? 1 : -1;
    }
  }
  return 0;
}

function groupBySegmentCount(
  endpoints: readonly CompiledEndpoint[]
): Map<number, CompiledEndpoint[]> {
  const grouped = new Map<number, CompiledEndpoint[]>();
  for (const endpoint of endpoints) {
    const count = endpoint.segments.length;
    const existing = grouped.get(count);
    if (existing) {
      existing.push(endpoint);
      continue;
    }
    grouped.set(count, [endpoint]);
  }
  for (const bucket of grouped.values()) {
    bucket.sort(compareSpecificity);
  }
  return grouped;
}
