export const SearchBackfillSource = {
  Documents: "documents",
  Projects: "projects",
  Comments: "comments",
  PullRequests: "pull-requests",
  Branches: "branches",
  AgentComponents: "agent-components",
} as const;
export type SearchBackfillSource =
  (typeof SearchBackfillSource)[keyof typeof SearchBackfillSource];

export const ALL_SEARCH_BACKFILL_SOURCES: readonly SearchBackfillSource[] =
  Object.values(SearchBackfillSource);

const ONLY_PREFIX = "--only";
const ONLY_FLAG = `${ONLY_PREFIX}=`;

const KNOWN_SOURCES: ReadonlySet<string> = new Set(ALL_SEARCH_BACKFILL_SOURCES);

function isSearchBackfillSource(value: string): value is SearchBackfillSource {
  return KNOWN_SOURCES.has(value);
}

export function parseSearchBackfillSources(
  argv: readonly string[]
): SearchBackfillSource[] | undefined {
  const malformed = argv.find(
    (arg) => arg.startsWith(ONLY_PREFIX) && !arg.startsWith(ONLY_FLAG)
  );
  if (malformed !== undefined) {
    throw new Error(
      `[backfill-search-documents] malformed flag "${malformed}"; use ${ONLY_FLAG}<corpus>[,…]`
    );
  }

  const flags = argv.filter((arg) => arg.startsWith(ONLY_FLAG));
  if (flags.length === 0) {
    return;
  }

  const names = flags.flatMap((flag) =>
    flag
      .slice(ONLY_FLAG.length)
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0)
  );
  if (names.length === 0) {
    throw new Error(
      `[backfill-search-documents] --only needs at least one corpus; known: ${ALL_SEARCH_BACKFILL_SOURCES.join(", ")}`
    );
  }

  const selected = new Set<SearchBackfillSource>();
  const unknown: string[] = [];
  for (const name of names) {
    if (isSearchBackfillSource(name)) {
      selected.add(name);
    } else {
      unknown.push(name);
    }
  }
  if (unknown.length > 0) {
    throw new Error(
      `[backfill-search-documents] unknown --only corpus: ${unknown.join(", ")}; known: ${ALL_SEARCH_BACKFILL_SOURCES.join(", ")}`
    );
  }

  return [...selected];
}
