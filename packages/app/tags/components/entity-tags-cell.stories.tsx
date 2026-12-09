import type { Tag, TagSummary } from "@repo/api/src/types/tag";
import { TagColor, TagEntityType } from "@repo/api/src/types/tag";
import type { Meta, StoryObj } from "@storybook/react";
import { tagKeys } from "../hooks/use-tags";
import { EntityTagsCell } from "./entity-tags-cell";

const orgTags: Tag[] = [
  makeTag("t1", "backend", TagColor.Blue),
  makeTag("t2", "urgent", TagColor.Red),
  makeTag("t3", "design", TagColor.Purple),
];

const twoTags: TagSummary[] = [
  { id: "t1", name: "backend", color: TagColor.Blue },
  { id: "t2", name: "urgent", color: TagColor.Red },
];

const crowdedTags: TagSummary[] = [
  ...twoTags,
  { id: "t3", name: "design", color: TagColor.Purple },
  { id: "t4", name: "platform-observability", color: TagColor.Emerald },
];

const meta: Meta<typeof EntityTagsCell> = {
  title: "Composites v1.0/Tags/Entity Tags Cell",
  component: EntityTagsCell,
  tags: ["deprecated", "autodocs"],
  parameters: { appCore: { queryData: [[tagKeys.list({}), orgTags]] } },
  args: {
    canApply: true,
    canRemove: true,
    editLabel: "Edit tags for Session One",
    entityId: "artifact_1",
    entityType: TagEntityType.Artifact,
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Editable: Story = {
  args: { tags: twoTags },
};

export const EditableEmpty: Story = {
  args: { tags: [] },
};

export const OverflowingChips: Story = {
  args: { tags: crowdedTags },
};

export const NavigableChips: Story = {
  args: { onChipClick: () => undefined, tags: crowdedTags },
};

export const ReadOnly: Story = {
  args: { canApply: false, canRemove: false, tags: twoTags },
};

export const ReadOnlyEmpty: Story = {
  args: { canApply: false, canRemove: false, tags: [] },
};

function makeTag(id: string, name: string, color: Tag["color"]): Tag {
  return {
    id,
    name,
    color,
    organizationId: "org_test",
    createdById: "user_test",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };
}
