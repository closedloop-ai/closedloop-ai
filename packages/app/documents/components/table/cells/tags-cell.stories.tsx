import { TagColor } from "@repo/api/src/types/tag";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import type { Meta, StoryObj } from "@storybook/react";
import { TagsCell } from "./tags-cell";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Tags Cell",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const TAGS = [
  { id: "tag-1", name: "backend", color: TagColor.Blue },
  { id: "tag-2", name: "urgent", color: TagColor.Red },
  { id: "tag-3", name: "needs-design", color: TagColor.Violet },
];

const TAGGED_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ tags: TAGS }),
};

const UNTAGGED_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "artifact-untagged", tags: [] }),
};

const AT_CAP_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "artifact-at-cap", tags: TAGS.slice(0, 2) }),
};

const PROJECT_ROW: DocumentRowItem = {
  kind: "project",
  data: makeProject({ name: "Apollo" }),
};

export const ReadOnly: Story = {
  render: () => (
    <LabelledStates
      rows={[
        ["At the cap", <TagsCell item={AT_CAP_ROW} key="at-cap" />],
        ["Over the cap", <TagsCell item={TAGGED_ROW} key="many" />],
        ["No tags", <TagsCell item={UNTAGGED_ROW} key="none" />],
        ["Project row", <TagsCell item={PROJECT_ROW} key="project" />],
      ]}
    />
  ),
};

export const Editable: Story = {
  parameters: { appCore: { enabledFlags: [] } },
  render: () => (
    <LabelledStates
      rows={[
        ["Tagged", <TagsCell item={TAGGED_ROW} key="tagged" />],
        ["Untagged", <TagsCell item={UNTAGGED_ROW} key="untagged" />],
      ]}
    />
  ),
};
