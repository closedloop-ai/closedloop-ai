import type { TagSummary } from "@repo/api/src/types/tag";
import { TagEntityType } from "@repo/api/src/types/tag";
import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { useState, useSyncExternalStore } from "react";
import { userEvent, within } from "storybook/test";
import type { FixtureRequestContext } from "../../shared/storybook/fixture-fetch";
import { tagKeys } from "../hooks/use-tags";
import { TagPicker } from "./tag-picker";
import {
  TAG_PICKER_STORY_APPLIED_TAGS,
  TAG_PICKER_STORY_ORG_TAGS,
} from "./tag-picker-story-fixtures";

const meta: Meta<typeof TagPicker> = {
  title: "Composites/Shared/Artifact Detail/Tag Picker Applied Rows",
  component: TagPicker,
  tags: ["stable", "autodocs"],
  parameters: {
    appCore: {
      queryData: [[tagKeys.list({}), TAG_PICKER_STORY_ORG_TAGS]],
      apiRoutes: [
        { method: "DELETE", path: "/entity-tags", respond: removeAppliedTag },
      ],
    },
  },
  args: {
    entityType: TagEntityType.Artifact,
    appliedTags: TAG_PICKER_STORY_APPLIED_TAGS,
    canApply: true,
    canRemove: true,
  },
  argTypes: {
    canApply: { control: "boolean" },
    canRemove: { control: "boolean" },
  },
  render: (args) => (
    <AppliedRowsFixture key={JSON.stringify(args.appliedTags)} {...args} />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { expanded: false })
    );
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { entityId: "doc_removable" },
};

export const SplitGrant: Story = {
  args: { entityId: "session_split_grant", canRemove: false },
};

let appliedTags: TagSummary[] = [];
const appliedTagsListeners = new Set<() => void>();

function AppliedRowsFixture(props: ComponentProps<typeof TagPicker>) {
  useState(() => {
    appliedTags = props.appliedTags;
    return null;
  });
  const tags = useSyncExternalStore(
    subscribeAppliedTags,
    readAppliedTags,
    readAppliedTags
  );
  return <TagPicker {...props} appliedTags={tags} />;
}

function removeAppliedTag({ searchParams }: FixtureRequestContext) {
  const tagId = searchParams.get("tagId");
  appliedTags = appliedTags.filter((tag) => tag.id !== tagId);
  for (const listener of appliedTagsListeners) {
    listener();
  }
  return { removed: true };
}

function subscribeAppliedTags(listener: () => void) {
  appliedTagsListeners.add(listener);
  return () => {
    appliedTagsListeners.delete(listener);
  };
}

function readAppliedTags() {
  return appliedTags;
}
