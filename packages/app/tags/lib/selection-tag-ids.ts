import {
  ArtifactTagAvailability,
  type TagSummary,
} from "@repo/api/src/types/tag";

export function selectionTagIds(
  rowIds: readonly string[],
  tagsByRow: ReadonlyMap<string, readonly Pick<TagSummary, "id">[] | undefined>
): ReadonlySet<string> | undefined {
  const tagIds = new Set<string>();
  for (const rowId of rowIds) {
    const tags = tagsByRow.get(rowId);
    if (!tags) {
      return;
    }
    for (const tag of tags) {
      tagIds.add(tag.id);
    }
  }
  return tagIds;
}

export function availableTagsByRow(
  rows: readonly {
    id: string;
    tags?: readonly TagSummary[];
    tagAvailability?: ArtifactTagAvailability;
  }[]
): ReadonlyMap<string, readonly TagSummary[] | undefined> {
  return new Map(
    rows.map((row) => [
      row.id,
      row.tagAvailability === ArtifactTagAvailability.Available
        ? row.tags
        : undefined,
    ])
  );
}
