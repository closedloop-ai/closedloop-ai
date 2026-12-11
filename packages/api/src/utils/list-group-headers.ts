import type { ListGroupHeader } from "../types/list-page-contract.ts";

export type ListGroupHeaderRow = {
  key: string | null;
  subkey?: string | null;
  count: number;
  label?: string | null;
  sublabel?: string | null;
};

export const HEADER_LABEL_ALIAS = {
  key: "label",
  subkey: "sublabel",
} as const satisfies Record<"key" | "subkey", keyof ListGroupHeaderRow>;

export function listGroupHeaders(
  rows: readonly ListGroupHeaderRow[],
  nested: boolean
): ListGroupHeader[] {
  const labelOf = (value: string | null | undefined) =>
    typeof value === "string" ? { label: value } : {};
  if (!nested) {
    return rows.map((row) => ({
      key: row.key,
      count: Number(row.count),
      ...labelOf(row[HEADER_LABEL_ALIAS.key]),
    }));
  }
  const parents = new Map<
    string | null,
    ListGroupHeader & { subgroups: ListGroupHeader[] }
  >();
  for (const row of rows) {
    const { key } = row;
    const count = Number(row.count);
    let parent = parents.get(key);
    if (parent === undefined) {
      parent = {
        key,
        count: 0,
        ...labelOf(row[HEADER_LABEL_ALIAS.key]),
        subgroups: [],
      };
      parents.set(key, parent);
    }
    parent.count += count;
    parent.subgroups.push({
      key: row.subkey ?? null,
      count,
      ...labelOf(row[HEADER_LABEL_ALIAS.subkey]),
    });
  }
  return [...parents.values()];
}
