type SortOrder = "asc" | "desc";

type PrismaOrderByEntry = Record<
  string,
  SortOrder | { sort: SortOrder; nulls?: "first" | "last" }
>;

export type PrismaOrderBy = PrismaOrderByEntry | PrismaOrderByEntry[];

type Comparable = string | number | Date | null | undefined;

function rankOf(value: Comparable, order: SortOrder, nullsFirst: boolean) {
  if (value == null) {
    return { isNull: true, nullsFirst, key: 0 };
  }
  const key = value instanceof Date ? value.getTime() : value;
  return { isNull: false, nullsFirst, key, order };
}

function compareValues(
  left: Comparable,
  right: Comparable,
  order: SortOrder,
  nullsFirst: boolean
): number {
  const a = rankOf(left, order, nullsFirst);
  const b = rankOf(right, order, nullsFirst);
  if (a.isNull && b.isNull) {
    return 0;
  }
  if (a.isNull || b.isNull) {
    const nullSide = a.isNull ? -1 : 1;
    return nullsFirst ? nullSide : -nullSide;
  }
  if (a.key === b.key) {
    return 0;
  }
  const ascending = a.key < b.key ? -1 : 1;
  return order === "asc" ? ascending : -ascending;
}

function defaultNullsFirst(order: SortOrder): boolean {
  return order === "desc";
}

export function sortByPrismaOrderBy<T extends Record<string, unknown>>(
  rows: readonly T[],
  orderBy: PrismaOrderBy | undefined
): T[] {
  if (!orderBy) {
    return [...rows];
  }
  const entries = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((left, right) => {
    for (const entry of entries) {
      for (const [field, spec] of Object.entries(entry)) {
        const order = typeof spec === "string" ? spec : spec.sort;
        const nullsFirst =
          typeof spec === "string" || spec.nulls === undefined
            ? defaultNullsFirst(order)
            : spec.nulls === "first";
        const compared = compareValues(
          left[field] as Comparable,
          right[field] as Comparable,
          order,
          nullsFirst
        );
        if (compared !== 0) {
          return compared;
        }
      }
    }
    return 0;
  });
}
