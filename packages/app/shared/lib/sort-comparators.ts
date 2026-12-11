import { LIST_LEAD_COLUMN_LABEL } from "../components/list-lead-column-label";

export function compareSlugValues(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  if (!(a || b)) {
    return 0;
  }
  if (!a) {
    return 1;
  }
  if (!b) {
    return -1;
  }
  return a.localeCompare(b, undefined, { numeric: true });
}

export const NAME_SORT_OPTIONS = [
  { key: "title", label: LIST_LEAD_COLUMN_LABEL },
  { key: "status", label: "Status" },
  { key: "slug", label: "ID" },
] as const;
