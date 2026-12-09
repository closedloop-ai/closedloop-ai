export type FacetFilterParamMap<TFilters> = Readonly<
  Record<Extract<keyof TFilters, string>, string>
>;

export function parseFacetFilterParams<
  TFilters extends Record<string, string[]>,
>(
  params: Pick<URLSearchParams, "getAll">,
  defaults: TFilters,
  paramMap: FacetFilterParamMap<TFilters>
): TFilters {
  let changed = false;
  const next: Record<string, string[]> = { ...defaults };
  for (const key of Object.keys(paramMap) as Extract<
    keyof TFilters,
    string
  >[]) {
    const values = dedupeNonEmpty(params.getAll(paramMap[key]));
    if (values.length > 0) {
      next[key] = values;
      changed = true;
    }
  }
  return changed ? (next as TFilters) : defaults;
}

export function writeFacetFilterParams<
  TFilters extends Record<string, string[]>,
>(
  params: URLSearchParams,
  filters: TFilters,
  paramMap: FacetFilterParamMap<TFilters>
): void {
  for (const key of Object.keys(paramMap) as Extract<
    keyof TFilters,
    string
  >[]) {
    const name = paramMap[key];
    params.delete(name);
    for (const value of dedupeNonEmpty(filters[key] ?? [])) {
      params.append(name, value);
    }
  }
}

export function initialFacetParamsSource(
  snapshot: Pick<URLSearchParams, "getAll" | "toString">,
  routePath: string
): Pick<URLSearchParams, "getAll"> {
  if (snapshot.toString() !== "") {
    return snapshot;
  }
  return browserSearchParams(routePath) ?? snapshot;
}

export function browserSearchParams(routePath: string): URLSearchParams | null {
  if (globalThis.window === undefined) {
    return null;
  }
  if (globalThis.location.pathname !== routePath) {
    return null;
  }
  const browserSearch = globalThis.location.search;
  return browserSearch ? new URLSearchParams(browserSearch) : null;
}

function dedupeNonEmpty(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value !== ""))];
}
