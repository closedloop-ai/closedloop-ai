export const ListQueryOperandCase = {
  Malformed: "malformed",
  Unknown: "unknown",
  Blank: "blank",
  Retired: "retired",
} as const;
export type ListQueryOperandCase =
  (typeof ListQueryOperandCase)[keyof typeof ListQueryOperandCase];

export const ListQueryRowValueCase = {
  Missing: "missing",
  Unavailable: "unavailable",
} as const;
export type ListQueryRowValueCase =
  (typeof ListQueryRowValueCase)[keyof typeof ListQueryRowValueCase];

export const ListQueryOperandDisposition = {
  Refuse: "refuse",
  TreatAsAbsent: "treatAsAbsent",
  Ignore: "ignore",
} as const;
export type ListQueryOperandDisposition =
  (typeof ListQueryOperandDisposition)[keyof typeof ListQueryOperandDisposition];

export const ListQueryFilterDisposition = {
  Retain: "retain",
  Exclude: "exclude",
  Selectable: "selectable",
  Total: "total",
} as const;
export type ListQueryFilterDisposition =
  (typeof ListQueryFilterDisposition)[keyof typeof ListQueryFilterDisposition];

export const ListQuerySortDisposition = {
  First: "first",
  Last: "last",
} as const;
export type ListQuerySortDisposition =
  (typeof ListQuerySortDisposition)[keyof typeof ListQuerySortDisposition];

export type ListQueryFieldValueSemantics = Readonly<
  Record<ListQueryRowValueCase, ListQueryFilterDisposition>
> & {
  readonly evidence: string;
};

export function listQueryRetainsUnjudgeableRow(
  disposition: ListQueryFilterDisposition
): boolean {
  return disposition === ListQueryFilterDisposition.Retain;
}

export function listQueryOrdersUnrankedRowFirst(
  disposition: ListQuerySortDisposition
): boolean {
  return disposition === ListQuerySortDisposition.First;
}

export function listQueryFoldedRowDisposition(
  semantics: ListQueryFieldValueSemantics
): ListQueryFilterDisposition {
  if (semantics.missing !== semantics.unavailable) {
    throw new TypeError(
      `A folded predicate cannot honour "${semantics.missing}" for a missing value and "${semantics.unavailable}" for an unavailable one (${semantics.evidence}). Give the field a predicate that can tell the two apart, or declare one answer for both.`
    );
  }
  return semantics.missing;
}
