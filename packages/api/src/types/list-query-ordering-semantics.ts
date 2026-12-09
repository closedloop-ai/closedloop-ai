export const ListQueryTextOrdering = {
  Collated: "collated",
  CodeUnit: "codeUnit",
  Natural: "natural",
} as const;
export type ListQueryTextOrdering =
  (typeof ListQueryTextOrdering)[keyof typeof ListQueryTextOrdering];

export type ListQueryTextCollationName = "und-x-icu" | "C" | "en-u-kn";

export const LIST_QUERY_TEXT_COLLATION: Readonly<
  Record<ListQueryTextOrdering, ListQueryTextCollationName>
> = Object.freeze({
  [ListQueryTextOrdering.Collated]: "und-x-icu",
  [ListQueryTextOrdering.CodeUnit]: "C",
  [ListQueryTextOrdering.Natural]: "en-u-kn",
});

export const LIST_QUERY_COLLATED_LOCALE = "en";

const COLLATED_COMPARE = new Intl.Collator(LIST_QUERY_COLLATED_LOCALE).compare;

const NATURAL_COMPARE = new Intl.Collator(LIST_QUERY_COLLATED_LOCALE, {
  numeric: true,
}).compare;

const ZONELESS_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/i;

export const ListQueryInstantAnchor = {
  Utc: "utc",
  Viewer: "viewer",
} as const;
export type ListQueryInstantAnchor =
  (typeof ListQueryInstantAnchor)[keyof typeof ListQueryInstantAnchor];

export const ListQueryInstantRole = {
  WindowBound: "windowBound",
  BucketLabel: "bucketLabel",
} as const;
export type ListQueryInstantRole =
  (typeof ListQueryInstantRole)[keyof typeof ListQueryInstantRole];

export const LIST_QUERY_INSTANT_ANCHOR: Readonly<
  Record<ListQueryInstantRole, ListQueryInstantAnchor>
> = Object.freeze({
  [ListQueryInstantRole.WindowBound]: ListQueryInstantAnchor.Utc,
  [ListQueryInstantRole.BucketLabel]: ListQueryInstantAnchor.Viewer,
});

export function compareListQueryText(
  left: string,
  right: string,
  ordering: ListQueryTextOrdering
): number {
  return LIST_QUERY_TEXT_COMPARATOR[ordering](left, right);
}

export function anchorListQueryWindowBound(value: unknown): unknown {
  if (typeof value === "string") {
    return anchorListQueryWindowBoundText(value);
  }
  return value;
}

export function listQueryWindowBoundMs(value: string): number {
  return Date.parse(anchorListQueryWindowBoundText(value));
}

function compareCodeUnit(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

const LIST_QUERY_TEXT_COMPARATOR: Readonly<
  Record<ListQueryTextOrdering, (left: string, right: string) => number>
> = Object.freeze({
  [ListQueryTextOrdering.Collated]: COLLATED_COMPARE,
  [ListQueryTextOrdering.CodeUnit]: compareCodeUnit,
  [ListQueryTextOrdering.Natural]: NATURAL_COMPARE,
});

function anchorListQueryWindowBoundText(value: string): string {
  const anchorsToUtc =
    LIST_QUERY_INSTANT_ANCHOR[ListQueryInstantRole.WindowBound] ===
    ListQueryInstantAnchor.Utc;
  if (anchorsToUtc && ZONELESS_DATE_TIME.test(value)) {
    return `${value}Z`;
  }
  return value;
}
