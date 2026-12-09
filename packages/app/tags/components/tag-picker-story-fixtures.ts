import type { Tag, TagSummary } from "@repo/api/src/types/tag";
import { TagColor } from "@repo/api/src/types/tag";

export const TAG_PICKER_STORY_ORG_TAGS: Tag[] = [
  makeTag("t1", "backend", TagColor.Blue),
  makeTag("t2", "urgent", TagColor.Red),
  makeTag("t3", "design", TagColor.Purple),
  makeTag("t4", "infra", TagColor.Emerald),
];

export const TAG_PICKER_STORY_APPLIED_TAGS: TagSummary[] = [
  { id: "t1", name: "backend", color: TagColor.Blue },
];

function makeTag(id: string, name: string, color: Tag["color"]): Tag {
  return {
    id,
    organizationId: "org_test",
    name,
    color,
    createdById: "user_test",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}
