import {
  normalizeSessionColumnId,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
} from "./sessions-table-columns";

export const SESSIONS_LINKED_ENTITY_SEAM_COLUMN_IDS: readonly string[] = [
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,
];

export const SESSIONS_TAGS_SEAM_COLUMN_IDS: readonly string[] = [
  SESSIONS_TAGS_COLUMN_ID,
];

export const SESSIONS_PRIORITY_SEAM_COLUMN_IDS: readonly string[] = [
  SESSIONS_PRIORITY_COLUMN_ID,
];

export const SESSIONS_SEAM_REQUIRED_COLUMN_IDS: ReadonlySet<string> = new Set([
  ...SESSIONS_LINKED_ENTITY_SEAM_COLUMN_IDS,
  ...SESSIONS_TAGS_SEAM_COLUMN_IDS,
  ...SESSIONS_PRIORITY_SEAM_COLUMN_IDS,
]);

export function selectOfferableSessionColumns<T extends { id: string }>(
  specs: readonly T[],
  { hostSuppliedColumnIds }: { hostSuppliedColumnIds?: readonly string[] } = {}
): readonly T[] {
  const hostSupplied = new Set(
    (hostSuppliedColumnIds ?? []).map(normalizeSessionColumnId)
  );
  return specs.filter(
    (spec) =>
      !(
        SESSIONS_SEAM_REQUIRED_COLUMN_IDS.has(spec.id) &&
        !hostSupplied.has(spec.id)
      )
  );
}

export function resolveRenderedSessionColumnIds({
  hiddenColumnIds = SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS,
  hostSuppliedColumnIds,
}: {
  hiddenColumnIds?: readonly string[];
  hostSuppliedColumnIds?: readonly string[];
} = {}): readonly string[] {
  const hidden = new Set(hiddenColumnIds.map(normalizeSessionColumnId));
  return selectOfferableSessionColumns(
    SESSIONS_COLUMN_SPECS,
    hostSuppliedColumnIds ? { hostSuppliedColumnIds } : {}
  )
    .filter((spec) => !hidden.has(spec.id))
    .map((spec) => spec.id);
}

export const SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS: readonly string[] =
  resolveRenderedSessionColumnIds();
