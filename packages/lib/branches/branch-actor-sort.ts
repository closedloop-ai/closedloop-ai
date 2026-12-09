import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";

export function compareOwner(a: string | null, b: string | null): number {
  if (a === b) {
    return 0;
  }
  if (a == null) {
    return 1;
  }
  if (b == null) {
    return -1;
  }
  return compareStrings(a, b);
}

export function compareStrings(a: string, b: string): number {
  return compareListQueryText(a, b, ListQueryTextOrdering.CodeUnit);
}
