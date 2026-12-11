import type { BasicUser } from "@repo/api/src/types/user";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import { ArtifactOwnerEditor } from "./artifact-owner-editor";

const OWNER: BasicUser = {
  id: "user-1",
  email: "avery@example.test",
  firstName: "Avery",
  lastName: "Example",
  avatarUrl: null,
};
const USERS: User[] = [
  { id: OWNER.id, name: "Avery Example" },
  { id: "user-2", name: "Blake Example" },
];

const meta = {
  title: "Composites/Shared/Artifact List/Artifact Owner Editor",
  component: ArtifactOwnerEditor,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    owner: {
      control: "inline-radio",
      options: ["assigned", "unassigned"],
      mapping: { assigned: OWNER, unassigned: null },
    },
    users: { control: false },
    onSelect: { control: false },
  },
  args: { owner: OWNER },
} satisfies Meta<typeof ArtifactOwnerEditor>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ReadOnly: Story = {};

export const Unassigned: Story = {
  args: { owner: null },
};

export const Editable: Story = {
  args: { onSelect: fn(), users: USERS },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Owner: Avery Example",
      })
    ).toBeVisible();
  },
};
