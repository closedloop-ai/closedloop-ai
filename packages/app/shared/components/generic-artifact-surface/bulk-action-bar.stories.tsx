import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, within } from "storybook/test";
import {
  ArtifactBulkActionBar,
  ArtifactSelectionAnnouncer,
} from "./bulk-action-bar";
import { demoArtifactBulkActions } from "./demo-bulk-actions";
import { artifactPeople } from "./fixtures";

function selectionOf(count: number): readonly string[] {
  return Array.from({ length: count }, (_value, index) => `artifact-${index}`);
}

function railArgs(count: number) {
  return {
    actions: demoArtifactBulkActions({
      count,
      onAssignOwner: () => undefined,
      onFavorite: () => undefined,
      people: artifactPeople,
    }),
    onClear: () => undefined,
    onRetainSelection: () => undefined,
    rowIds: selectionOf(count),
  };
}

const meta = {
  title: "Composites v1.0/App Shell/Bulk Action Bar",
  component: ArtifactBulkActionBar,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  args: railArgs(1),
} satisfies Meta<typeof ArtifactBulkActionBar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SingleSelection: Story = {
  args: railArgs(1),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("toolbar", { name: "1 artifact selected" })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Favorite 1 artifact selected" })
    ).toBeVisible();
  },
};

export const MultipleSelection: Story = {
  args: railArgs(12),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Favorite 12 artifacts selected" })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Clear selection" })
    ).toBeVisible();
  },
};

export const OwnerMenuOpen: Story = {
  args: railArgs(3),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Assign owner of 3 artifacts selected",
      })
    );
    for (const person of artifactPeople) {
      await expect(
        await screen.findByRole("menuitem", { name: person.name })
      ).toBeVisible();
    }
  },
};

export const ClearedAnnouncement: Story = {
  args: railArgs(0),
  render: () => <ArtifactSelectionAnnouncer count={0} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "No artifacts selected"
    );
  },
};
