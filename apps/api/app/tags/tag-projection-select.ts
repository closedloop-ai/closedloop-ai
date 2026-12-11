import type { TagSummary } from "@repo/api/src/types/tag";

export const TAG_SUMMARY_SELECT = {
  id: true,
  name: true,
  color: true,
} as const;

export const TAG_RELATION_INCLUDE = {
  tag: { select: TAG_SUMMARY_SELECT },
} as const;

export function mapTagRelations(
  relations: Array<{ tag: { id: string; name: string; color: string } }>
) {
  return relations.map((r) => r.tag) as TagSummary[];
}
