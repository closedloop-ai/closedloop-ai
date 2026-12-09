import { isRecord } from "@/lib/type-guards";

type SortDirection = "asc" | "desc";

type SortSpec = { sort: SortDirection; nulls?: "first" | "last" };

type OrderSpec = SortDirection | SortSpec | OrderTerm;

type OrderTerm = { [key: string]: OrderSpec };

type NestedReadArgs = {
  orderBy?: unknown;
  take?: number;
};

type FindManyArgs = NestedReadArgs & {
  select?: Record<string, unknown>;
};

function comparableValue(value: unknown): number | string | boolean {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return String(value);
}

function compareDirected(
  left: unknown,
  right: unknown,
  direction: SortDirection
): number {
  const leftValue = comparableValue(left);
  const rightValue = comparableValue(right);
  if (leftValue < rightValue) {
    return direction === "asc" ? -1 : 1;
  }
  if (leftValue > rightValue) {
    return direction === "asc" ? 1 : -1;
  }
  return 0;
}

function compareWithNulls(
  left: unknown,
  right: unknown,
  spec: SortSpec
): number {
  const leftNull = left === null || left === undefined;
  const rightNull = right === null || right === undefined;
  if (leftNull || rightNull) {
    if (leftNull && rightNull) {
      return 0;
    }
    const nullsLast = spec.nulls ? spec.nulls === "last" : spec.sort === "asc";
    return leftNull === nullsLast ? 1 : -1;
  }
  return compareDirected(left, right, spec.sort);
}

function isSortSpec(spec: OrderSpec): spec is SortSpec {
  return typeof spec === "object" && "sort" in spec;
}

function relatedRow(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function compareByTerm(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  term: OrderTerm
): number {
  const entry = Object.entries(term)[0];
  if (!entry) {
    return 0;
  }
  const [key, spec] = entry;
  if (typeof spec === "string") {
    return compareDirected(left[key], right[key], spec);
  }
  if (isSortSpec(spec)) {
    return compareWithNulls(left[key], right[key], spec);
  }
  return compareByTerm(relatedRow(left[key]), relatedRow(right[key]), spec);
}

function compareByTerms<TRow extends Record<string, unknown>>(
  left: TRow,
  right: TRow,
  terms: readonly OrderTerm[]
): number {
  for (const term of terms) {
    const verdict = compareByTerm(left, right, term);
    if (verdict !== 0) {
      return verdict;
    }
  }
  return 0;
}

function normalizeTerms(orderBy: unknown): OrderTerm[] {
  if (Array.isArray(orderBy)) {
    return orderBy as OrderTerm[];
  }
  if (orderBy && typeof orderBy === "object") {
    return [orderBy as OrderTerm];
  }
  return [];
}

function serveHostile<TRow extends Record<string, unknown>>(
  rows: readonly TRow[],
  args: NestedReadArgs | undefined,
  flip: boolean
): TRow[] {
  const preSorted = flip ? [...rows].reverse() : [...rows];
  const terms = normalizeTerms(args?.orderBy);
  const sorted =
    terms.length === 0
      ? preSorted
      : [...preSorted].sort((left, right) =>
          compareByTerms(left, right, terms)
        );
  return typeof args?.take === "number" ? sorted.slice(0, args.take) : sorted;
}

export function createHostileOrderedFindMany<
  TRow extends Record<string, unknown>,
>(rows: readonly TRow[]) {
  let call = 0;
  return (args?: FindManyArgs) => {
    call += 1;
    return Promise.resolve(serveHostile(rows, args, call % 2 === 0));
  };
}

export function createHostileNestedOrderedFindMany<
  TRow extends Record<string, unknown>,
>(rows: readonly TRow[], relation: string) {
  let call = 0;
  return (args?: FindManyArgs) => {
    call += 1;
    const flip = call % 2 === 0;
    const nestedArgs = args?.select?.[relation] as NestedReadArgs | undefined;
    const shaped = rows.map((row) => {
      const nested = row[relation];
      if (!Array.isArray(nested)) {
        return row;
      }
      return {
        ...row,
        [relation]: serveHostile(
          nested as readonly Record<string, unknown>[],
          nestedArgs,
          flip
        ),
      } as TRow;
    });
    return Promise.resolve(serveHostile(shaped, args, flip));
  };
}
