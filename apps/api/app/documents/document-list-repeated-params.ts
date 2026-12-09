export const DOCUMENT_LIST_REPEATED_PARAMS = [
  "types",
  "status",
  "priority",
  "tagIds",
] as const;

export function readDocumentListQueryParams(
  searchParams: URLSearchParams,
  extraRepeated: readonly string[] = []
): Record<string, unknown> {
  const params: Record<string, unknown> = Object.fromEntries(
    searchParams.entries()
  );
  for (const key of [...DOCUMENT_LIST_REPEATED_PARAMS, ...extraRepeated]) {
    const values = searchParams.getAll(key);
    if (values.length > 0) {
      params[key] = values;
    }
  }
  foldFacetSpellings(params, searchParams);
  return params;
}

function foldFacetSpellings(
  params: Record<string, unknown>,
  searchParams: URLSearchParams
): void {
  const types = searchParams.getAll("type");
  if (types.length > 1) {
    params.types = unionOf(params.types, types);
    Reflect.deleteProperty(params, "type");
  }
  const tagIds = searchParams.getAll("tagId");
  if (tagIds.length > 0) {
    params.tagIds = unionOf(params.tagIds, tagIds);
    Reflect.deleteProperty(params, "tagId");
  }
}

function unionOf(existing: unknown, added: string[]): string[] {
  return [...new Set([...(Array.isArray(existing) ? existing : []), ...added])];
}
